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
const productName = "M2B 真实模型验证饭 " + runId.slice(0, 8);
const fixture = await lab("/fixture", {
  runId,
  scenario: "agent",
  participants: 1,
  password: randomUUID(),
  category: "轻食",
  productName,
  declaredRecipe: true,
  personalizationPreview: true,
});
const client = new BusinessClient(fixture.actors[0], runId, urls.labApi);
async function waitForRun(prefix, run) {
  const deadline = Date.now() + (Number(profile.taskTimeout) + 35) * 1000;
  while (Date.now() < deadline) {
    const view = await client.request(prefix);
    if (
      view.run?.id === run.id &&
      !["QUEUED", "RUNNING"].includes(view.run.state)
    ) {
      assert.ok(
        !["FAILED", "CANCELLED"].includes(view.run.state),
        view.run.errorMessage || view.run.state,
      );
      return view;
    }
    await sleep(1000);
  }
  throw new Error("真实模型任务未在时限内完成");
}
// First session: only propose. The model cannot save a permanent preference by itself.
const preferenceConversation = randomUUID();
const preferencePrefix = "/agent/conversations/" + preferenceConversation;
await client.request("/agent/conversations", {
  method: "POST",
  body: { id: preferenceConversation },
});
const preferenceRun = await client.request(preferencePrefix + "/messages", {
  method: "POST",
  body: {
    requestKey: randomUUID(),
    addressId: fixture.actors[0].addressId,
    text: "我以后长期偏好轻食，适用于所有餐段。请生成待我确认的长期偏好提案，不要选菜、报价或下单。",
  },
});
const preferenceView = await waitForRun(preferencePrefix, preferenceRun);
const proposal = preferenceView.proposals.find(
  (p) =>
    p.status === "PENDING" &&
    p.key === "CATEGORY" &&
    p.value === "轻食" &&
    p.scene === "ALL",
);
assert.ok(proposal, "模型应生成有来源的轻食偏好提案");
assert.equal(
  (await client.request("/me/profile")).features.length,
  0,
  "点击确认前不能保存长期偏好",
);
const confirmKey = randomUUID();
const confirmation = {
  method: "POST",
  key: confirmKey,
  body: { revision: proposal.revision },
};
await client.request(
  "/me/preference-proposals/" + proposal.id + "/confirm",
  confirmation,
);
await client.request(
  "/me/preference-proposals/" + proposal.id + "/confirm",
  confirmation,
);
const savedMemory = (await client.request("/me/memories")).find(
  (m) => m.kind === "PREFERENCE",
);
assert.ok(savedMemory, "确认后必须形成跨会话记忆");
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
      " 选择1份“" +
      productName +
      "”，预算30元。请使用我已确认的长期偏好及相关记忆，查询真实候选与优惠，再展示可支付卡片。",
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
const selectionHistory = await client.request(prefix);
assert.ok(
  selectionHistory.events.some(
    (e) => e.type === "skill.loaded" && e.data.skillId === "meal-selection",
  ),
  "真实模型必须按需加载选餐方法",
);
assert.ok(
  selectionHistory.events.some(
    (e) =>
      e.type === "memory.recalled" &&
      e.data.memories.some((m) => m.id === savedMemory.id),
  ),
  "真实模型应召回已确认记忆",
);
assert.ok(
  selectionHistory.events.some(
    (e) =>
      e.type === "recommendation.generated" &&
      e.data.appliedMemoryIds.includes(savedMemory.id) &&
      e.data.effectiveQuery.memoryHints.length,
  ),
  "召回记忆必须实际用于候选查询/排序",
);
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
const currentProfile = await client.request("/me/profile");
const feature = currentProfile.features.find(
  (f) => f.key === "CATEGORY" && f.value === "轻食" && f.source === "EXPLICIT",
);
assert.ok(feature);
await client.request(
  "/me/profile/features/" + feature.id + "?revision=" + currentProfile.revision,
  { method: "DELETE" },
);
await client.request(
  "/me/preference-proposals/" + proposal.id + "/confirm",
  confirmation,
);
assert.ok(
  !(await client.request("/me/profile")).features.some(
    (f) => f.key === "CATEGORY" && f.value === "轻食",
  ),
  "旧确认重放不能恢复忘记的偏好",
);
assert.ok(
  !(await client.request("/me/memories")).some((m) => m.id === savedMemory.id),
  "被忘记的记忆不再可检索",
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
      preferenceConversationId: preferenceConversation,
      cardId: card.cardId,
      orderId: first.id,
      total: fees.total,
      checks: [
        "human_confirmation_before_long_term_save",
        "cross_session_memory_recall",
        "memory_changes_actual_recommendation",
        "progressive_meal_skill_loading",
        "real_tool_selection",
        "server_quote",
        "no_early_reservation",
        "concurrent_idempotent_checkout",
        "wallet_stock_reconciliation",
        "sse_payment_replay_through_user_proxy",
        "refund_and_history",
        "followup_reads_actual_refund",
        "forget_and_old_confirmation_cannot_resurrect",
      ],
    },
    null,
    2,
  ),
);
console.log(
  "PASS real Agent preference confirmation, cross-session memory, skills, card checkout, reconciliation, refund and forgetting (isolated lab data)",
);
