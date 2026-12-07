// Real browser / native processes / isolated Docker middleware. Only the model is controlled HTTP.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import {
  FaultRuntime,
  dir,
  apiBase,
  agentBase,
  gate,
  bounded,
  sql,
  rows,
  compose,
} from "./fault-test-runtime.mjs";
import { until, sleep } from "../control/config.mjs";

const selected =
  process.argv.find((x) => x.startsWith("--phase="))?.split("=")[1] ?? "all";
assert.ok(["all", "payment", "interrupt", "control", "mq"].includes(selected));
const r = new FaultRuntime();
const report = {
  startedAt: new Date().toISOString(),
  scope: selected,
  isolated: true,
  model: "controlled native HTTP",
  checks: [],
  status: "RUNNING",
};
const reportPath = path.join(dir, "verification-" + selected + ".json");
function save() {
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
}
function pass(name, evidence) {
  report.checks.push({
    name,
    status: "PASSED",
    at: new Date().toISOString(),
    ...evidence,
  });
  save();
  console.log("PASS " + name);
}
function reconciled(s) {
  assert.equal(s.reconciliation.walletMismatch, 0);
  assert.equal(s.reconciliation.inventoryMismatch, 0);
}
async function payment() {
  const f = await r.fixture("付款响应丢失");
  const prepared = await r.card(f);
  const page = await r.page(f);
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page
    .getByRole("button", { name: new RegExp(f.runId.replace(/-/g, "\\-")) })
    .click();
  const card = page.getByTestId("agent-order-card");
  await card.getByRole("button", { name: /确认并支付/ }).waitFor();
  f.fault = { kind: "payment-response-loss", active: true };
  await card.getByRole("button", { name: /确认并支付/ }).click();
  await until(
    () =>
      r.observations.find(
        (x) =>
          x.runId === f.runId && x.kind === "response-dropped-after-commit",
      ),
    10000,
  );
  const dropped = r.observations.find(
    (x) => x.runId === f.runId && x.kind === "response-dropped-after-commit",
  );
  assert.ok(dropped.path.endsWith("/checkout"));
  const committed = await r.lab("/fixture/" + f.runId);
  assert.equal(committed.payments.length, 1);
  assert.equal(committed.orders[0].payment_state, "PAID");
  reconciled(committed);
  sql(
    `UPDATE quotes SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id='${prepared.card.quoteId}' AND user_id=${f.actors[0].id}`,
  );
  await page.locator(".recovery-banner").waitFor();
  await page.screenshot({
    path: path.join(dir, "payment-unknown.png"),
    fullPage: true,
  });
  await page.reload();
  await page.locator(".recovery-banner").waitFor();
  // The committed card is visible through snapshots; the original operation still needs lookup.
  f.fault.active = false;
  const lookup = page.waitForRequest(
    (req) =>
      req.method() === "GET" &&
      req.url().includes("/operations/AGENT_CHECKOUT/by-key/"),
  );
  await page.locator(".recovery-banner").getByRole("button").click();
  const request = await lookup;
  assert.equal(
    createHash("sha256").update(request.url().split("/").at(-1)).digest("hex"),
    dropped.keyHash,
  );
  await until(
    async () => !(await page.locator(".recovery-banner").count()),
    10000,
  );
  const orderDialog = page.getByRole("dialog", { name: "订单详情" });
  await orderDialog.getByText("已通过模拟钱包支付").waitFor();
  await orderDialog.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page
    .getByTestId("agent-order-card")
    .getByRole("button", { name: "查看订单" })
    .waitFor();
  const after = await r.lab("/fixture/" + f.runId);
  assert.equal(after.orders.length, 1);
  assert.equal(after.payments.length, 1);
  assert.equal(
    after.ledger.filter((x) => x.business_type === "PAYMENT").length,
    1,
  );
  assert.equal(after.reservations.length, 1);
  assert.equal(after.reservations[0].state, "CONSUMED");
  assert.equal(
    Number(after.wallet[0].balance),
    f.initialBalance - prepared.card.snapshot.fees.total,
  );
  assert.equal(Number(after.inventory[0].on_hand), f.initialStock - 1);
  assert.equal(Number(after.inventory[0].reserved), 0);
  assert.equal(
    Number(
      sql(
        `SELECT COUNT(*) FROM user_coupons WHERE user_id=${f.actors[0].id} AND template_id=${f.couponTemplateId} AND state='USED'`,
      ),
    ),
    1,
  );
  reconciled(after);
  await page.screenshot({
    path: path.join(dir, "payment-recovered.png"),
    fullPage: true,
  });
  await f.client.cancel({ id: after.orders[0].id });
  assert.equal(
    (await r.lab("/fixture/" + f.runId)).wallet[0].balance,
    f.initialBalance,
  );
  pass("付款提交后丢响应，刷新后按原键查询，订单/扣款/库存只处理一次", {
    runId: prepared.run.id,
    cardId: prepared.card.cardId,
    orderId: after.orders[0].id,
    responseDroppedAfterCommit: true,
    browserReloaded: true,
    quoteExpiredBeforeRecovery: true,
  });
  await page.context().close();
}

