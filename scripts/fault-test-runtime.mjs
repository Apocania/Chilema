// Isolated real services for fault checks. Never imports or copies provider credentials.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { root, runtimeEnvironment, until, sleep } from "../control/config.mjs";
import { BusinessClient } from "../control/business-client.mjs";
import { makeProxy } from "../control/proxy.mjs";

export const dir = path.join(root, ".runtime", "fault-checks");
export const apiBase = "http://127.0.0.1:18082";
export const agentBase = "http://127.0.0.1:18102";
export const webBase = "http://127.0.0.1:5186";
export const proxyBase = "http://127.0.0.1:18083";
const workerBase = "http://127.0.0.1:18084";
const token = randomBytes(32).toString("hex");
const workerToken = randomBytes(32).toString("hex");
const labToken = randomBytes(32).toString("hex");
const require = createRequire(path.join(root, "frontend", "package.json"));
fs.mkdirSync(dir, { recursive: true });

export async function finishRiderTask(request, taskId) {
  assert.ok(taskId, "商家出餐应生成骑手任务");
  await request("/rider/me/availability", {
    method: "PATCH",
    body: { acceptingTasks: true },
  });
  let version = 1;
  for (const action of ["claim", "pickup", "deliver"]) {
    const receipt = await request(`/rider/tasks/${taskId}/${action}`, {
      method: "POST",
      key: randomUUID(),
      body: { expectedVersion: version },
    });
    assert.equal(receipt.resultingVersion, version + 1);
    version = receipt.resultingVersion;
  }
}

export function compose(...args) {
  return execFileSync(
    "docker",
    ["compose", "-f", "compose.faults.yaml", ...args],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 60000,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    },
  ).trim();
}
export function sql(query) {
  return execFileSync(
    "docker",
    [
      "compose",
      "-f",
      "compose.faults.yaml",
      "exec",
      "-T",
      "mysql",
      "sh",
      "-c",
      'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --user="$MYSQL_USER" --database="$MYSQL_DATABASE" --batch --skip-column-names --default-character-set=utf8mb4',
    ],
    {
      cwd: root,
      input: query,
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    },
  ).trim();
}
export function rows(query) {
  const result = sql(query);
  return result ? result.split(/\r?\n/).map((x) => JSON.parse(x)) : [];
}
export function gate() {
  let enter, release;
  const entered = new Promise((r) => {
    enter = r;
  });
  const wait = new Promise((r) => {
    release = r;
  });
  return { entered, enter, wait, release, used: false };
}
export async function bounded(promise, message, ms = 30000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}
async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}
export class FaultRuntime {
  fixtures = new Map();
  sessions = new Map();
  observations = [];
  holds = [];
  children = new Set();
  modelRequests = [];
  workerCalls = [];
  providerKey = "";
  toolHold = null;

