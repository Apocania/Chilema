import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import {
  root,
  runtime,
  env,
  settings,
  urls,
  readJson,
  writeJson,
  until,
  sleep,
  digest,
  agentIdentity,
  runtimeEnvironment,
} from "./config.mjs";

export async function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    s.setTimeout(500);
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
    s.once("timeout", () => {
      s.destroy();
      resolve(false);
    });
  });
}
export class Processes {
  constructor() {
    this.children = new Map();
    this.specs = new Map();
    this.commands = new Set();
    this.status = "STOPPED";
    this.logs = [];
    this.watchers = [];
    this.starting = null;
    this.compiling = false;
    this.frozen = false;
    this.generation = 0;
  }
  log(message) {
    const line = `${new Date().toISOString()} ${message}`;
    this.logs.push(line);
    if (this.logs.length > 500) this.logs.shift();
    fs.appendFileSync(path.join(runtime, "manager.log"), line + "\n");
    console.log(line);
  }
  async command(
    file,
    args,
    { name = "command", timeout = 240000, extraEnv = {}, cwd = root } = {},
  ) {
    this.log(`${name}: 启动`);
    return new Promise((resolve, reject) => {
      const child = spawn(file, args, {
        cwd,
        env: runtimeEnvironment(extraEnv),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.commands.add(child);
      let output = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`${name} 超时`));
      }, timeout);
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (b) => {
          output += b;
          fs.appendFileSync(path.join(runtime, `${name}.log`), b);
          if (output.length > 30000) output = output.slice(-30000);
        });
      child.once("error", (e) => {
        this.commands.delete(child);
        clearTimeout(timer);
        reject(e);
      });
      child.once("exit", (code) => {
        this.commands.delete(child);
        clearTimeout(timer);
        code === 0
          ? resolve(output)
          : reject(new Error(`${name} 退出 ${code}\n${output.slice(-3000)}`));
      });
    });
  }
  docker(args, opts = {}) {
    return this.command("docker", args, { name: "docker", ...opts });
  }
  labDocker(args) {
    return this.docker(["compose", "-f", "compose.lab.yaml", ...args]);
  }
  async java() {
    if (this.javaBinary) return this.javaBinary;
    const output = await this.command(
      "java",
      ["-XshowSettings:properties", "-version"],
      { name: "java-version" },
    );
    const home = output.match(/java\.home\s*=\s*([^\r\n]+)/)?.[1]?.trim();
    if (!home) throw new Error("无法定位实际 Java 运行时");
    return (this.javaBinary = path.join(
      home,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    ));
  }
  async maven(args, name = "compile") {
    const version = fs
        .readFileSync(path.join(root, ".tools", "maven-version.txt"), "utf8")
        .trim(),
      home = path.join(root, ".tools", "apache-maven-" + version);
    const boot = path.join(
      home,
      "boot",
      fs.readdirSync(path.join(home, "boot")).find((n) => n.endsWith(".jar")),
    );
    return this.command(
      await this.java(),
      [
        `-Dmaven.home=${home}`,
        `-Dmaven.conf=${path.join(home, "conf")}`,
        `-Dmaven.multiModuleProjectDirectory=${path.join(root, "backend")}`,
        `-Dclassworlds.conf=${path.join(home, "bin", "m2.conf")}`,
        "-cp",
        boot,
        "org.codehaus.plexus.classworlds.launcher.Launcher",
        `-Dmaven.repo.local=${path.join(root, ".cache", "m2")}`,
        "-f",
        path.join(root, "backend", "pom.xml"),
        ...args,
      ],
      { name },
    );
  }
  async compile() {
    if (this.compiling) {
      this.compileAgain = true;
      return;
    }
    this.compiling = true;
    try {
      const args = [
        "-B",
        "-ntp",
        "compile",
        "dependency:build-classpath",
        `-Dmdep.outputFile=${path.join(runtime, "classpath.txt")}`,
        "-DincludeScope=runtime",
      ];
      await this.maven(args);
      fs.writeFileSync(
        path.join(root, "backend", "target", "classes", ".reloadtrigger"),
        new Date().toISOString(),
      );
      this.generation++;
      this.dirty = false;
      this.lastCompile = { status: "PASSED", at: new Date().toISOString() };
      this.log("Java 编译通过，已触发应用重载");
    } catch (e) {
      this.lastCompile = {
        status: "FAILED",
        at: new Date().toISOString(),
        error: e.message,
      };
      this.log(e.message);
      throw e;
    } finally {
      this.compiling = false;
      if (this.compileAgain) {
        this.compileAgain = false;
        if (!this.frozen && !this.cancelRequested)
          queueMicrotask(() => this.compile().catch(() => {}));
        else this.dirty = true;
      }
    }
  }
  child(name, file, args, extraEnv = {}) {
    this.specs.set(name, { file, args, extraEnv });
    const child = spawn(file, args, {
      cwd: root,
      env: runtimeEnvironment(extraEnv),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.children.set(name, child);
    const fileLog = path.join(runtime, name + ".log");
    for (const s of [child.stdout, child.stderr])
      s.on("data", (b) => fs.appendFileSync(fileLog, b));
    child.once("error", (e) => this.log(name + ": " + e.message));
    child.once("exit", (code) => {
      this.log(`${name} 已退出 (${code})`);
      this.children.delete(name);
      this.persist();
    });
    this.persist();
    return child;
  }
  persist() {
    writeJson(path.join(runtime, "processes.json"), {
      ownerPid: process.pid,
      children: [...this.children].map(([name, c]) => ({ name, pid: c.pid })),
      at: new Date().toISOString(),
    });
  }
  async cleanOrphans() {
    const old = readJson(path.join(runtime, "processes.json"));
    for (const { pid } of old?.children ?? []) {
      if (!pid || pid === process.pid) continue;
      try {
        let command = "";
        if (process.platform === "win32")
          command = execFileSync(
            "powershell.exe",
            [
              "-NoProfile",
              "-Command",
              `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`,
            ],
            { encoding: "utf8", windowsHide: true },
          ).trim();
        else command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
        if (
          command
            .toLowerCase()
            .includes(root.toLowerCase().replace(/[\\/]$/, "")) &&
          (command.includes("ChilemaApplication") ||
            command.includes("vite") ||
            command.includes("chilema_agent"))
        )
          process.kill(pid);
      } catch {}
    }
  }
  async start() {
    if (this.starting) return this.starting;
    if (this.status === "RUNNING") return;
    this.cancelRequested = false;
    this.starting = this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }
  async doStart() {
    this.status = "STARTING";
    this.error = null;
    try {
      await this.cleanOrphans();
      await this.docker(["version", "--format", "{{.Server.Version}}"]);
      await this.docker(["compose", "stop", "api", "web", "agent"]);
      for (const p of [8080, 18080, 5173, 5174, 18100, 18101])
        if (await portOpen(p))
          throw new Error(`端口 ${p} 已被其他进程占用，请先查看对应进程`);
      await this.docker([
        "compose",
        "up",
        "-d",
        "--wait",
        "mysql",
        "redis",
        "rabbitmq",
      ]);
      await this.labDocker(["up", "-d", "--wait"]);
      await this.compile();
      if (this.cancelRequested) throw new Error("启动已取消");
      const classpath =
        path.join(root, "backend", "target", "classes") +
        path.delimiter +
        fs.readFileSync(path.join(runtime, "classpath.txt"), "utf8").trim();
      for (const [name, port, labMode] of [
        ["dev-api", 8080, false],
        ["lab-api", 18080, true],
      ]) {
        const extra = {
          LAB_ENABLED: "true",
          LAB_CONTROL_TOKEN: settings.controlToken,
          SERVER_PORT: String(port),
          DB_URL: `jdbc:mysql://127.0.0.1:${labMode ? 13307 : 13306}/${labMode ? "chilema_lab" : "chilema"}?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&useUnicode=true&characterEncoding=UTF-8`,
          DB_PASSWORD: env.DB_PASSWORD ?? "chilema-local",
          REDIS_HOST: "127.0.0.1",
          REDIS_PORT: labMode ? "16380" : "16379",
          RABBIT_HOST: "127.0.0.1",
          RABBIT_PORT: labMode ? "25673" : "15673",
          RABBIT_PASSWORD: env.RABBIT_PASSWORD ?? "chilema-local",
          SESSION_COOKIE: labMode ? "CHILEMA_LAB_SESSION" : "CHILEMA_SESSION",
          CSRF_COOKIE: labMode ? "CHILEMA_LAB_CSRF" : "XSRF-TOKEN",
          AGENT_ADMIN_TOKEN: agentIdentity(labMode ? "lab" : "dev").adminToken,
          AGENT_WORKER_TOKEN: agentIdentity(labMode ? "lab" : "dev")
            .workerToken,
          AGENT_SERVICE_URL: `http://127.0.0.1:${labMode ? 18101 : 18100}`,
        };
        this.child(
          name,
          await this.java(),
          [
            `-Dchilema.managed=${digest(root).slice(0, 16)}`,
            "-Dserver.address=127.0.0.1",
            "-Dspring.devtools.restart.trigger-file=.reloadtrigger",
            "-Dspring.devtools.livereload.enabled=false",
            "-Dspring.devtools.add-properties=false",
            "-cp",
            classpath,
            "com.chilema.ChilemaApplication",
          ],
          extra,
        );
      }
      await until(async () => {
        for (const u of [urls.devApi, urls.labApi]) {
          const r = await fetch(u + "/actuator/health", {
            signal: AbortSignal.timeout(2000),
          });
          if (!r.ok) return false;
        }
        return true;
      }, 120000);
      if (this.cancelRequested) throw new Error("启动已取消");
      const agentPython = path.join(
        root,
        ".tools",
        "agent-venv",
        process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
      );
      if (fs.existsSync(agentPython)) {
        for (const [name, port, api] of [
          ["dev-agent", 18100, urls.devApi],
          ["lab-agent", 18101, urls.labApi],
        ])
          this.child(
            name,
            agentPython,
            [
              "-m",
              "uvicorn",
              "chilema_agent.app:app",
              "--app-dir",
              path.join(root, "agent"),
              "--host",
              "127.0.0.1",
              "--port",
              String(port),
              "--no-access-log",
              "--workers",
              "1",
            ],
            {
              PYTHONPATH: path.join(root, "agent"),
              AGENT_API_URL: api,
              AGENT_WORKER_TOKEN: agentIdentity(
                name === "lab-agent" ? "lab" : "dev",
              ).workerToken,
              AGENT_ADMIN_TOKEN: agentIdentity(
                name === "lab-agent" ? "lab" : "dev",
              ).adminToken,
            },
          );
        await until(
          async () => (await portOpen(18100)) && (await portOpen(18101)),
          15000,
        );
      } else
        this.log(
          "Agent Python 依赖未安装：运行 scripts/bootstrap-agent.ps1；手动点餐仍可使用",
        );
      for (const [name, port, target, isLab] of [
        ["dev-web", 5173, urls.devApi, false],
        ["lab-web", 5174, urls.proxy, true],
      ])
        this.child(
          name,
          process.execPath,
          [
            path.join(
              root,
              "frontend",
              "node_modules",
              "vite",
              "bin",
              "vite.js",
            ),
            path.join(root, "frontend"),
            "--bypass-lock",
            "--host",
            "127.0.0.1",
            "--port",
            String(port),
            "--config",
            path.join(root, "frontend", "vite.config.ts"),
          ],
          {
            VITE_PORT: String(port),
            VITE_API_TARGET: target,
            VITE_LAB: String(isLab),
          },
        );
      await until(
        async () => (await portOpen(5173)) && (await portOpen(5174)),
        30000,
      );
      this.status = "RUNNING";
      this.log("本地开发与独立验收环境已就绪");
      this.watch();
    } catch (e) {
      this.error = e.message;
      this.status = this.cancelRequested ? "STOPPED" : "FAILED";
      this.log(e.message);
      await this.stopChildren();
      throw e;
    }
  }
  watch() {
    if (this.watchers.length) return;
    const sourceHash = () => {
      const read = (dir) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((e) =>
            e.isDirectory()
              ? read(path.join(dir, e.name))
              : [digest(fs.readFileSync(path.join(dir, e.name)))],
          );
      return digest(read(path.join(root, "backend", "src", "main")).join("|"));
    };
    this.sourceHash = sourceHash();
    let timer;
    for (const dir of ["java", "resources"])
      this.watchers.push(
        fs.watch(
          path.join(root, "backend", "src", "main", dir),
          { recursive: true },
          () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              let hash;
              try {
                hash = sourceHash();
              } catch {
                return;
              }
              if (hash === this.sourceHash) return;
              this.sourceHash = hash;
              if (this.frozen) {
                this.log("自动验收或压测期间已暂停编译，请结束后重新编译");
                this.dirty = true;
                return;
              }
              this.compile().catch(() => {});
            }, 1000);
          },
        ),
      );
  }
  async stopChildren() {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    const children = [...this.children.values()];
    for (const c of children)
      try {
        c.kill("SIGTERM");
      } catch {}
    await sleep(700);
    this.children.clear();
    this.persist();
  }
  async stop() {
    this.cancelRequested = true;
    for (const child of this.commands) {
      if (child.pid && child.exitCode === null)
        try {
          if (process.platform === "win32")
            execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
              windowsHide: true,
              stdio: "ignore",
            });
          else child.kill("SIGTERM");
        } catch {}
    }
    await this.stopChildren();
    this.status = "STOPPED";
    this.log("本项目应用进程已停止，中间件数据保留");
  }
  async labApi(action) {
    if (action === "stop") {
      this.children.get("lab-api")?.kill("SIGTERM");
      await until(async () => !(await portOpen(18080)), 15000);
      return;
    }
    if (!this.children.has("lab-api")) {
      const spec = this.specs.get("lab-api");
      if (!spec) throw new Error("请先启动开发环境");
      this.child("lab-api", spec.file, spec.args, spec.extraEnv);
    }
    await until(
      async () =>
        (
          await fetch(urls.labApi + "/actuator/health", {
            signal: AbortSignal.timeout(2000),
          })
        ).ok,
      60000,
    );
  }
  snapshot() {
    return {
      status: this.status,
      error: this.error,
      lastCompile: this.lastCompile,
      generation: this.generation,
      frozen: this.frozen,
      compiling: this.compiling,
      dirty: !!this.dirty,
      processes: [...this.children].map(([name, c]) => ({
        name,
        pid: c.pid,
        alive: c.exitCode === null,
      })),
    };
  }
}
