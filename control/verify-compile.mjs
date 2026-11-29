import assert from "node:assert/strict";
import path from "node:path";
import { AdminClient } from "./admin-client.mjs";
import { runtime, writeJson, until } from "./config.mjs";
const result = { startedAt: new Date().toISOString(), checks: [] };
try {
  const c = new AdminClient();
  await c.login();
  await until(
    async () => (await c.request("/environment")).manager.status === "RUNNING",
    180000,
  );
  const before = (await c.request("/environment")).manager;
  await c.request("/reload", { method: "POST", status: 202 });
  await c.request("/reload", { method: "POST", status: 202 });
  const rejected = await c.request("/load", {
    method: "POST",
    body: { scenario: "menu", vus: 1, seconds: 5 },
    status: 400,
  });
  assert.match(rejected.message, /编译/);
  result.checks.push("编译期间拒绝启动压测");
  const after = await until(async () => {
    const current = (await c.request("/environment")).manager;
    return !current.compiling && current.generation >= before.generation + 2
      ? current
      : null;
  }, 120000);
  assert.equal(after.lastCompile.status, "PASSED");
  result.checks.push("编译中的第二次请求排队执行，无遗漏");
  result.status = "PASSED";
  console.log("PASS " + result.checks.join("；"));
} catch (e) {
  result.status = "FAILED";
  result.error = e.stack;
  console.error(e);
  process.exitCode = 1;
} finally {
  result.completedAt = new Date().toISOString();
  writeJson(path.join(runtime, "compile-verification.json"), result);
}