async function interruptions() {
  for (const point of ["PENDING", "COMMITTED"]) {
    const f = await r.fixture("Java中断" + point);
    let task, saved;
    const trigger = "fault_pause_" + f.actors[0].id;
    try {
      if (point === "PENDING") {
        // The trigger holds the real business transaction after its independent PENDING commit.
        sql(
          `CREATE TRIGGER ${trigger} BEFORE INSERT ON agent_drafts FOR EACH ROW SET @fault_pause_result=IF(NEW.user_id=${f.actors[0].id},SLEEP(8),0)`,
        );
      } else r.toolHold = Object.assign(gate(), { skuId: f.skuId });
      task = await r.task(f);
      if (point === "PENDING") {
        await until(
          () =>
            r.workerCalls.find(
              (x) => x.runId === task.run.id && x.name === "quote_selection",
            ),
          45000,
        );
        saved = await until(
          () =>
            rows(
              `SELECT JSON_OBJECT('stepId',step_id,'outcome',outcome) FROM agent_tool_calls WHERE run_id='${task.run.id}' AND tool_name='quote_selection' AND outcome='PENDING'`,
            )[0],
          10000,
        );
        assert.equal(
          Number(
            sql(
              `SELECT COUNT(*) FROM agent_drafts WHERE run_id='${task.run.id}'`,
            ),
          ),
          0,
        );
      } else {
        saved = await bounded(
          r.toolHold.entered,
          "没有到达工具已提交、Python未收到响应的阶段",
        );
        assert.equal(saved.response.outcome, "SUCCEEDED");
        assert.equal(
          Number(
            sql(
              `SELECT COUNT(*) FROM agent_drafts WHERE run_id='${task.run.id}'`,
            ),
          ),
          1,
        );
      }
      await r.stop(r.java);
      if (point === "PENDING") sql(`DROP TRIGGER ${trigger}`);
      r.toolHold?.release();
      await r.startApi();
      const view = await r.finish(f, task);
      assert.equal(view.run.state, "CARD_READY", view.run.errorMessage);
      assert.equal(
        Number(
          sql(
            `SELECT COUNT(*) FROM agent_drafts WHERE run_id='${task.run.id}'`,
          ),
        ),
        1,
      );
      const step = rows(
        `SELECT JSON_OBJECT('stepId',step_id,'outcome',outcome) FROM agent_tool_calls WHERE run_id='${task.run.id}' AND tool_name='quote_selection'`,
      );
      assert.equal(step.length, 1);
      assert.equal(step[0].stepId, saved.stepId);
      assert.equal(step[0].outcome, "SUCCEEDED");
      const attempts = r.workerCalls.filter(
        (x) => x.stepId === saved.stepId,
      ).length;
      assert.ok(attempts >= 2, "必须实际观察到原工具步骤重放");
      assert.equal(
        view.run.toolCount,
        Number(
          sql(
            `SELECT COUNT(*) FROM agent_tool_calls WHERE run_id='${task.run.id}'`,
          ),
        ),
      );
      assert.equal(view.cards.filter((x) => x.runId === task.run.id).length, 1);
      const snapshot = await r.lab("/fixture/" + f.runId);
      assert.equal(snapshot.orders.length, 0);
      assert.equal(snapshot.inventory[0].reserved, 0);
      reconciled(snapshot);
      pass("Java真实中途退出并恢复：" + point, {
        runId: task.run.id,
        stepId: saved.stepId,
        toolTransportAttempts: attempts,
        draftCount: 1,
        cards: 1,
      });
    } finally {
      r.toolHold?.release();
      r.toolHold = null;
      if (point === "PENDING") sql(`DROP TRIGGER IF EXISTS ${trigger}`);
    }
  }
  const f = await r.fixture("Python中断");
  await f.client.request("/me/profile", {
    method: "PATCH",
    body: {
      revision: 0,
      feature: { key: "CATEGORY", value: "轻食", scene: "ALL" },
    },
  });
  const existing = await r.card(f);
  const memories = await f.client.request("/me/memories");
  assert.ok(memories.length);
  const h = r.hold(f, "start", "PYTHON_INTERRUPTION");
  const task = await r.task(f, "PYTHON_INTERRUPTION 预算30元");
  await bounded(h.entered, "Python未开始真实模型请求");
  await r.stop(r.python);
  await r.startPython();
  const metadata = await r.request("/internal/agent-admin/model-settings");
  assert.equal(metadata.hasKey, false);
  const failed = await r.finish(f, task, 65000);
  assert.equal(failed.run.state, "FAILED");
  assert.equal(failed.run.errorCode, "MODEL_KEY_REQUIRED");
  assert.equal(failed.cards.length, 0);
  h.release();
  assert.ok(
    (await f.client.request("/me/memories")).some(
      (x) => x.id === memories[0].id,
    ),
  );
  assert.ok(
    (await f.client.request("/agent/cards/" + existing.card.cardId)).cardId,
  );
  await r.configure();
  const next = await r.card(f);
  assert.equal(next.view.run.state, "CARD_READY");
  pass("Python模型请求中退出：Key清空、旧任务明确结束、新配置可继续", {
    interruptedRunId: task.run.id,
    retainedCardId: existing.card.cardId,
    resumedAsNewRunId: next.run.id,
    hasKeyAfterRestart: false,
    retainedMemoryId: memories[0].id,
  });
}

