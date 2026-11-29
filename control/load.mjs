import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import os from "node:os";
import {
  root,
  runtime,
  env,
  urls,
  lab,
  writeJson,
  readJson,
} from "./config.mjs";
const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
};
export function k6Path() {
  const bundled = path.join(
    root,
    ".tools",
    "k6-v2.4.0-windows-amd64",
    "k6.exe",
  );
  return process.platform === "win32" && fs.existsSync(bundled)
    ? bundled
    : process.platform === "win32"
      ? null
      : "k6";
}
export async function startLoad(jobs, input) {
  const vus = Number(input.vus),
    seconds = Number(input.seconds),
    scenario = input.scenario;
  if (
    !Number.isInteger(vus) ||
    vus < 1 ||
    vus > 50 ||
    !Number.isInteger(seconds) ||
    seconds < 5 ||
    seconds > 120 ||
    !["menu", "checkout", "duplicate-payment"].includes(scenario)
  )
    throw new Error("压测参数无效：并发 1–50，时长 5–120 秒");
  const binary = k6Path();
  if (!binary) throw new Error("尚未安装 k6，请运行 scripts/install-k6.ps1");
  const run = await jobs.prepare("load", vus);
  run.title = {
    menu: "菜单读取压测",
    checkout: "完整交易压测",
    "duplicate-payment": "重复付款压测",
  }[scenario];
  run.config = { vus, seconds, scenario };
  run.machine = {
    platform: os.platform(),
    arch: os.arch(),
    logicalCores: os.cpus().length,
    totalRamBytes: os.totalmem(),
    node: process.version,
    k6: "2.4.0",
    target: urls.proxy,
  };
  run.status = "RUNNING";
  run.mode = "LOAD";
  run.metrics = {
    requests: 0,
    failures: 0,
    latencies: [],
    timeline: [],
    vus: 0,
  };
  jobs.active = run.id;
  jobs.manager.frozen = true;
  jobs.save(run);
  const dir = path.join(runtime, "reports", run.id);
  fs.mkdirSync(dir, { recursive: true });
  const fixture = jobs.fixture(run.id),
    configFile = path.join(runtime, "private", run.id + "-load.json");
  writeJson(configFile, {
    ...run.config,
    runId: run.id,
    base: urls.proxy,
    actors: fixture.actors,
    sku: fixture,
  });
  const pointsFile = path.join(dir, "samples.ndjson"),
    summaryFile = path.join(dir, "summary.json");
  const child = spawn(
    binary,
    [
      "run",
      "--quiet",
      "--out",
      `json=${pointsFile}`,
      path.join(root, "control", "load.js"),
    ],
    {
      cwd: dir,
      env: {
        ...env,
        CONFIG_PATH: configFile,
        SUMMARY_PATH: summaryFile,
        K6_WEB_DASHBOARD: "true",
        K6_WEB_DASHBOARD_PORT: "-1",
        K6_WEB_DASHBOARD_PERIOD: "1s",
        K6_WEB_DASHBOARD_EXPORT: path.join(dir, "dashboard.html"),
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  run.pid = child.pid;
  jobs.loadProcess = child;
  let offset = 0,
    pending = "",
    lastRequests = 0,
    lastAt = Date.now(),
    settled = false;
  const collect = () => {
    if (!fs.existsSync(pointsFile)) return;
    const size = fs.statSync(pointsFile).size;
    if (size <= offset) return;
    const fd = fs.openSync(pointsFile, "r"),
      b = Buffer.alloc(Math.min(4 * 1024 * 1024, size - offset));
    const count = fs.readSync(fd, b, 0, b.length, offset);
    fs.closeSync(fd);
    offset += count;
    pending += b.toString("utf8");
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) {
      let p;
      try {
        p = JSON.parse(line);
      } catch {
        continue;
      }
      if (p.type !== "Point") continue;
      if (p.metric === "http_reqs") run.metrics.requests += p.data.value;
      if (p.metric === "http_req_failed") run.metrics.failures += p.data.value;
      if (p.metric === "http_req_duration") {
        run.metrics.latencies.push(p.data.value);
        if (run.metrics.latencies.length > 20000) run.metrics.latencies.shift();
      }
      if (p.metric === "vus") run.metrics.vus = p.data.value;
    }
    const now = Date.now();
    run.metrics.p95 = percentile(run.metrics.latencies, 0.95);
    run.metrics.p99 = percentile(run.metrics.latencies, 0.99);
    run.metrics.failureRate =
      run.metrics.failures / Math.max(1, run.metrics.requests);
    run.metrics.rps =
      (run.metrics.requests - lastRequests) /
      Math.max(0.001, (now - lastAt) / 1000);
    run.metrics.timeline.push({
      at: new Date().toISOString(),
      rps: run.metrics.rps,
      p95: run.metrics.p95,
      requests: run.metrics.requests,
    });
    if (run.metrics.timeline.length > 240) run.metrics.timeline.shift();
    lastRequests = run.metrics.requests;
    lastAt = now;
    const { latencies, ...small } = run.metrics;
    run.metricsSummary = small;
  };
  const timer = setInterval(collect, 1000);
  timer.unref();
  for (const s of [child.stdout, child.stderr])
    s.on("data", (b) => fs.appendFileSync(path.join(dir, "k6.log"), b));
  const finish = async (code, error) => {
    if (settled) return;
    settled = true;
    clearInterval(timer);
    collect();
    try {
      run.summary = readJson(summaryFile);
      const metrics = run.summary?.metrics;
      if (metrics) {
        run.metrics.requests =
          metrics.http_reqs?.values?.count ?? run.metrics.requests;
        run.metrics.p95 =
          metrics.http_req_duration?.values?.["p(95)"] ?? run.metrics.p95;
        run.metrics.p99 =
          metrics.http_req_duration?.values?.["p(99)"] ?? run.metrics.p99;
        run.metrics.failureRate =
          metrics.http_req_failed?.values?.rate ?? run.metrics.failureRate;
        run.metrics.rps = metrics.http_reqs?.values?.rate ?? run.metrics.rps;
        const { latencies, ...small } = run.metrics;
        run.metricsSummary = small;
      }
      run.after = await lab("/fixture/" + run.id);
      jobs.assert(
        run,
        "压测后钱包对账差异",
        0,
        run.after.reconciliation.walletMismatch,
      );
      jobs.assert(
        run,
        "压测后库存预占差异",
        0,
        run.after.reconciliation.inventoryMismatch,
      );
      const ids = run.after.payments.map((p) => p.order_id);
      jobs.assert(
        run,
        "每个订单最多一条支付记录",
        ids.length,
        new Set(ids).size,
      );
      if (!run.cancelled) {
        jobs.assert(run, "k6 退出状态", 0, code);
        jobs.assert(run, "实际发起了请求", true, run.metrics.requests > 0);
        if (scenario !== "menu") {
          jobs.assert(
            run,
            "实际完成了付款",
            true,
            run.after.payments.length > 0,
          );
          jobs.assert(
            run,
            "交易退款后钱包恢复",
            fixture.initialBalance,
            run.after.wallet[0].balance,
          );
        }
      }
      run.status = run.cancelled
        ? "CANCELLED"
        : code === 0
          ? "PASSED"
          : "FAILED";
    } catch (e) {
      run.status = run.cancelled ? "CANCELLED" : "FAILED";
      run.error = error?.message ?? e.message;
    } finally {
      run.completedAt = new Date().toISOString();
      delete run.metrics.latencies;
      jobs.active = null;
      jobs.loadProcess = null;
      jobs.manager.frozen = false;
      jobs.save(run);
    }
  };
  child.once("error", (e) => finish(-1, e));
  child.once("exit", (code) => finish(code));
  return run;
}
export function stopLoad(jobs, id) {
  const run = jobs.get(id);
  if (jobs.active !== id || run.type !== "load" || !jobs.loadProcess)
    throw new Error("此压测没有运行");
  run.cancelled = true;
  jobs.save(run);
  jobs.loadProcess.kill("SIGINT");
  return { stopping: true };
}