  async request(
    pathname,
    { method = "GET", body, agent = false, status = 200 } = {},
  ) {
    const r = await fetch((agent ? agentBase : apiBase) + pathname, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Agent-Admin": token,
        "X-Lab-Control": labToken,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    });
    const value = await r.json();
    assert.equal(r.status, status, value.message ?? pathname);
    return value;
  }
  async lab(pathname, body) {
    return this.request("/internal/lab" + pathname, {
      method: body === undefined ? "GET" : "POST",
      body,
    });
  }
  async fixture(label) {
    const id = randomUUID();
    const f = await this.lab("/fixture", {
      runId: id,
      scenario: "agent",
      password: randomUUID(),
      participants: 1,
      category: "轻食",
      productName: label + " " + id.slice(0, 8),
      declaredRecipe: true,
      personalizationPreview: true,
    });
    f.label = label;
    this.fixtures.set(id, f);
    this.sessions.set(
      createHash("sha256").update(f.actors[0].sessionCookie).digest("hex"),
      id,
    );
    f.client = new BusinessClient(f.actors[0], id, apiBase);
    return f;
  }
  hold(f, stage = "start", textIncludes = "") {
    const h = Object.assign(gate(), { fixture: f.runId, stage, textIncludes });
    this.holds.push(h);
    return h;
  }
  child(name, file, args, extra = {}) {
    const log = fs.openSync(path.join(dir, name + ".log"), "a");
    const child = spawn(file, args, {
      cwd: root,
      env: runtimeEnvironment(extra),
      windowsHide: true,
      stdio: ["ignore", log, log],
    });
    fs.closeSync(log);
    this.children.add(child);
    child.once("exit", () => this.children.delete(child));
    return child;
  }
  async stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const done = new Promise((resolve) => child.once("exit", resolve));
    if (process.platform === "win32")
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    else child.kill("SIGKILL");
    await bounded(done, "测试进程未退出", 15000);
  }
  async build() {
    const detected = spawnSync(
      "java",
      ["-XshowSettings:properties", "-version"],
      { encoding: "utf8", windowsHide: true },
    );
    const javaHome = (detected.stdout + detected.stderr)
      .match(/java\.home\s*=\s*([^\r\n]+)/)?.[1]
      ?.trim();
    assert.ok(javaHome, "无法定位实际 Java 运行时");
    this.javaBinary = path.join(
      javaHome,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    );
    const source = path.join(dir, "build");
    const files = [];
    const collect = (p) => {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const file = path.join(p, e.name);
        if (e.isDirectory()) collect(file);
        else files.push(file);
      }
    };
    for (const p of ["backend/src/main", "contracts", "skills"])
      collect(path.join(root, p));
    files.push(path.join(root, "backend/pom.xml"));
    const hash = createHash("sha256")
      .update(
        files
          .sort()
          .map((p) => fs.readFileSync(p))
          .join("\n"),
      )
      .digest("hex");
    this.jar = path.join(source, "backend", "target", "chilema-api-1.0.0.jar");
    if (
      fs.existsSync(this.jar) &&
      fs.existsSync(path.join(source, "source.hash")) &&
      fs.readFileSync(path.join(source, "source.hash"), "utf8") === hash
    )
      return;
    fs.mkdirSync(path.join(source, "backend"), { recursive: true });
    for (const p of ["backend/src/main", "contracts", "skills"])
      fs.cpSync(path.join(root, p), path.join(source, p), { recursive: true });
    fs.copyFileSync(
      path.join(root, "backend/pom.xml"),
      path.join(source, "backend/pom.xml"),
    );
    const version = fs
      .readFileSync(path.join(root, ".tools/maven-version.txt"), "utf8")
      .trim();
    const home = path.join(root, ".tools", "apache-maven-" + version);
    const boot = path.join(
      home,
      "boot",
      fs.readdirSync(path.join(home, "boot")).find((x) => x.endsWith(".jar")),
    );
    const child = this.child("build", this.javaBinary, [
      `-Dmaven.home=${home}`,
      `-Dmaven.conf=${path.join(home, "conf")}`,
      `-Dmaven.multiModuleProjectDirectory=${path.join(source, "backend")}`,
      `-Dclassworlds.conf=${path.join(home, "bin/m2.conf")}`,
      "-cp",
      boot,
      "org.codehaus.plexus.classworlds.launcher.Launcher",
      `-Dmaven.repo.local=${path.join(root, ".cache/m2")}`,
      "-f",
      path.join(source, "backend/pom.xml"),
      "-B",
      "-ntp",
      "clean",
      "package",
      "-DskipTests",
    ]);
    const code = await bounded(
      new Promise((resolve) => child.once("exit", resolve)),
      "故障环境构建超时",
      180000,
    );
    assert.equal(code, 0, "构建失败，查看 .runtime/fault-checks/build.log");
    fs.writeFileSync(path.join(source, "source.hash"), hash);
  }
  async startApi() {
    this.java = this.child("api", this.javaBinary, ["-jar", this.jar], {
      SERVER_ADDRESS: "127.0.0.1",
      SERVER_PORT: "18082",
      DB_URL:
        "jdbc:mysql://127.0.0.1:13308/chilema_lab?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&useUnicode=true&characterEncoding=UTF-8",
      DB_USER: "chilema",
      DB_PASSWORD: "fault-check-local",
      REDIS_HOST: "127.0.0.1",
      REDIS_PORT: "16381",
      RABBIT_HOST: "127.0.0.1",
      RABBIT_PORT: "35673",
      RABBIT_USER: "chilema",
      RABBIT_PASSWORD: "fault-check-local",
      LAB_ENABLED: "true",
      LAB_CONTROL_TOKEN: labToken,
      SESSION_COOKIE: "CHILEMA_LAB_SESSION",
      CSRF_COOKIE: "XSRF-LAB-TOKEN",
      AGENT_ADMIN_TOKEN: token,
      AGENT_WORKER_TOKEN: workerToken,
      AGENT_SERVICE_URL: agentBase,
      ACCEPTANCE_DELAY_SECONDS: "300",
      WORKERS_ENABLED: "true",
    });
    await until(() => reachable(apiBase + "/actuator/health"), 60000);
  }
  async startPython() {
    this.python = this.child(
      "agent",
      path.join(
        root,
        ".tools/agent-venv",
        process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
      ),
      [
        "-m",
        "uvicorn",
        "chilema_agent.app:app",
        "--app-dir",
        path.join(root, "agent"),
        "--host",
        "127.0.0.1",
        "--port",
        "18102",
        "--no-access-log",
        "--workers",
        "1",
      ],
      {
        PYTHONPATH: path.join(root, "agent"),
        AGENT_API_URL: workerBase,
        AGENT_ADMIN_TOKEN: token,
        AGENT_WORKER_TOKEN: workerToken,
      },
    );
    await until(() => reachable(agentBase + "/health"), 15000);
  }
  async configure() {
    const credentialRef = randomUUID();
    this.providerKey = "fault-test-" + randomBytes(20).toString("hex");
    const baseUrl = this.modelBase + "/v1";
    await this.request("/internal/credentials", {
      agent: true,
      method: "PUT",
      body: { credentialRef, baseUrl, apiKey: this.providerKey },
    });
    await this.request("/internal/agent-admin/model-settings", {
      method: "PUT",
      body: {
        enabled: true,
        protocol: "chat_completions",
        baseUrl,
        model: "local-fault-model",
        credentialRef,
        requestTimeout: 45,
        maxOutputTokens: 2048,
        maxTurns: 10,
        maxTools: 20,
        taskTimeout: 180,
      },
    });
  }
  async start() {
    compose("up", "-d", "--wait");
    await this.build();
    this.model = http.createServer((req, res) =>
      this.modelReply(req, res).catch((e) => {
        console.error("controlled model: " + e.message);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }),
    );
    await listen(this.model, 0);
    this.modelBase = "http://127.0.0.1:" + this.model.address().port;
    this.workerProxy = http.createServer((req, res) =>
      this.forwardWorker(req, res),
    );
    await listen(this.workerProxy, 18084);
    await this.startApi();
    await this.startPython();
    await this.configure();
    this.proxy = makeProxy(
      {
        sessions: this.sessions,
        fixture: (id) => this.fixtures.get(id),
        runs: { get: (id) => this.fixtures.get(id) },
        faultFor: (id) =>
          this.fixtures.get(id)?.fault?.active
            ? this.fixtures.get(id).fault
            : null,
        observe: (runId, event) => this.observations.push({ runId, ...event }),
      },
      { apiBase, webBase, publicBase: proxyBase },
    );
    await listen(this.proxy, 18083);
    this.web = this.child(
      "web",
      process.execPath,
      [
        path.join(root, "frontend/node_modules/vite/bin/vite.js"),
        path.join(root, "frontend"),
        "--host",
        "127.0.0.1",
        "--port",
        "5186",
        "--strictPort",
        "--config",
        path.join(root, "frontend/vite.config.ts"),
      ],
      {
        VITE_PORT: "5186",
        VITE_API_TARGET: proxyBase,
        VITE_LAB: "true",
      },
    );
    await until(() => reachable(webBase), 30000);
    const { chromium } = require("@playwright/test");
    this.browser = await chromium.launch({
      channel: process.platform === "win32" ? "msedge" : undefined,
      headless: true,
    });
  }
  async page(f) {
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const [name, value] = f.actors[0].sessionCookie.split("=", 2);
    await context.addCookies([
      { name, value, url: webBase, httpOnly: true, sameSite: "Lax" },
    ]);
    const page = await context.newPage();
    // The isolated fixture session is registered with the real proxy; no page routes are mocked.
    await page.goto(webBase);
    return page;
  }
  async task(
    f,
    text = "预算30元，准备一份不辣实验饭",
    conversation = randomUUID(),
  ) {
    const c = f.client;
    await c.request("/agent/conversations", {
      method: "POST",
      body: { id: conversation },
    });
    const run = await c.request(
      `/agent/conversations/${conversation}/messages`,
      {
        method: "POST",
        body: {
          requestKey: randomUUID(),
          addressId: f.actors[0].addressId,
          text: `[${f.runId}] ${text}`,
        },
      },
    );
    return { conversation, run };
  }
  async finish(f, task, timeout = 190000) {
    return until(async () => {
      const view = await f.client.request(
        "/agent/conversations/" + task.conversation,
      );
      if (
        view.run?.id !== task.run.id ||
        ["QUEUED", "RUNNING"].includes(view.run.state)
      )
        return false;
      return view;
    }, timeout);
  }
  async card(f, text, conversation) {
    const task = await this.task(f, text, conversation);
    const view = await this.finish(f, task);
    assert.equal(view.run.state, "CARD_READY", view.run.errorMessage);
    const card = view.cards.find(
      (x) => x.runId === task.run.id && x.status === "QUOTED",
    );
    assert.ok(card);
    return { ...task, view, card };
  }
  async modelReply(req, res) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    assert.equal(req.headers.authorization, "Bearer " + this.providerKey);
    const last = body.messages.findLastIndex((x) => x.role === "user");
    const text = body.messages[last].content;
    const id = text.match(/\[([a-f0-9-]{36})\]/)?.[1];
    const f = this.fixtures.get(id);
    assert.ok(f, "只允许隔离测试任务");
    const current = body.messages.slice(last + 1);
    const callNames = new Map(
      current.flatMap((x) =>
        (x.tool_calls ?? []).map((c) => [c.id, c.function.name]),
      ),
    );
    const results = current
      .filter((x) => x.role === "tool")
      .map((x) => ({
        name: callNames.get(x.tool_call_id),
        result: JSON.parse(x.content),
      }));
    const get = (name) => results.findLast((x) => x.name === name)?.result;
    for (const x of results)
      assert.ok(!x.result.code, "工具拒绝: " + x.result.code);
    this.modelRequests.push({
      fixture: id,
      text,
      toolNames: results.map((x) => x.name),
      body,
    });
    const stage = get("present_order_card")
      ? "after_card"
      : get("quote_selection")
        ? "after_quote"
        : results.length
          ? "after_tools"
          : "start";
    const h = this.holds.find(
      (h) =>
        !h.used &&
        h.fixture === id &&
        h.stage === stage &&
        text.includes(h.textIncludes),
    );
    if (h) {
      h.used = true;
      h.enter({ fixture: id, stage });
      await h.wait;
    }
    let calls = [];
    if (!results.length) {
      calls = [
        [
          "load_skill",
          { skillId: "meal-selection", purpose: "核对隔离故障测试方案" },
        ],
        ["load_skill", { skillId: "coupon-selection", purpose: "核对优惠" }],
        ["set_constraints", { budget: text.includes("50") ? 5000 : 3000 }],
        ["get_store_menu", { storeId: f.storeId }],
        ["list_coupons", { storeId: f.storeId }],
      ];
      if (body.messages[0].content.includes('"memoryAvailable": true'))
        calls.push([
          "read_relevant_memory",
          { scene: "ALL", query: "", kind: "PREFERENCE" },
        ]);
    } else if (f.couponTemplateId != null && !get("claim_coupon"))
      calls = [["claim_coupon", { couponId: f.couponTemplateId }]];
    else if (!get("quote_selection")) {
      const coupon = get("claim_coupon")?.coupons.find(
        (c) => c.storeId === f.storeId && c.state === "AVAILABLE",
      );
      calls = [
        [
          "quote_selection",
          {
            items: [
              {
                skuId: f.skuId,
                quantity: text.includes("两份") ? 2 : 1,
                note: "",
              },
            ],
            addressId: f.actors[0].addressId,
            couponId: coupon?.userCouponId ?? null,
          },
        ],
      ];
    } else if (!get("present_order_card"))
      calls = [
        [
          "present_order_card",
          {
            quoteId: get("quote_selection").quoteId,
            reason: "按真实菜单与报价准备",
          },
        ],
      ];
    const payload = {
      choices: [
        {
          finish_reason: calls.length ? "tool_calls" : "stop",
          message: {
            role: "assistant",
            content: calls.length ? null : "方案已准备好，请核对后确认支付。",
            ...(calls.length
              ? {
                  tool_calls: calls.map(([name, args]) => ({
                    id: "call_" + randomUUID(),
                    type: "function",
                    function: { name, arguments: JSON.stringify(args) },
                  })),
                }
              : {}),
          },
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
    if (!res.destroyed) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    }
  }
  async forwardWorker(req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    let input;
    try {
      input = JSON.parse(raw.toString());
    } catch {}
    if (req.url.endsWith("/tools"))
      this.workerCalls.push({
        runId: req.url.split("/")[4],
        stepId: input.stepId,
        name: input.name,
      });
    const up = http.request(
      apiBase + req.url,
      {
        method: req.method,
        headers: { ...req.headers, host: new URL(apiBase).host },
      },
      (reply) => {
        const data = [];
        reply.on("data", (c) => data.push(c));
        reply.on("end", async () => {
          const body = Buffer.concat(data);
          const h = this.toolHold;
          if (
            h &&
            !h.used &&
            req.url.endsWith("/tools") &&
            input?.name === "quote_selection" &&
            input.arguments?.items?.[0]?.skuId === h.skuId &&
            reply.statusCode === 200
          ) {
            h.used = true;
            h.enter({
              stepId: input.stepId,
              runId: req.url.split("/")[4],
              response: JSON.parse(body),
            });
            await h.wait;
            res.destroy();
            return;
          }
          if (!res.destroyed) {
            res.writeHead(reply.statusCode, reply.headers);
            res.end(body);
          }
        });
      },
    );
    up.on("error", () => {
      if (!res.destroyed) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "FAULT_API_DOWN",
            message: "隔离 Java 暂不可达",
          }),
        );
      }
    });
    up.end(raw);
  }
  async close() {
    for (const h of this.holds) h.release();
    this.toolHold?.release();
    await this.browser?.close();
    for (const child of [...this.children])
      await this.stop(child).catch(() => {});
    for (const server of [this.proxy, this.workerProxy, this.model])
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    compose("stop");
  }
}