async function controls() {
  const f = await r.fixture("需求变更");
  const initial = await r.card(f);
  const h = r.hold(f, "start", "CHANGE50");
  const changed = await r.task(
    f,
    "CHANGE50 改成预算50元两份，其他不变",
    initial.conversation,
  );
  try {
    await bounded(h.entered, "新需求未进入真实模型请求");
    let order, refusal;
    try {
      order = await f.client.request(
        "/agent/cards/" + initial.card.cardId + "/checkout",
        {
          method: "POST",
          key: randomUUID(),
          body: { cardRevision: initial.card.cardRevision },
        },
      );
    } catch (e) {
      if (e.status !== 409) throw e;
      refusal = e.code;
    }
    if (order) {
      report.reproduced = [
        ...(report.reproduced ?? []),
        {
          case: "修改需求后、模型尚未写新约束时旧卡仍可支付",
          oldCardId: initial.card.cardId,
          newRunId: changed.run.id,
          orderId: order.id,
        },
      ];
      save();
      await f.client.cancel(order);
      throw new Error("需求变更窗口缺陷：新消息已接收，旧卡仍按旧条件完成付款");
    }
    assert.ok(
      ["CARD_SUPERSEDED", "CARD_CHANGED", "SELECTION_UPDATING"].includes(
        refusal,
      ),
    );
  } finally {
    h.release();
  }
  const view = await r.finish(f, changed);
  assert.equal(view.run.state, "CARD_READY", view.run.errorMessage);
  assert.equal(view.constraints.budget, 5000);
  const latest = view.cards.find((c) => c.runId === changed.run.id);
  assert.equal(latest.snapshot.items[0].quantity, 2);
  assert.equal((await r.lab("/fixture/" + f.runId)).payments.length, 0);
  pass("新需求处理期间旧卡拒付，最终只采用新预算与数量", {
    runId: changed.run.id,
    oldCardId: initial.card.cardId,
    newCardId: latest.cardId,
    budget: 5000,
    quantity: 2,
  });

  const delayed = await r.fixture("取消迟到结果");
  const held = r.hold(delayed, "after_quote");
  const task = await r.task(delayed);
  await bounded(held.entered, "未进入报价后模型等待阶段");
  await delayed.client.request(
    `/agent/conversations/${task.conversation}/cancel`,
    { method: "POST", body: {} },
  );
  held.release();
  const cancelled = await r.finish(delayed, task);
  assert.equal(cancelled.run.state, "CANCELLED");
  await sleep(2000);
  const after = await delayed.client.request(
    "/agent/conversations/" + task.conversation,
  );
  assert.equal(after.cards.length, 0);
  assert.equal(
    Number(
      sql(
        `SELECT COUNT(*) FROM agent_tool_calls WHERE run_id='${task.run.id}' AND tool_name='present_order_card'`,
      ),
    ),
    0,
  );
  assert.equal(
    after.events.filter(
      (e) =>
        e.runId === task.run.id &&
        e.type === "message" &&
        e.data.role === "assistant",
    ).length,
    0,
  );
  pass("用户取消后释放真实迟到模型回复，不再出卡或写回复", {
    runId: task.run.id,
    state: after.run.state,
    cards: 0,
  });

  const forgotten = await r.fixture("忘记期间旧结果");
  const profile = await forgotten.client.request("/me/profile", {
    method: "PATCH",
    body: {
      revision: 0,
      feature: { key: "EXCLUDE_INGREDIENT", value: "香菜", scene: "ALL" },
    },
  });
  const feature = profile.features.find((x) => x.key === "EXCLUDE_INGREDIENT");
  assert.ok(feature);
  const old = r.hold(forgotten, "after_tools");
  const running = await r.task(forgotten);
  await bounded(old.entered, "未进入含偏好上下文的模型请求");
  assert.ok(JSON.stringify(r.modelRequests.at(-1).body).includes("香菜"));
  const second = await r.page(forgotten);
  await second.getByRole("button", { name: "我的偏好", exact: true }).click();
  await second
    .getByRole("button", { name: "忘记香菜偏好", exact: true })
    .click();
  await second
    .getByRole("heading", { name: "已忘记的偏好", exact: true })
    .waitFor();
  old.release();
  const invalidated = await r.finish(forgotten, running);
  assert.equal(invalidated.run.state, "CANCELLED");
  assert.equal(invalidated.cards.length, 0);
  const offset = r.modelRequests.length;
  const fresh = await r.card(forgotten, "预算30元，重新选餐");
  const currentRequests = r.modelRequests
    .slice(offset)
    .filter((x) => x.fixture === forgotten.runId);
  assert.ok(currentRequests.length);
  assert.ok(
    currentRequests.every((x) => !JSON.stringify(x.body).includes("香菜")),
    "新任务不能再次收到已忘记的偏好",
  );
  pass("第二页面忘记偏好，旧模型结果作废，新任务上下文不复活", {
    oldRunId: running.run.id,
    newRunId: fresh.run.id,
    forgottenFeatureId: feature.id,
  });
  await second.context().close();
}

