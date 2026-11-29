import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AdminClient } from "./admin-client.mjs";
import {
  root,
  runtime,
  urls,
  lab,
  settings,
  writeJson,
  until,
  sleep,
  readJson,
} from "./config.mjs";
import { scenarios } from "./scenarios.mjs";
const result = { startedAt: new Date().toISOString(), checks: [], runs: [] };
const record = (name, details = {}) => {
  result.checks.push({ name, ...details });
  console.log("PASS " + name);
};
try {
  const stranger = new AdminClient();
  await stranger.request("/environment", { status: 401 });
  await stranger.request("/start", {
    method: "POST",
    csrf: false,
    status: 403,
  });
  await stranger.request("/login", {
    method: "POST",
    body: { username: "demo", password: "chilema123" },
    status: 401,
  });
  const c = new AdminClient();
  await c.login();
  record("管理员认证、消费者身份拒绝及 CSRF");
  await until(
    async () => (await c.request("/environment")).manager.status === "RUNNING",
    180000,
  );
  const before = await lab("/state", undefined, urls.devApi);
  assert.equal(before.database, "chilema");
  assert.equal((await lab("/state")).database, "chilema_lab");
  record("开发与验收数据库隔离");
  const selected =
    process.env.CONTROL_CASES?.split(",") ?? scenarios.map((s) => s.id);
  for (const id of selected) {
    const run = await c.request("/runs", {
      method: "POST",
      body: { scenario: id, automatic: true },
      status: 201,
    });
    const done = await until(async () => {
      const r = await c.request("/runs/" + run.id);
      return ["PASSED", "FAILED"].includes(r.status) ? r : null;
    }, 120000);
    result.runs.push({ id: done.id, scenario: id, status: done.status });
    assert.equal(done.status, "PASSED", id + ": " + done.error);
    assert.ok(done.assertions.length >= 2);
    record("真实场景 " + id, { runId: done.id });
    const requests = await c.request("/requests?runId=" + run.id);
    assert.ok(requests.rows.length > 0);
    assert.ok(
      requests.rows.every(
        (r) => r.requestId && typeof r.durationMs === "number",
      ),
    );
    const serialized = JSON.stringify(requests);
    assert.ok(!serialized.includes("CHILEMA_LAB_SESSION="));
    assert.ok(!serialized.includes(settings.controlToken));
    const html = await fetch(urls.admin + `/admin-api/reports/${run.id}/html`, {
      headers: {
        Cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
    assert.equal(html.status, 200);
    assert.ok((await html.text()).includes(done.id));
  }
  if (!process.env.CONTROL_CASES) {
    record("请求关联、敏感内容隐藏及 HTML 报告");
    const state = await lab("/state");
    const generation = (await c.request("/environment")).manager.generation;
    const source = path.join(
      root,
      "backend",
      "src",
      "main",
      "resources",
      "application.yml",
    );
    const marker = `\n# control-reload-verification-${randomUUID()}\n`;
    try {
      fs.appendFileSync(source, marker);
      await until(async () => {
        const e = await c.request("/environment");
        return (
          e.manager.generation > generation &&
          e.states.lab?.data?.instanceId !== state.instanceId
        );
      }, 90000);
      record("源码修改自动编译及 DevTools 实际重载");
    } finally {
      const text = fs.readFileSync(source, "utf8");
      fs.writeFileSync(source, text.replace(marker, ""));
    }
    await until(async () => {
      const e = await c.request("/environment");
      return (
        e.manager.generation > generation + 1 && !e.manager.lastCompile?.error
      );
    }, 90000);
    await c.request("/lab-api", { method: "POST", body: { action: "stop" } });
    assert.equal((await c.request("/session")).user.role, "ADMIN");
    const unavailable = await fetch(urls.proxy + "/api/v1/menu");
    assert.equal(unavailable.status, 502);
    await c.request("/lab-api", { method: "POST", body: { action: "start" } });
    record("业务 API 停机时管理面板仍可恢复");
    if (!process.argv.includes("--no-load")) {
      for (const scenario of ["menu", "checkout", "duplicate-payment"]) {
        const run = await c.request("/load", {
          method: "POST",
          body: { scenario, vus: 2, seconds: 5 },
          status: 202,
        });
        const done = await until(async () => {
          const r = await c.request("/runs/" + run.id);
          return ["PASSED", "FAILED"].includes(r.status) ? r : null;
        }, 90000);
        assert.equal(done.status, "PASSED", scenario + ": " + done.error);
        assert.ok(done.metrics.requests > 0);
        assert.ok(done.summary);
        result.runs.push({
          id: done.id,
          scenario: "load:" + scenario,
          status: done.status,
        });
        record("k6 实际压测 " + scenario, {
          runId: done.id,
          requests: done.metrics.requests,
        });
      }
      const run = await c.request("/load", {
        method: "POST",
        body: { scenario: "menu", vus: 1, seconds: 30 },
        status: 202,
      });
      await sleep(2500);
      await c.request(`/runs/${run.id}/cancel`, { method: "POST" });
      await until(
        async () => (await c.request("/runs/" + run.id)).status === "CANCELLED",
        30000,
      );
      record("压测停止及取消状态");
    }
    const after = await lab("/state", undefined, urls.devApi);
    assert.equal(after.counts.orders, before.counts.orders);
    assert.equal(after.counts.wallet_ledger, before.counts.wallet_ledger);
    assert.deepEqual(after.reconciliation, {
      walletMismatch: 0,
      inventoryMismatch: 0,
    });
    record("验收与压测未修改日常订单或账本");
  }
  result.completedAt = new Date().toISOString();
} catch (e) {
  result.error = e.stack;
  console.error(e);
  process.exitCode = 1;
} finally {
  writeJson(path.join(runtime, "verification.json"), result);
}
