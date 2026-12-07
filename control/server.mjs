import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  root,
  runtime,
  settings,
  env,
  urls,
  lab,
  readJson,
  writeJson,
  until,
} from "./config.mjs";
import { Processes, portOpen } from "./processes.mjs";
import { modelSettings } from "./model-settings.mjs";
import { csrf, checkCsrf, user, requireAdmin, login, logout } from "./auth.mjs";
import { Jobs } from "./jobs.mjs";
import { scenarios } from "./scenarios.mjs";
import { makeProxy } from "./proxy.mjs";
import { startLoad, stopLoad, k6Path } from "./load.mjs";
import { startChecks } from "./checks.mjs";

const escape = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function json(res, value, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json;charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(
    JSON.stringify(value, (key, v) =>
      [
        "latencies",
        "sessionCookie",
        "password",
        "passwordHash",
        "controlToken",
        "ownerToken",
        "authSecret",
        "apiKey",
        "agentAdminToken",
        "agentWorkerToken",
        "agentEncryptionKey",
      ].includes(key)
        ? undefined
        : v,
    ),
  );
}
async function body(req) {
  let text = "";
  for await (const b of req) {
    text += b;
    if (text.length > 65536)
      throw Object.assign(new Error("请求过大"), { status: 413 });
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    // JSON parser diagnostics may include a slice of the submitted Key.
    throw Object.assign(new Error("JSON 请求格式无效"), { status: 400 });
  }
}
function open(url) {
  if (process.platform === "win32")
    spawn(
      "powershell.exe",
      ["-NoProfile", "-Command", `Start-Process '${url}'`],
      { windowsHide: true, stdio: "ignore" },
    ).unref();
  else
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], {
      stdio: "ignore",
    }).unref();
}
function reportHtml(run) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escape(run.title)} · 验收报告</title><style>body{font:15px/1.7 system-ui;max-width:1100px;margin:40px auto;color:#20342b}h1{font-size:28px}pre{background:#f2f5f3;padding:20px;white-space:pre-wrap;word-break:break-word}table{border-collapse:collapse;width:100%}td,th{border:1px solid #dce5df;padding:10px;text-align:left}</style><h1>${escape(run.title)}</h1><p>状态：${escape(run.status)} · 环境：${escape(run.environment)} · 构建：${escape(run.buildId)}<br>任务：${escape(run.id)} · 开始：${escape(run.createdAt)} · 结束：${escape(run.completedAt ?? "尚未结束")}</p><table><tr><th>检查项</th><th>预期</th><th>实际</th><th>状态</th></tr>${[...(run.assertions ?? []), ...(run.checks ?? [])].map((c) => `<tr><td>${escape(c.title)}</td><td>${escape(JSON.stringify(c.expected))}</td><td>${escape(JSON.stringify(c.actual))}</td><td>${escape(c.status)}</td></tr>`).join("")}</table><h2>步骤与数据证据</h2><pre>${escape(JSON.stringify(run, (k, v) => (k === "latencies" ? undefined : v), 2))}</pre></html>`;
}