async function mqRefund() {
  const f = await r.fixture("MQ停机退款");
  const user = f.actors[0].id;
  const explicit = await f.client.request("/me/profile", {
    method: "PATCH",
    body: {
      revision: 0,
      feature: { key: "CATEGORY", value: "饮品", scene: "ALL" },
    },
  });
  const explicitId = explicit.features.find((x) => x.source === "EXPLICIT").id;
  const orders = [];
  for (let i = 0; i < 2; i++) {
    const prepared = await r.card(f);
    orders.push(
      await f.client.request(
        "/agent/cards/" + prepared.card.cardId + "/checkout",
        {
          method: "POST",
          key: randomUUID(),
          body: { cardRevision: prepared.card.cardRevision },
        },
      ),
    );
  }
  const feature = await until(async () => {
    const profile = await f.client.request("/me/profile");
    return profile.features.find(
      (x) =>
        x.source === "INFERRED" &&
        x.key === "CATEGORY" &&
        x.value === "轻食" &&
        x.scene === "ALL" &&
        x.evidenceCount === 2,
    );
  }, 45000);
  const before = await f.client.request("/me/memories");
  assert.equal(before.filter((x) => x.kind === "SELECTION_EPISODE").length, 2);
  assert.ok(before.some((x) => x.sourceId === feature.id));
  const clicksBefore = Number(
    sql(
      `SELECT COUNT(*) FROM behavior_events WHERE user_id=${user} AND event_type IN('CLICK','EXPOSURE','VIEW','ADD_TO_CART')`,
    ),
  );
  let delayed = false,
    observed;
  const start = Date.now();
  try {
    compose("stop", "rabbitmq");
    assert.ok(
      !compose("ps", "--status", "running", "--services")
        .split(/\r?\n/)
        .includes("rabbitmq"),
      "MQ必须实际停止",
    );
    await f.client.cancel(orders[0]);
    const immediate = await f.client.request("/me/memories");
    assert.ok(
      !immediate.some(
        (x) => x.sourceType === "ORDER" && x.sourceId === orders[0].id,
      ),
    );
    try {
      await until(
        () =>
          Number(
            sql(
              `SELECT COUNT(*) FROM profile_feature_evidence WHERE feature_id='${feature.id}' AND source_type='ORDER' AND source_id='${orders[0].id}'`,
            ),
          ) === 0,
        65000,
      );
    } catch (error) {
      delayed = true;
      observed = rows(
        `SELECT JSON_OBJECT('revision',projection_revision,'projectedEventSeq',projected_event_seq,'projectedAt',CAST(projected_at AS CHAR)) FROM user_profile_state WHERE user_id=${user}`,
      )[0];
      report.reproduced = [
        ...(report.reproduced ?? []),
        {
          case: "MQ停机退款后超过两个补扫周期仍保留该订单画像贡献",
          orderId: orders[0].id,
          featureId: feature.id,
          waitedMs: Date.now() - start,
          projection: observed,
        },
      ];
      save();
    }
    assert.equal(
      Number(
        sql(
          `SELECT COUNT(*) FROM behavior_events WHERE user_id=${user} AND event_type IN('CLICK','EXPOSURE','VIEW','ADD_TO_CART')`,
        ),
      ),
      clicksBefore,
      "不能靠新浏览行为推动补偿",
    );
    const snapshot = await r.lab("/fixture/" + f.runId);
    assert.equal(
      snapshot.orders.find((x) => x.id === orders[0].id).payment_state,
      "REFUNDED",
    );
    assert.equal(
      snapshot.orders.find((x) => x.id === orders[1].id).payment_state,
      "PAID",
    );
    reconciled(snapshot);
  } finally {
    compose("start", "rabbitmq");
    await until(async () => {
      try {
        return (await fetch(apiBase + "/actuator/health")).ok;
      } catch {
        return false;
      }
    }, 45000);
  }
  await until(
    () =>
      Number(
        sql(
          `SELECT COUNT(*) FROM profile_feature_evidence WHERE feature_id='${feature.id}' AND source_type='ORDER' AND source_id='${orders[0].id}'`,
        ),
      ) === 0,
    30000,
  );
  if (delayed)
    throw new Error(
      "MQ退款补偿缺陷：MQ停机期间没有新浏览行为，退款订单贡献超过65秒仍未撤销；恢复MQ后才纠正",
    );
  const after = await f.client.request("/me/profile");
  const current = after.features.find((x) => x.id === feature.id);
  assert.equal(current.evidenceCount, 1);
  assert.ok(
    after.features.some((x) => x.id === explicitId && x.source === "EXPLICIT"),
  );
  const memories = await f.client.request("/me/memories");
  assert.ok(
    memories.some(
      (x) => x.sourceType === "ORDER" && x.sourceId === orders[1].id,
    ),
  );
  assert.ok(
    !memories.some((x) => x.sourceId === feature.id),
    "推断证据由2降为1后，不应继续返回旧的两次偏好摘要",
  );
  assert.equal(
    Number(
      sql(
        `SELECT COUNT(*) FROM profile_feature_evidence WHERE feature_id='${feature.id}' AND source_type='ORDER'`,
      ),
    ),
    1,
  );
  pass("MQ真实停机退款：无新浏览也能撤销来源，恢复后不重计，保留其他依据", {
    refundedOrderId: orders[0].id,
    retainedOrderId: orders[1].id,
    explicitFeatureId: explicitId,
    featureId: feature.id,
    remainingOrderEvidence: 1,
    elapsedMs: Date.now() - start,
  });
}

