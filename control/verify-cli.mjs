import { AdminClient } from "./admin-client.mjs";
import { until } from "./config.mjs";
const mode = process.argv[2] ?? "quick";
try {
  const c = new AdminClient();
  await c.login();
  if (mode === "admin-browser") {
    await import("./verify-admin-browser.mjs");
  } else if (["quick", "backend", "browser"].includes(mode)) {
    const run = await c.request("/checks", {
      method: "POST",
      body: { kind: mode },
      status: 202,
    });
    console.log("任务已启动：" + run.id);
    const result = await until(async () => {
      const r = await c.request("/runs/" + run.id);
      return ["PASSED", "FAILED"].includes(r.status) ? r : null;
    }, 700000);
    console.log(result.title, result.status);
    if (result.status !== "PASSED") throw new Error(result.error);
  } else if (mode === "load") {
    const run = await c.request("/load", {
      method: "POST",
      body: { scenario: "checkout", vus: 2, seconds: 10 },
      status: 202,
    });
    const result = await until(async () => {
      const r = await c.request("/runs/" + run.id);
      return ["PASSED", "FAILED"].includes(r.status) ? r : null;
    }, 120000);
    console.log(result.status, result.metricsSummary);
    if (result.status !== "PASSED") throw new Error(result.error);
  } else if (["cases", "full"].includes(mode)) {
    if (mode === "cases")
      process.env.CONTROL_CASES =
        "insufficient-balance,stock-race,quote-expired,order-expired,duplicate-payment,payment-rollback,refund,redis-outage,mq-outage,payment-response-loss,slow-response";
    await import("./verify.mjs");
  } else throw new Error("不支持的验收模式");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
