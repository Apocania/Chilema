import path from "node:path";
import { randomUUID } from "node:crypto";
import { AdminClient } from "./admin-client.mjs";
import { Processes } from "./processes.mjs";
import {
  root,
  runtime,
  urls,
  settings,
  env,
  writeJson,
  buildId,
} from "./config.mjs";

// Run outside a panel task: these tests deliberately create their own real panel tasks.
const id = randomUUID();
const result = {
  id,
  kind: "admin-browser",
  buildId: buildId(),
  startedAt: new Date().toISOString(),
  status: "RUNNING",
};
try {
  const c = new AdminClient();
  await c.login();
  const state = await c.request("/environment");
  if (
    state.manager.status !== "RUNNING" ||
    (await c.request("/runs")).some(
      (r) => r.status === "RUNNING" || r.fault?.active,
    )
  )
    throw new Error("请先启动环境，并结束当前测试或恢复故障");
  const manager = new Processes();
  const output = await manager.command(
    process.execPath,
    [
      path.join(root, "frontend/node_modules/@playwright/test/cli.js"),
      "test",
      "admin.spec.ts",
    ],
    {
      name: "admin-browser-tests",
      cwd: path.join(root, "frontend"),
      timeout: 600000,
      extraEnv: {
        E2E_BASE_URL: urls.lab,
        E2E_BROWSER_CHANNEL:
          env.E2E_BROWSER_CHANNEL ??
          (process.platform === "win32" ? "msedge" : ""),
        LAB_API_BASE: urls.labApi,
        LAB_CONTROL_TOKEN: settings.controlToken,
        PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(
          runtime,
          "reports",
          id,
          "browser",
        ),
      },
    },
  );
  result.status = "PASSED";
  result.output = output;
  console.log(output);
} catch (e) {
  result.status = "FAILED";
  result.error = e.message;
  console.error(e.message);
  process.exitCode = 1;
} finally {
  result.completedAt = new Date().toISOString();
  writeJson(path.join(runtime, "admin-browser-verification.json"), result);
}