try {
  save();
  console.log("Starting isolated real fault environment");
  await r.start();
  if (["all", "payment"].includes(selected)) await payment();
  if (["all", "interrupt"].includes(selected)) await interruptions();
  if (["all", "control"].includes(selected)) await controls();
  if (["all", "mq"].includes(selected)) await mqRefund();
  if (selected === "all") {
    const f = await r.fixture("故障恢复后普通点餐");
    const prepared = await r.card(f);
    const order = await f.client.request(
      "/agent/cards/" + prepared.card.cardId + "/checkout",
      {
        method: "POST",
        key: randomUUID(),
        body: { cardRevision: prepared.card.cardRevision },
      },
    );
    assert.equal(order.paymentState, "PAID");
    await f.client.cancel(order);
    const snapshot = await r.lab("/fixture/" + f.runId);
    assert.equal(Number(snapshot.wallet[0].balance), f.initialBalance);
    reconciled(snapshot);
    pass("全部故障解除后，普通选餐、支付、退款和对账正常", {
      runId: prepared.run.id,
      orderId: order.id,
    });
  }
  report.status = "PASSED";
} catch (error) {
  for (const context of r.browser?.contexts() ?? [])
    for (const page of context.pages())
      await page
        .screenshot({
          path: path.join(dir, "failure-" + selected + ".png"),
          fullPage: true,
        })
        .catch(() => {});
  report.status = "FAILED";
  report.error = error.message;
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await r.close();
  report.finishedAt = new Date().toISOString();
  save();
  if (report.status === "FAILED") {
    fs.mkdirSync(path.join(dir, "failures"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "failures", selected + "-" + Date.now() + ".json"),
      JSON.stringify(report, null, 2),
    );
  }
}
