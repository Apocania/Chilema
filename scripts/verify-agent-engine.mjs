// Actual Java/Python/HTTP/DB path with a controlled loopback model. No real key or model charge.
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { urls, lab, runtime, sleep, until } from "../control/config.mjs";
import { modelSettings } from "../control/model-settings.mjs";
import { BusinessClient } from "../control/business-client.mjs";

await until(async () => {
  try {
    return (
      (await fetch(urls.labApi + "/actuator/health")).ok &&
      (await fetch("http://127.0.0.1:18101/health")).ok
    );
  } catch {
    return false;
  }
}, 90000);
const original = await modelSettings("lab", "GET");
assert.equal(original.status, 200);
assert.equal(
  original.body.hasKey,
  false,
  "本测试只在验收环境当前没有真实 Key 时运行，避免替换运行中的凭据",
);
const runId = randomUUID();
const fixture = await lab("/fixture", {
  runId,
  scenario: "agent",
  participants: 1,
  password: randomUUID(),
});
const client = new BusinessClient(fixture.actors[0], runId, urls.labApi);
const conversation = randomUUID(),
  prefix = "/agent/conversations/" + conversation;
let ok = false,
  requests = 0;
const server = http.createServer(async (req, res) => {
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests++;
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, undefined);
    const schemas = new Map(
      body.tools.map((tool) => [tool.function.name, tool.function.parameters]),
    );
    assert.ok(schemas.has("set_constraints"));
    assert.ok(
      !Object.hasOwn(schemas.get("quote_selection").properties, "budget"),
    );
    const messages = body.messages;
    const lastUser = messages.findLastIndex(
      (message) => message.role === "user",
    );
    const current = messages.slice(lastUser + 1);
    const results = current
      .filter((message) => message.role === "tool")
      .map((message) => JSON.parse(message.content));
    const changed = messages[lastUser].content.includes("50");
    const coupon =
      results
        .findLast((result) => result.coupons)
        ?.coupons.find((c) => c.storeId === fixture.storeId)?.userCouponId ??
      null;
    const stages = [
      ["load_skill", { skillId: "meal-selection", purpose: "核对本轮选餐步骤" }],
      ["load_skill", { skillId: "coupon-selection", purpose: "核对当前优惠" }],
      ["set_constraints", { budget: changed ? 5000 : 3000 }],
      ["get_store_menu", { storeId: fixture.storeId }],
      ["list_coupons", { storeId: fixture.storeId }],
      ["claim_coupon", { couponId: fixture.couponTemplateId }],
      [
        "quote_selection",
        {
          items: [
            { skuId: fixture.skuId, quantity: changed ? 2 : 1, note: "" },
          ],
          addressId: fixture.actors[0].addressId,
          couponId: coupon,
        },
      ],
      [
        "present_order_card",
        {
          quoteId: results.find((result) => result.quoteId)?.quoteId,
          reason: "按最新预算准备方案",
        },
      ],
    ];
    let message = {
        role: "assistant",
        content: "选餐卡片已准备好，请核对后确认支付。",
      },
      finish = "stop";
    if (results.length < stages.length) {
      const [name, args] = stages[results.length];
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-" + results.length,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      };
      finish = "tool_calls";
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ index: 0, finish_reason: finish, message }],
        usage: { total_tokens: 1 },
      }),
    );
  } catch {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "controlled provider contract failed" },
      }),
    );
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

async function cardFor(text) {
  const task = await client.request(prefix + "/messages", {
    method: "POST",
    body: {
      requestKey: randomUUID(),
      addressId: fixture.actors[0].addressId,
      text,
    },
  });
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const view = await client.request(prefix);
    if (
      view.run?.id === task.id &&
      !["QUEUED", "RUNNING"].includes(view.run.state)
    ) {
      assert.equal(
        view.run.state,
        "CARD_READY",
        view.run.errorMessage ?? "没有生成卡片",
      );
      return view.cards.find(
        (card) => card.runId === task.id && card.status === "QUOTED",
      );
    }
    await sleep(250);
  }
  throw new Error("受控模型链路未在时限内完成");
}
try {
  const configured = await modelSettings("lab", "PUT", {
    ...original.body,
    enabled: true,
    protocol: "chat_completions",
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    model: "controlled-engine-test",
    credentialRef: "",
    apiKey: "",
    clearApiKey: true,
    maxTurns: 10,
    maxTools: 16,
    taskTimeout: 90,
  });
  assert.equal(configured.status, 200);
  await client.request("/agent/conversations", {
    method: "POST",
    body: { id: conversation },
  });
  const first = await cardFor("预算30元，选一份实验饭");
  assert.ok(first);
  assert.equal(first.budget, 3000);
  const second = await cardFor("那改成50元，换成两份");
  assert.ok(second);
  assert.equal(second.budget, 5000);
  assert.equal(second.snapshot.items[0].quantity, 2);
  assert.ok(
    second.snapshot.fees.total > 3000 && second.snapshot.fees.total <= 5000,
  );
  await client.request("/agent/cards/" + first.cardId + "/checkout", {
    method: "POST",
    key: randomUUID(),
    body: { cardRevision: first.cardRevision },
    status: 409,
  });
  const key = randomUUID();
  const paid = await Promise.all(
    [0, 1].map(() =>
      client.request("/agent/cards/" + second.cardId + "/checkout", {
        method: "POST",
        key,
        body: { cardRevision: second.cardRevision },
      }),
    ),
  );
  assert.equal(paid[0].id, paid[1].id);
  assert.equal(paid[0].paymentState, "PAID");
  const snapshot = await lab("/fixture/" + runId);
  assert.equal(snapshot.payments.length, 1);
  assert.equal(snapshot.reconciliation.walletMismatch, 0);
  assert.equal(snapshot.reconciliation.inventoryMismatch, 0);
  await client.cancel(paid[0]);
  const restored = await lab("/fixture/" + runId);
  assert.equal(Number(restored.wallet[0].balance), fixture.initialBalance);
  const history = await client.request(prefix);
  assert.equal(
    history.cards.find((card) => card.cardId === first.cardId).status,
    "SUPERSEDED",
  );
  assert.equal(
    history.cards.find((card) => card.cardId === second.cardId).status,
    "REFUNDED",
  );
  fs.writeFileSync(
    path.join(runtime, "engine-verification.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        controlledModel: true,
        realJavaPythonDatabase: true,
        runId,
        conversationId: conversation,
        requests,
        budgetBefore: 3000,
        budgetAfter: 5000,
        paidTotal: second.snapshot.fees.total,
        checks: [
          "shared_contract",
          "tool_result_roundtrip",
          "multi_turn_budget_update",
          "old_card_rejected",
          "idempotent_checkout",
          "reconciliation",
          "refund_history",
        ],
      },
      null,
      2,
    ),
  );
  ok = true;
  console.log(
    "PASS actual Agent/engine loop, budget update, old card rejection, idempotent wallet payment and refund",
  );
} finally {
  if (!ok)
    try {
      await client.request(prefix + "/cancel", { method: "POST", body: {} });
    } catch {}
  try {
    const restored = await modelSettings("lab", "PUT", {
      ...original.body,
      apiKey: "",
      clearApiKey: true,
    });
    assert.equal(restored.status, 200, "恢复验收模型元数据失败");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