export async function main({ open: shouldOpen = true } = {}) {
  const manager = new Processes(),
    jobs = new Jobs(manager);
  let closing = false;
  const proxy = makeProxy(jobs);
  let cache = { at: null, services: [], states: {}, stale: true },
    cacheBusy = false;
  const refresh = async () => {
    if (cacheBusy) return;
    cacheBusy = true;
    try {
      const services = await Promise.all(
        [
          ["开发 API", 8080],
          ["验收 API", 18080],
          ["开发用户端", 5173],
          ["验收用户端", 5174],
          ["验收 MySQL", 13307],
          ["验收 Redis", 16380],
          ["验收 RabbitMQ", 25673],
        ].map(async ([name, port]) => ({
          name,
          port,
          reachable: await portOpen(port),
        })),
      );
      const states = { ...cache.states };
      await Promise.all(
        ["dev", "lab"].map(async (target) => {
          try {
            states[target] = {
              data: await lab("/state", undefined, urls[target + "Api"]),
              at: new Date().toISOString(),
              stale: false,
            };
          } catch (e) {
            states[target] = {
              ...states[target],
              stale: true,
              error: e.message,
            };
          }
        }),
      );
      let queues = cache.queues ?? [];
      try {
        const r = await fetch("http://127.0.0.1:25672/api/queues", {
          headers: {
            Authorization:
              "Basic " +
              Buffer.from(
                "chilema:" + (env.RABBIT_PASSWORD ?? "chilema-local"),
              ).toString("base64"),
          },
          signal: AbortSignal.timeout(1200),
        });
        if (r.ok)
          queues = (await r.json()).map((q) => ({
            name: q.name,
            ready: q.messages_ready ?? 0,
            unacked: q.messages_unacknowledged ?? 0,
            consumers: q.consumers ?? 0,
          }));
      } catch {}
      cache = {
        at: new Date().toISOString(),
        services,
        states,
        queues,
        stale: false,
      };
    } finally {
      cacheBusy = false;
    }
  };
  const timer = setInterval(refresh, 3000);
  timer.unref();
  const start = () =>
    manager
      .start()
      .then(() => jobs.recoverStartup())
      .then(() => refresh())
      .catch((e) => manager.log(e.message));
  const shutdown = async (infra = false) => {
    if (closing) return;
    closing = true;
    if (jobs.loadProcess) {
      const r = jobs.get(jobs.active);
      r.cancelled = true;
      jobs.loadProcess.kill("SIGINT");
      try {
        await until(() => !jobs.active, 15000);
      } catch {}
    }
    await jobs.close();
    await manager.stop();
    if (infra) {
      await manager.labDocker(["stop"]);
      await manager.docker(["compose", "stop", "mysql", "redis", "rabbitmq"]);
    }
    clearInterval(timer);
    proxy.close();
    server.close();
    setTimeout(() => process.exit(0), 500).unref();
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    try {
      if (!["127.0.0.1:4180", "localhost:4180"].includes(req.headers.host))
        return json(res, { message: "仅支持本机管理入口" }, 403);
      const url = new URL(req.url, urls.admin),
        p = url.pathname;
      if (p.startsWith("/__owner/")) {
        if (req.headers["x-owner-token"] !== settings.ownerToken)
          return json(res, { message: "无权限" }, 403);
        if (p === "/__owner/status")
          return json(res, {
            manager: manager.snapshot(),
            urls,
            active: jobs.active,
          });
        if (req.method !== "POST")
          return json(res, { message: "请求方式无效" }, 405);
        if (p === "/__owner/start") {
          start();
          return json(res, { starting: true });
        }
        if (p === "/__owner/stop") {
          json(res, { stopping: true });
          void shutdown(url.searchParams.get("infra") === "1");
          return;
        }
      }
      if (p.startsWith("/admin-api/")) {
        if (p === "/admin-api/session" && req.method === "GET")
          return json(res, { user: user(req), csrfToken: csrf(req, res) });
        if (!["GET", "HEAD"].includes(req.method)) checkCsrf(req);
        if (p === "/admin-api/login" && req.method === "POST")
          return json(res, { user: login(req, res, await body(req)) });
        const admin = requireAdmin(req);
        if (req.method !== "GET")
          fs.appendFileSync(
            path.join(runtime, "audit.ndjson"),
            JSON.stringify({
              at: new Date().toISOString(),
              actor: admin.username,
              method: req.method,
              path: p,
            }) + "\n",
          );
        if (p === "/admin-api/logout" && req.method === "POST") {
          logout(req, res);
          return json(res, { loggedOut: true });
        }
        if (p === "/admin-api/environment") {
          void refresh();
          return json(res, {
            ...cache,
            manager: manager.snapshot(),
            urls,
            k6Available: !!k6Path(),
          });
        }
        if (p === "/admin-api/logs") return json(res, { lines: manager.logs });
        if (
          [
            "/admin-api/model-settings",
            "/admin-api/model-settings/test",
          ].includes(p)
        ) {
          const target =
            url.searchParams.get("target") === "lab" ? "lab" : "dev";
          const test = p.endsWith("/test");
          if (
            !(
              (test && req.method === "POST") ||
              (!test && ["GET", "PUT"].includes(req.method))
            )
          )
            return json(res, { message: "请求方式无效" }, 405);
          try {
            const result = await modelSettings(
              target,
              req.method,
              req.method === "PUT" ? await body(req) : undefined,
              test,
            );
            return json(res, result.body, result.status);
          } catch {
            return json(
              res,
              {
                message:
                  "无法连接业务或 Agent 服务，请检查环境状态；Key 不会持久保存",
              },
              503,
            );
          }
        }
        if (p === "/admin-api/start" && req.method === "POST") {
          start();
          return json(res, { starting: true }, 202);
        }
        if (p === "/admin-api/stop" && req.method === "POST") {
          if (jobs.busy()) throw new Error("请先结束压测或恢复故障");
          await manager.stop();
          return json(res, { stopped: true });
        }
        if (p === "/admin-api/reload" && req.method === "POST") {
          if (jobs.busy()) throw new Error("测试期间不能重新编译");
          void manager.compile().catch(() => {});
          return json(res, { compiling: true }, 202);
        }
        if (p === "/admin-api/lab-api" && req.method === "POST") {
          jobs.idle();
          const input = await body(req);
          if (!["start", "stop"].includes(input.action))
            throw new Error("操作无效");
          await manager.labApi(input.action);
          return json(res, { done: true });
        }
        if (p === "/admin-api/scenarios") return json(res, scenarios);
        if (p === "/admin-api/runs" && req.method === "GET")
          return json(res, jobs.list());
        if (p === "/admin-api/runs" && req.method === "POST") {
          const input = await body(req),
            r = await jobs.prepare(input.scenario);
          if (input.automatic)
            void jobs.automatic(r.id).catch((e) => {
              r.status = "FAILED";
              r.error = e.message;
              jobs.save(r);
            });
          return json(res, r, 201);
        }
        if (p === "/admin-api/load" && req.method === "POST")
          return json(res, await startLoad(jobs, await body(req)), 202);
        if (p === "/admin-api/checks" && req.method === "POST") {
          const input = await body(req);
          return json(res, await startChecks(jobs, input.kind), 202);
        }
        if (p === "/admin-api/requests") {
          const target =
              url.searchParams.get("target") === "dev" ? "dev" : "lab",
            runId = url.searchParams.get("runId");
          return json(res, {
            rows: await lab(
              "/requests" +
                (runId ? "?runId=" + encodeURIComponent(runId) : ""),
              undefined,
              urls[target + "Api"],
            ),
            proxy: jobs.observations
              .filter((o) => !runId || o.runId === runId)
              .slice(0, 200),
          });
        }
        if (p.startsWith("/admin-api/table/")) {
          const target =
              url.searchParams.get("target") === "dev" ? "dev" : "lab",
            name = p.split("/").pop();
          if (!/^[a-z_]+$/.test(name)) throw new Error("表名无效");
          return json(
            res,
            await lab(
              "/table/" +
                name +
                "?page=" +
                Number(url.searchParams.get("page") ?? 0),
              undefined,
              urls[target + "Api"],
            ),
          );
        }
        const match = p.match(
          /^\/admin-api\/runs\/([0-9a-f-]{36})(?:\/(\w+))?$/,
        );
        if (match) {
          const [, id, action] = match,
            r = jobs.get(id);
          if (!action && req.method === "GET") {
            if (r.fixture && r.status !== "RUNNING") {
              try {
                await jobs.snapshot(id);
              } catch (e) {
                r.snapshotError = e.message;
              }
            }
            return json(res, r);
          }
          if (req.method === "POST") {
            if (
              ["activate", "recover", "execute"].includes(action) &&
              jobs.transitioning
            )
              throw Object.assign(new Error("场景条件正在切换，请稍候"), {
                status: 409,
              });
            if (
              ["activate", "recover", "execute"].includes(action) &&
              (r.type !== "scenario" || r.status === "RUNNING")
            )
              throw Object.assign(new Error("任务运行期间不能修改场景条件"), {
                status: 409,
              });
            if (action === "handoff")
              return json(res, { url: jobs.handoff(id) });
            if (action === "activate")
              return json(res, await jobs.activate(id));
            if (action === "recover") return json(res, await jobs.recover(id));
            if (action === "inspect") return json(res, await jobs.inspect(id));
            if (action === "execute") {
              if (r.status !== "READY" || r.steps.length > 1)
                throw new Error("请重新构造场景以运行自动验收");
              jobs.requireReady();
              jobs.idle(id);
              void jobs.automatic(id).catch((e) => {
                r.status = "FAILED";
                r.error = e.message;
                jobs.save(r);
              });
              return json(res, { started: true }, 202);
            }
            if (action === "cancel") return json(res, stopLoad(jobs, id));
          }
        }
        const browserReport = p.match(
          /^\/admin-api\/reports\/([0-9a-f-]{36})\/browser\/(.+)$/,
        );
        if (browserReport) {
          const [, id, asset] = browserReport;
          const r = jobs.get(id);
          const base = path.join(runtime, "reports", id, "browser");
          const file = path.resolve(base, decodeURIComponent(asset));
          if (
            !r.browserReport ||
            !file.startsWith(base + path.sep) ||
            !fs.existsSync(file) ||
            !fs.statSync(file).isFile()
          )
            return json(res, { message: "浏览器报告不存在" }, 404);
          const types = {
            ".html": "text/html;charset=utf-8",
            ".js": "text/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".png": "image/png",
            ".svg": "image/svg+xml",
            ".zip": "application/zip",
          };
          res.writeHead(200, {
            "Content-Type":
              types[path.extname(file)] ?? "application/octet-stream",
            "Cache-Control": "no-store",
          });
          return fs.createReadStream(file).pipe(res);
        }
        const report = p.match(
          /^\/admin-api\/reports\/([0-9a-f-]{36})\/(html|json|dashboard)$/,
        );
        if (report) {
          const [, id, type] = report,
            r = jobs.get(id);
          res.setHeader("Cache-Control", "no-store");
          if (type === "json") return json(res, r);
          if (type === "dashboard") {
            const file = path.join(runtime, "reports", id, "dashboard.html");
            if (!fs.existsSync(file)) throw new Error("压测结束后生成图表报告");
            res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
            return fs.createReadStream(file).pipe(res);
          }
          const html = reportHtml(r);
          fs.mkdirSync(path.join(runtime, "reports", id), { recursive: true });
          fs.writeFileSync(
            path.join(runtime, "reports", id, "report.html"),
            html,
          );
          res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
          return res.end(html);
        }
        return json(res, { message: "管理接口不存在" }, 404);
      }
      if (req.method !== "GET")
        return json(res, { message: "请求方式无效" }, 405);
      const name = p === "/" ? "index.html" : p.slice(1);
      if (!["index.html", "app.js", "styles.css"].includes(name))
        return json(res, { message: "页面不存在" }, 404);
      res.writeHead(200, {
        "Content-Type": name.endsWith(".css")
          ? "text/css"
          : name.endsWith(".js")
            ? "text/javascript"
            : "text/html;charset=utf-8",
        "Cache-Control": "no-store",
      });
      fs.createReadStream(path.join(root, "control", "public", name)).pipe(res);
    } catch (e) {
      json(res, { message: e.message }, e.status ?? 400);
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(4180, "127.0.0.1", resolve);
  });
  try {
    await new Promise((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(18081, "127.0.0.1", resolve);
    });
  } catch (e) {
    clearInterval(timer);
    server.close();
    throw e;
  }
  writeJson(path.join(runtime, "server.json"), {
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });
  manager.log(
    "管理员面板 " +
      urls.admin +
      "；管理员 admin（首次默认密码 chilema-admin123）",
  );
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGBREAK", () => void shutdown());
  const task = start();
  if (shouldOpen) {
    open(urls.admin);
    await task;
    if (manager.status === "RUNNING") open(urls.dev);
  }
  return { server, proxy, manager, jobs };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main({ open: !process.argv.includes("--no-open") }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
