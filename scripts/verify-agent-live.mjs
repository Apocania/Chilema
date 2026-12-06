// Explicit opt-in; actual model and business effects use newly created lab fixtures.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  urls,
  agentIdentity,
  lab,
  runtime,
  sleep,
} from "../control/config.mjs";
import { BusinessClient } from "../control/business-client.mjs";

const response = await fetch(
  urls.labApi + "/internal/agent-admin/model-settings",
  {
    headers: { "X-Agent-Admin": agentIdentity("lab").adminToken },
    signal: AbortSignal.timeout(10000),
  },
);
assert.ok(response.ok, "验收 API 未就绪，请先启动环境");
const profile = await response.json();
assert.ok(
  profile.enabled && profile.model && profile.hasKey,
  "请先在管理员 Settings 为验收环境配置并启用真实模型",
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
await client.request("/agent/conversations", {
  method: "POST",
  body: { id: conversation },
});
await client.request(prefix + "/messages", {
  method: "POST",
  body: {
    requestKey: randomUUID(),
    addressId: fixture.actors[0].addressId,
    text:
      "只在店铺 ID " +
      fixture.storeId +
      " 选择1份照烧实验饭，预算30元，帮我查询真实菜单和优惠券，再展示可支付卡片。",
  },
});
let card;
const deadline = Date.now() + (Number(profile.taskTimeout) + 35) * 1000;
while (Date.now() < deadline) {
  const view = await client.request(prefix);
  card = view.cards.find((c) => c.status === "QUOTED");
  if (card) break;
  if (["FAILED", "CANCELLED", "WAITING_INPUT"].includes(view.run?.state))
    throw new Error(
      view.run.errorMessage || "模型未生成可支付卡片，请查看本次会话",
    );
  await sleep(1000);
}
assert.ok(card, "未在时限内生成选餐卡片");
assert.equal(card.snapshot.storeId, fixture.storeId);
assert.ok(
  card.snapshot.items.length === 1 &&
    card.snapshot.items.every(
      (item) => item.skuId === fixture.skuId && item.quantity === 1,
    ),
);
const fees = card.snapshot.fees;
assert.equal(
  fees.total,
  fees.subtotal +
    fees.packagingFee +
    fees.deliveryFee -
    fees.storeDiscount -
    fees.couponDiscount,
);
assert.ok(fees.total <= 3000);
const before = await lab("/fixture/" + runId);
assert.equal(before.orders.length, 0, "展示卡片不应创建订单");
assert.equal(before.inventory[0].reserved, 0, "展示卡片不应预占库存");
const beforePayment = await client.request(prefix);
const lastSeq = Math.max(0, ...beforePayment.events.map((event) => event.seq));
const key = randomUUID();
const [first, repeated] = await Promise.all(
  [0, 1].map(() =>
    client.request("/agent/cards/" + card.cardId + "/checkout", {
      method: "POST",
      key,
      body: { cardRevision: card.cardRevision },
    }),
  ),
);
assert.equal(first.id, repeated.id);
assert.equal(first.paymentState, "PAID");
const after = await lab("/fixture/" + runId);
assert.equal(after.payments.length, 1);
assert.equal(
  after.ledger.filter((item) => item.business_type === "PAYMENT").length,
  1,
);
assert.equal(
  Number(after.wallet[0].balance),
  fixture.initialBalance - fees.total,
);
assert.equal(after.reconciliation.walletMismatch, 0);
assert.equal(after.reconciliation.inventoryMismatch, 0);
// Go through the user-facing Vite proxy and real lab filters, not a mock servlet response.
const streamAbort = new AbortController();
const streamTimer = setTimeout(() => streamAbort.abort(), 10000);
try {
  const stream = await fetch(urls.lab + "/api/v1" + prefix + "/stream", {
    headers: {
      Cookie: [...client.cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
      "Last-Event-ID": String(lastSeq),
    },
    signal: streamAbort.signal,
  });
  assert.equal(stream.status, 200);
  assert.ok(stream.headers.get("content-type")?.includes("text/event-stream"));
  const reader = stream.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    paidEvent = null;
  while (!paidEvent) {
    const chunk = await reader.read();
    assert.ok(!chunk.done, "SSE 在付款结果送达前结束");
    buffer += decoder
      .decode(chunk.value, { stream: true })
      .replaceAll("\r\n", "\n");
    let end;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("\n");
      if (
        !data ||
        !frame.split("\n").some((line) => line.trim() === "event:agent")
      )
        continue;
      const event = JSON.parse(data);
      assert.ok(event.seq > lastSeq, "SSE 应从 Last-Event-ID 之后补读");
      if (
        event.type === "card.upsert" &&
        event.data.card.cardId === card.cardId &&
        event.data.card.status === "PAID"
      )
        paidEvent = event;
    }
  }
  assert.equal(paidEvent.data.card.orderId, first.id);
  await reader.cancel();
} finally {
  clearTimeout(streamTimer);
  streamAbort.abort();
}
await client.cancel(first);
const restored = await lab("/fixture/" + runId);
assert.equal(Number(restored.wallet[0].balance), fixture.initialBalance);
const history = await client.request(prefix);
assert.equal(
  history.cards.find((c) => c.cardId === card.cardId).status,
  "REFUNDED",
);
// A later turn must recover the paid selection and query its actual refund, rather than guess.
const followup = await client.request(prefix + "/messages", {
  method: "POST",
  body: {
    requestKey: randomUUID(),
    addressId: fixture.actors[0].addressId,
    text: "上一单退款了吗？只查询该订单的真实支付状态，不要重新选餐或生成卡片。",
  },
});
let followupHistory;
const followupDeadline = Date.now() + (Number(profile.taskTimeout) + 35) * 1000;
while (Date.now() < followupDeadline) {
  const view = await client.request(prefix);
  if (
    view.run?.id === followup.id &&
    !["QUEUED", "RUNNING"].includes(view.run.state)
  ) {
    followupHistory = view;
    break;
  }
  await sleep(1000);
}
assert.ok(followupHistory, "订单追问未在时限内完成");
assert.equal(followupHistory.run.state, "WAITING_INPUT");
const followupEvents = followupHistory.events.filter(
  (event) => event.runId === followup.id,
);
assert.ok(
  followupEvents.some(
    (event) =>
      event.type === "tool.completed" && event.data.name === "read_order",
  ),
  "订单追问必须读取真实订单",
);
assert.ok(
  followupEvents.some(
    (event) =>
      event.type === "message" &&
      event.data.role === "assistant" &&
      event.data.text.trim(),
  ),
  "订单追问应返回持久回复",
);
assert.equal(
  followupHistory.cards.length,
  history.cards.length,
  "只查询订单状态不应创建新卡片",
);
fs.writeFileSync(
  path.join(runtime, "agent-live-verification.json"),
  JSON.stringify(
    {
      at: new Date().toISOString(),
      environment: "lab",
      runId,
      realModel: true,
      modelRevision: profile.revision,
      conversationId: conversation,
      cardId: card.cardId,
      orderId: first.id,
      total: fees.total,
      checks: [
        "real_tool_selection",
        "server_quote",
        "no_early_reservation",
        "concurrent_idempotent_checkout",
        "wallet_stock_reconciliation",
        "sse_payment_replay_through_user_proxy",
        "refund_and_history",
        "followup_reads_actual_refund",
      ],
    },
    null,
    2,
  ),
);
console.log(
  "PASS real Agent selection, card checkout, reconciliation and refund (isolated lab data)",
);
