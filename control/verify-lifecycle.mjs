import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { AdminClient } from "./admin-client.mjs";
import {
  root,
  runtime,
  urls,
  readJson,
  writeJson,
  until,
  sleep,
} from "./config.mjs";
const result = { startedAt: new Date().toISOString(), checks: [] };
const record = (name, details = {}) => {
  result.checks.push({ name, ...details });
  console.log("PASS " + name);
};
async function crashAndRestart(c) {
  const { pid } = readJson(path.join(runtime, "server.json"));
  const command =
    process.platform === "win32"
      ? execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`,
          ],
          { encoding: "utf8", windowsHide: true },
        )
      : fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
  assert.ok(
    command.toLowerCase().includes(root.toLowerCase().replace(/[\\/]$/, "")) &&
      command.includes("server.mjs"),
    "Only the verified project manager may be stopped",
  );
  process.kill(pid, "SIGKILL");
  await sleep(1000);
  execFileSync(
    process.execPath,
    [
      path.join(root, "control", "cli.mjs"),
      "start",
      "--background",
      "--no-open",
    ],
    { cwd: root, encoding: "utf8", windowsHide: true },
  );
  await until(async () => {
    try {
      return (await c.request("/environment")).manager.status === "RUNNING";
    } catch {
      return false;
    }
  }, 180000);
  assert.equal((await c.request("/session")).user.role, "ADMIN");
}
try {
  const c = new AdminClient();
  await c.login();
  await until(
    async () => (await c.request("/environment")).manager.status === "RUNNING",
    120000,
  );
  const run = await c.request("/runs", {
    method: "POST",
    body: { scenario: "redis-outage" },
    status: 201,
  });
  await c.request(`/runs/${run.id}/activate`, { method: "POST" });
  await c.request("/load", {
    method: "POST",
    body: { scenario: "menu", vus: 1, seconds: 5 },
    status: 409,
  });
  record("故障期间拒绝并发启动压测");
  await crashAndRestart(c);
  const restored = await c.request("/runs/" + run.id);
  assert.equal(restored.fault.active, false);
  assert.ok(restored.steps.some((x) => x.title === "场景条件已恢复"));
  assert.equal((await fetch(urls.labApi + "/actuator/health")).status, 200);
  record("管理器异常退出后恢复遗留故障及管理员会话", { runId: run.id });
  const load = await c.request("/load", {
    method: "POST",
    body: { scenario: "menu", vus: 1, seconds: 60 },
    status: 202,
  });
  await until(
    async () =>
      ((await c.request("/runs/" + load.id)).metrics?.requests ?? 0) > 0,
    30000,
  );
  await crashAndRestart(c);
  const interrupted = await c.request("/runs/" + load.id);
  assert.equal(interrupted.status, "INTERRUPTED");
  let alive = true;
  try {
    process.kill(interrupted.pid, 0);
  } catch {
    alive = false;
  }
  assert.equal(alive, false);
  assert.equal(
    readJson(path.join(runtime, "runs", load.id + ".json")).status,
    "INTERRUPTED",
  );
  record("中断压测被标记并回收原 k6 进程", { runId: load.id });
  result.completedAt = new Date().toISOString();
} catch (e) {
  result.error = e.stack;
  console.error(e);
  process.exitCode = 1;
} finally {
  writeJson(path.join(runtime, "lifecycle-verification.json"), result);
}
