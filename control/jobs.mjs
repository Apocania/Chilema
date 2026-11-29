import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { execFileSync } from "node:child_process";
import {
  root,
  runtime,
  settings,
  urls,
  readJson,
  writeJson,
  lab,
  publicFixture,
  buildId,
  digest,
  until,
  sleep,
} from "./config.mjs";
import { scenarioById, scenarios } from "./scenarios.mjs";
import { BusinessClient } from "./business-client.mjs";

export class Jobs {
  constructor(manager) {
    this.manager = manager;
    this.runs = new Map();
    this.sessions = new Map();
    this.observations = [];
    this.active = null;
    for (const dir of ["runs", "private", "reports"])
      fs.mkdirSync(path.join(runtime, dir), { recursive: true });
    for (const name of fs.readdirSync(path.join(runtime, "runs"))) {
      if (!name.endsWith(".json")) continue;
      const r = readJson(path.join(runtime, "runs", name));
      if (!r?.id) continue;
      delete r.recovering;
      if (r.status === "RUNNING") {
        if (r.type === "load" && r.pid) {
          try {
            const cmd =
              process.platform === "win32"
                ? execFileSync(
                    "powershell.exe",
                    [
                      "-NoProfile",
                      "-Command",
                      `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(r.pid)}').CommandLine`,
                    ],
                    { encoding: "utf8", windowsHide: true },
                  )
                : fs.readFileSync(`/proc/${r.pid}/cmdline`, "utf8");
            if (
              cmd.includes(r.id) &&
              cmd.toLowerCase().includes(runtime.toLowerCase())
            )
              process.kill(r.pid, "SIGTERM");
          } catch {}
        }
        r.status = "INTERRUPTED";
        r.error = "管理服务上次退出时任务尚未完成";
        r.completedAt = new Date().toISOString();
      }
      this.runs.set(r.id, r);
      this.save(r);
    }
    for (const r of this.runs.values()) {
      try {
        for (const a of this.fixture(r.id).actors)
          this.sessions.set(digest(a.sessionCookie), r.id);
      } catch {}
    }
    this.timer = setInterval(() => {
      for (const r of this.runs.values())
        if (
          r.fault?.active &&
          r.fault.expiresAt <= Date.now() &&
          !r.recovering &&
          !this.transitioning
        )
          this.recover(r.id).catch((e) => {
            r.recoveryError = e.message;
            this.save(r);
          });
    }, 1000);
    this.timer.unref();
  }
  save(run) {
    run.updatedAt = new Date().toISOString();
    writeJson(path.join(runtime, "runs", run.id + ".json"), run);
  }
  fixture(id) {
    const f = readJson(path.join(runtime, "private", id + ".json"));
    if (!f) throw new Error("场景数据不存在");
    return f;
  }
  list() {
    return [...this.runs.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
      .map((r) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        scenario: r.scenario,
        status: r.status,
        createdAt: r.createdAt,
        completedAt: r.completedAt,
        buildId: r.buildId,
        config: r.config,
        metricsSummary: r.metricsSummary,
        browserReport: r.browserReport,
        error: r.error,
        fault: r.fault,
      }));
  }
  get(id) {
    const r = this.runs.get(id);
    if (!r) throw Object.assign(new Error("任务不存在"), { status: 404 });
    return r;
  }
  busy() {
    return (
      this.active ||
      this.preparing ||
      this.transitioning ||
      [...this.runs.values()].find((r) => r.fault?.active)?.id
    );
  }
  requireReady() {
    if (
      this.manager.status !== "RUNNING" ||
      this.manager.compiling ||
      this.manager.lastCompile?.status !== "PASSED"
    )
      throw new Error("请先启动服务并完成 Java 编译");
  }
  idle(id) {
    const busy = this.busy();
    if (busy && busy !== id)
      throw Object.assign(
        new Error("另一个测试、压测或故障正在执行，请先恢复或结束该任务"),
        { status: 409 },
      );
  }
  step(run, title, details) {
    run.steps.push({ title, at: new Date().toISOString(), details });
    this.save(run);
  }
  assert(run, title, expected, actual) {
    const ok = isDeepStrictEqual(expected, actual);
    run.assertions.push({
      title,
      expected,
      actual,
      status: ok ? "PASSED" : "FAILED",
    });
    this.save(run);
    if (!ok)
      throw new Error(
        title +
          "：预期 " +
          JSON.stringify(expected) +
          "，实际 " +
          JSON.stringify(actual),
      );
  }
  async prepare(scenario, participants) {
    this.requireReady();
    this.idle();
    if (scenario !== "load" && !scenarioById(scenario))
      throw new Error("未知场景");
    const id = randomUUID(),
      definition = scenarioById(scenario);
    this.preparing = id;
    const run = {
      id,
      type: scenario === "load" ? "load" : "scenario",
      scenario,
      title: definition?.title ?? "性能压测",
      status: "PREPARING",
      createdAt: new Date().toISOString(),
      environment: "独立验收环境",
      buildId: buildId(),
      steps: [],
      assertions: [],
    };
    this.runs.set(id, run);
    this.save(run);
    try {
      const password = createHmac("sha256", settings.authSecret)
        .update(id)
        .digest("hex")
        .slice(0, 28);
      const fixture = await lab("/fixture", {
        runId: id,
        scenario,
        password,
        participants: participants ?? (scenario === "stock-race" ? 2 : 1),
      });
      writeJson(path.join(runtime, "private", id + ".json"), fixture);
      run.fixture = publicFixture(fixture);
      for (const a of fixture.actors)
        this.sessions.set(digest(a.sessionCookie), id);
      run.status = "READY";
      run.before = await lab("/fixture/" + id);
      this.step(run, "场景数据已准备", {
        users: fixture.actors.map((a) => a.username),
        skuId: fixture.skuId,
        stock: fixture.initialStock,
        balance: fixture.initialBalance,
      });
      return run;
    } catch (e) {
      run.status = "FAILED";
      run.error = e.message;
      this.save(run);
      throw e;
    } finally {
      this.preparing = null;
    }
  }
  observe(runId, event) {
    if (!runId) return;
    this.observations.unshift({
      runId,
      at: new Date().toISOString(),
      ...event,
    });
    if (this.observations.length > 2000) this.observations.pop();
  }
  faultFor(id) {
    const r = this.runs.get(id);
    return r?.fault?.active && r.fault.expiresAt > Date.now() ? r.fault : null;
  }
  async activate(id) {
    this.requireReady();
    this.idle(id);
    const r = this.get(id),
      f = this.fixture(id),
      kind = r.scenario;
    if (r.fault?.active) return r;
    this.transitioning = id;
    r.fault = { kind, active: true, expiresAt: Date.now() + 120000 };
    this.step(r, "启用场景条件", kind);
    try {
      if (["quote-expired", "order-expired", "payment-rollback"].includes(kind))
        await lab("/fixture/" + id + "/rule", { kind });
      else if (["redis-outage", "mq-outage"].includes(kind))
        await this.manager.labDocker([
          "stop",
          kind === "redis-outage" ? "redis" : "rabbitmq",
        ]);
      else if (kind === "stock-race") {
        const c = new BusinessClient(f.actors[1], id);
        const order = await c.order(f);
        r.contenderOrder = order.id;
      } else if (kind === "duplicate-payment") {
        const snapshot = await lab("/fixture/" + id);
        const order = snapshot.orders.find(
          (o) => o.user_id === f.actors[0].id && o.payment_state === "PENDING",
        );
        if (!order) throw new Error("请先在用户端提交待支付订单");
        const c = new BusinessClient(f.actors[0], id);
        await Promise.all(Array.from({ length: 20 }, () => c.pay(order)));
        this.step(r, "20 次并发付款已返回");
      }
      r.status = r.status === "RUNNING" ? "RUNNING" : "ACTIVE";
      this.save(r);
      return r;
    } catch (e) {
      try {
        await this.recover(id);
      } catch (recovery) {
        r.recoveryError = recovery.message;
        this.save(r);
      }
      throw e;
    } finally {
      this.transitioning = null;
    }
  }
  async recover(id) {
    const r = this.get(id);
    if (r.recovering) return r;
    r.recovering = true;
    this.save(r);
    try {
      const kind = r.fault?.kind ?? r.scenario;
      if (["redis-outage", "mq-outage"].includes(kind))
        await this.manager.labDocker([
          "start",
          kind === "redis-outage" ? "redis" : "rabbitmq",
        ]);
      if (kind === "stock-race" && r.contenderOrder) {
        const f = this.fixture(id);
        await new BusinessClient(f.actors[1], id).cancel({
          id: r.contenderOrder,
        });
      }
      if (this.manager.status === "RUNNING")
        await lab("/fixture/" + id + "/recover", {});
      if (r.fault) r.fault.active = false;
      delete r.recoveryError;
      this.step(r, "场景条件已恢复");
      if (this.manager.status === "RUNNING")
        r.afterRecovery = await lab("/fixture/" + id);
      if (r.status === "ACTIVE") r.status = "READY";
      return r;
    } finally {
      delete r.recovering;
      this.save(r);
    }
  }
  async recoverStartup() {
    for (const r of this.runs.values())
      if (r.fault?.active) await this.recover(r.id);
  }
  async snapshot(id) {
    const r = this.get(id);
    r.snapshot = await lab("/fixture/" + id);
    this.save(r);
    return r.snapshot;
  }
  async inspect(id, { automatic = false } = {}) {
    const r = this.get(id),
      f = this.fixture(id),
      s = await this.snapshot(id),
      requests = await lab("/requests?runId=" + id);
    r.requests = requests;
    r.proxyRequests = this.observations
      .filter((o) => o.runId === id)
      .slice(0, 200);
    const ownerOrders = s.orders.filter((o) => o.user_id === f.actors[0].id),
      paid = s.payments.filter((p) =>
        ownerOrders.some((o) => o.id === p.order_id),
      );
    const attempts = requests.filter(
      (q) => q.method === "POST" && q.path.endsWith("/payments"),
    );
    const checks = [];
    const add = (title, expected, actual, ready = true) =>
      checks.push({
        title,
        expected,
        actual,
        status: !ready
          ? "WAITING"
          : isDeepStrictEqual(expected, actual)
            ? "PASSED"
            : "FAILED",
      });
    add("钱包余额与流水合计一致", 0, s.reconciliation.walletMismatch);
    add("库存预占与记录一致", 0, s.reconciliation.inventoryMismatch);
    const errorCode = (code) => requests.some((q) => q.response?.code === code);
    switch (r.scenario) {
      case "insufficient-balance":
        add(
          "观察到余额不足拒绝",
          true,
          errorCode("INSUFFICIENT_BALANCE"),
          attempts.length > 0,
        );
        add("没有支付记录", 0, paid.length);
        add("钱包未扣款", 1000, s.wallet[0].balance);
        break;
      case "stock-race":
        add("只有一个订单预占成功", 1, s.orders.length, s.orders.length > 0);
        add(
          "观察到库存不足拒绝",
          true,
          errorCode("OUT_OF_STOCK"),
          requests.some((q) => q.path === "/api/v1/orders" && q.status === 409),
        );
        break;
      case "quote-expired":
        add(
          "过期报价要求再次确认",
          true,
          errorCode("QUOTE_EXPIRED"),
          requests.some((q) => q.path === "/api/v1/orders"),
        );
        break;
      case "order-expired":
        add(
          "订单超时关闭",
          true,
          ownerOrders.some((o) => o.payment_state === "CLOSED"),
          ownerOrders.length > 0,
        );
        add(
          "预占全部释放",
          true,
          s.reservations.length > 0 &&
            s.reservations.every((x) => x.state === "RELEASED"),
          ownerOrders.some((o) => o.payment_state === "CLOSED"),
        );
        break;
      case "duplicate-payment":
        add("只生成一笔支付", 1, paid.length, attempts.length > 0);
        add(
          "只记录一次扣款",
          1,
          s.ledger.filter((x) => x.business_type === "PAYMENT").length,
          attempts.length > 0,
        );
        add(
          "钱包只扣 ¥27",
          f.initialBalance - 2700,
          s.wallet[0].balance,
          attempts.length > 0,
        );
        break;
      case "payment-rollback":
        add(
          "观察到提交前异常",
          true,
          errorCode("LAB_STORAGE_FAILURE"),
          attempts.length > 0,
        );
        add("没有支付记录", 0, paid.length);
        add("钱包回滚", f.initialBalance, s.wallet[0].balance);
        add(
          "库存未消费",
          true,
          s.reservations.length > 0 &&
            s.reservations.every((x) => x.state === "HELD"),
          attempts.length > 0,
        );
        break;
      case "refund":
        add(
          "订单已退款",
          true,
          ownerOrders.some((o) => o.payment_state === "REFUNDED"),
          ownerOrders.length > 0,
        );
        add(
          "钱包恢复开户余额",
          f.initialBalance,
          s.wallet[0].balance,
          attempts.length > 0,
        );
        add(
          "仅一条退款流水",
          1,
          s.ledger.filter((x) => x.business_type === "REFUND").length,
          attempts.length > 0,
        );
        break;
      case "mq-outage":
        add("付款已成功提交", 1, paid.length, attempts.length > 0);
        add(
          "付款事件保存在 Outbox",
          true,
          s.outbox.some((x) => x.event_type === "order.paid"),
          attempts.length > 0,
        );
        break;
      case "redis-outage":
        add(
          "菜单实际请求成功",
          true,
          requests.some((q) => q.path.includes("/menu") && q.status === 200),
          requests.some((q) => q.path.includes("/menu")),
        );
        add(
          "已登录交易建单成功",
          true,
          ownerOrders.length > 0,
          requests.some((q) => q.path === "/api/v1/orders"),
        );
        break;
      case "payment-response-loss":
        add(
          "成功响应已在代理截断",
          true,
          r.proxyRequests.some(
            (q) => q.kind === "response-dropped-after-commit",
          ),
          attempts.length > 0,
        );
        add("数据库只有一笔支付", 1, paid.length, attempts.length > 0);
        break;
      case "slow-response":
        add(
          "观察到至少 3 秒菜单等待",
          true,
          r.proxyRequests.some(
            (q) => q.path.includes("/menu") && q.durationMs >= 2900,
          ),
          r.proxyRequests.some((q) => q.path.includes("/menu")),
        );
        break;
    }
    r.checks = checks;
    if (!automatic)
      r.status = checks.some((c) => c.status === "WAITING")
        ? "WAITING"
        : checks.every((c) => c.status === "PASSED")
          ? "PASSED"
          : "FAILED";
    if (!automatic && ["PASSED", "FAILED"].includes(r.status))
      r.completedAt = new Date().toISOString();
    this.save(r);
    return r;
  }
  async automatic(id) {
    this.requireReady();
    this.idle(id);
    const r = this.get(id);
    if (this.active) throw new Error("任务正在执行");
    this.active = id;
    this.manager.frozen = true;
    r.status = "RUNNING";
    r.mode = "AUTOMATIC";
    r.assertions = [];
    this.save(r);
    const f = this.fixture(id),
      c = new BusinessClient(f.actors[0], id);
    try {
      const rejected = async (fn, code) => {
        let actual;
        try {
          await fn();
          actual = "ACCEPTED";
        } catch (e) {
          actual = e.code ?? e.message;
        }
        this.assert(r, "业务拒绝类型", code, actual);
      };
      if (r.scenario === "stock-race") {
        const q = await c.quote(f);
        await this.activate(id);
        await rejected(() => c.place(q), "OUT_OF_STOCK");
      } else if (r.scenario === "quote-expired") {
        await this.activate(id);
        const q = await c.quote(f);
        await rejected(() => c.place(q), "QUOTE_EXPIRED");
      } else if (r.scenario === "order-expired") {
        await this.activate(id);
        const order = await c.order(f);
        await until(
          async () =>
            (await c.request("/orders/" + order.id)).paymentState === "CLOSED",
          18000,
        );
      } else if (r.scenario === "slow-response") {
        await this.activate(id);
        await c.request("/menu?storeId=" + f.storeId);
      } else if (r.scenario === "redis-outage") {
        await c.request("/auth/csrf");
        await this.activate(id);
        await c.request("/menu?storeId=" + f.storeId);
        const o = await c.order(f);
        await c.cancel(o);
      } else {
        const order = await c.order(f);
        this.step(r, "真实 API 已创建待支付订单", order.id);
        if (r.scenario === "insufficient-balance")
          await rejected(() => c.pay(order), "INSUFFICIENT_BALANCE");
        else if (r.scenario === "duplicate-payment") await this.activate(id);
        else if (r.scenario === "refund") {
          await c.pay(order);
          await c.cancel(order);
          await c.cancel(order);
        } else if (r.scenario === "payment-rollback") {
          await this.activate(id);
          await rejected(() => c.pay(order), "LAB_STORAGE_FAILURE");
        } else if (r.scenario === "mq-outage") {
          await this.activate(id);
          await c.pay(order);
          this.assert(
            r,
            "MQ 离线时余额已扣款",
            f.initialBalance - 2700,
            (await c.request("/wallet")).balance,
          );
        } else if (r.scenario === "payment-response-loss") {
          await this.activate(id);
          const key = randomUUID();
          let lost = false;
          try {
            await c.pay(order, key);
          } catch {
            lost = true;
          }
          this.assert(r, "客户端未收到支付响应", true, lost);
          r.paymentKey = key;
          r.paymentOrder = order.id;
        }
      }
      await this.inspect(id, { automatic: true });
      for (const check of r.checks)
        this.assert(r, check.title, check.expected, check.actual);
      await this.recover(id);
      if (r.scenario === "mq-outage") {
        await until(async () => {
          const s = await lab("/fixture/" + id);
          return (
            s.outbox.some(
              (x) => x.event_type === "order.paid" && x.status === "SENT",
            ) &&
            s.orders.some(
              (o) => o.next_run_at || o.fulfillment_state !== "NOT_STARTED",
            )
          );
        }, 60000);
        this.step(r, "原付款事件已恢复发送并消费，履约已安排");
      }
      if (r.scenario === "payment-response-loss") {
        await c.pay({ id: r.paymentOrder }, r.paymentKey);
        const s = await lab("/fixture/" + id);
        this.assert(r, "恢复后原键重试没有重复扣款", 1, s.payments.length);
      }
      r.status = "PASSED";
      r.completedAt = new Date().toISOString();
      this.step(r, "自动验收完成");
    } catch (e) {
      r.status = "FAILED";
      r.error = e.message;
      this.step(r, "自动验收失败", e.message);
    } finally {
      try {
        if (r.fault?.active) await this.recover(id);
      } catch (e) {
        r.recoveryError = e.message;
        r.status = "FAILED";
      }
      this.active = null;
      this.manager.frozen = false;
      r.completedAt ??= new Date().toISOString();
      this.save(r);
    }
    return r;
  }
  async close() {
    clearInterval(this.timer);
    if (this.active) {
      const r = this.runs.get(this.active);
      if (r?.type !== "load") {
        r.status = "INTERRUPTED";
        r.error = "管理服务已停止，任务未完成";
        this.save(r);
      }
    }
    for (const r of this.runs.values())
      if (r.fault?.active)
        try {
          await this.recover(r.id);
        } catch (e) {
          this.manager.log("恢复待下次启动继续：" + e.message);
        }
  }
}
