// Real Java/Python/DB, restart, profile controls and wallet; controlled native tools, no provider key.
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { urls, root, lab, runtime, until, sleep } from "../control/config.mjs";
import { modelSettings } from "../control/model-settings.mjs";
import { BusinessClient } from "../control/business-client.mjs";

async function healthy() {
  try {
    return (
      (await fetch(urls.labApi + "/actuator/health")).ok &&
      (await fetch("http://127.0.0.1:18101/health")).ok
    );
  } catch {
    return false;
  }
}
await until(healthy, 120000);
const original = await modelSettings("lab", "GET");
assert.equal(original.status, 200);
assert.equal(
  original.body.hasKey,
  false,
  "受控验收要求验收环境没有正在使用的真实 Key",
);
const runId = randomUUID();
const productName = "M2B 选餐验证 " + runId.slice(0, 8);
const fixture = await lab("/fixture", {
  runId,
  scenario: "agent",
  participants: 2,
  password: randomUUID(),
  category: "轻食",
  productName,
  declaredRecipe: true,
  personalizationPreview: true,
});
const client = new BusinessClient(fixture.actors[0], runId, urls.labApi);
const other = new BusinessClient(fixture.actors[1], runId, urls.labApi);
const conversations = [];
let requests = 0,
  success = false;
const modelErrors = [];
const server = http.createServer(async (req, res) => {
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests++;
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, undefined);
    const names = new Set(body.tools.map((t) => t.function.name));
    for (const name of [
      "load_skill",
      "read_relevant_memory",
      "recommend_menu",
      "propose_preference",
    ])
      assert.ok(names.has(name));
    assert.ok(!names.has("pay_wallet"));
    const messages = body.messages;
    const lastUser = messages.findLastIndex((m) => m.role === "user");
    const text = messages[lastUser].content;
    const current = messages.slice(lastUser + 1);
    const callNames = new Map(
      current.flatMap((m) =>
        (m.tool_calls ?? []).map((c) => [c.id, c.function.name]),
      ),
    );
    const results = current
      .filter((m) => m.role === "tool")
      .map((m) => ({
        name: callNames.get(m.tool_call_id),
        result: JSON.parse(m.content),
      }));
    for (const entry of results)
      assert.ok(!entry.result.code, "引擎工具被拒绝：" + entry.result.code);
    const get = (name) => results.findLast((x) => x.name === name)?.result;
    let calls = [];
    if (!results.length) {
      assert.ok(
        !messages
          .filter((m) => m.role === "system")
          .some((m) => m.content.includes("# 选餐比较方法")),
      );
      calls = [
        [
          "load_skill",
          { skillId: "meal-selection", purpose: "比较本次有效候选" },
        ],
        [
          "load_skill",
          { skillId: "coupon-selection", purpose: "比较店铺优惠" },
        ],
        ["set_constraints", { budget: text.includes("50") ? 5000 : 3000 }],
        [
          "set_meal_constraints",
          {
            maxSpiceLevel: 0,
            excludedIngredients: [],
            mealPeriod: null,
            latestArrivalAt: null,
          },
        ],
      ];
      const context = messages.find((m) => m.role === "system")?.content ?? "";
      if (!context.includes('"memoryAvailable": false'))
        calls.push([
          "read_relevant_memory",
          { scene: "ALL", query: "", kind: "PREFERENCE" },
        ]);
    } else if (!get("get_store_menu")) {
      calls = [
        ["get_store_menu", { storeId: fixture.storeId }],
        ["list_coupons", { storeId: fixture.storeId }],
      ];
    } else if (!get("recommend_menu")) {
      const memories = get("read_relevant_memory")?.memories ?? [];
      calls = [
        [
          "recommend_menu",
          {
            query: productName,
            limit: 3,
            memoryIds: memories.map((m) => m.id),
          },
        ],
      ];
    } else if (!get("claim_coupon")) {
      calls = [["claim_coupon", { couponId: fixture.couponTemplateId }]];
    } else if (!get("quote_selection")) {
      const recommendation = get("recommend_menu").candidates[0];
      assert.equal(recommendation.skuId, fixture.skuId);
      const coupon = get("claim_coupon").coupons.find(
        (c) => c.storeId === fixture.storeId,
      )?.userCouponId;
      calls = [
        [
          "quote_selection",
          {
            items: [
              {
                skuId: recommendation.skuId,
                quantity: text.includes("两份") ? 2 : 1,
                note: "",
              },
            ],
            addressId: fixture.actors[0].addressId,
            couponId: coupon ?? null,
          },
        ],
      ];
    } else if (!get("present_order_card")) {
      calls = [
        [
          "present_order_card",
          {
            quoteId: get("quote_selection").quoteId,
            reason: "结合本次条件与有效来源重新核价",
          },
        ],
      ];
      if (text.includes("记住"))
        calls.push([
          "propose_preference",
          { key: "CATEGORY", value: "轻食", scene: "ALL" },
        ]);
    }
    const message = calls.length
      ? {
          role: "assistant",
          content: null,
          tool_calls: calls.map(([name, args], i) => ({
            id: "call-" + results.length + "-" + i,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          })),
        }
      : {
          role: "assistant",
          content: "选餐卡片已准备好；长期偏好需要你点击确认保存。",
        };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            index: 0,
            finish_reason: calls.length ? "tool_calls" : "stop",
            message,
          },
        ],
        usage: { total_tokens: 1 },
      }),
    );
  } catch (error) {
    modelErrors.push(error.message);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: { message: "controlled M2B contract failed" } }),
    );
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
async function task(text) {
  const conversation = randomUUID();
  conversations.push(conversation);
  const prefix = "/agent/conversations/" + conversation;
  await client.request("/agent/conversations", {
    method: "POST",
    body: { id: conversation },
  });
  const run = await client.request(prefix + "/messages", {
    method: "POST",
    body: {
      requestKey: randomUUID(),
      text,
      addressId: fixture.actors[0].addressId,
    },
  });
  const view = await until(async () => {
    const current = await client.request(prefix);
    if (
      current.run?.id !== run.id ||
      ["QUEUED", "RUNNING"].includes(current.run.state)
    )
      return false;
    return current;
  }, 100000);
  assert.ok(
    ["SUCCEEDED", "CARD_READY"].includes(view.run.state),
    view.run.errorMessage || JSON.stringify(modelErrors),
  );
  return { view, card: view.cards.find((c) => c.runId === run.id), prefix };
}
try {
  const configured = await modelSettings("lab", "PUT", {
    ...original.body,
    enabled: true,
    protocol: "chat_completions",
    baseUrl,
    model: "controlled-m2b",
    apiKey: "",
    clearApiKey: true,
    maxTurns: 8,
    maxTools: 16,
    taskTimeout: 90,
  });
  assert.equal(configured.status, 200);
  const first = await task("预算30元，一份不辣午餐，用券，并记住我喜欢轻食");
  assert.ok(first.card);
  const proposal = first.view.proposals.find((p) => p.status === "PENDING");
  assert.ok(proposal);
  assert.equal((await client.request("/me/profile")).features.length, 0);
  assert.equal((await client.request("/me/memories")).length, 0);
  await other.request("/me/preference-proposals/" + proposal.id + "/confirm", {
    method: "POST",
    key: randomUUID(),
    body: { revision: proposal.revision },
    status: 404,
  });
  const confirmKey = randomUUID();
  const confirmation = {
    method: "POST",
    key: confirmKey,
    body: { revision: proposal.revision },
  };
  await Promise.all(
    [0, 1].map(() =>
      client.request(
        "/me/preference-proposals/" + proposal.id + "/confirm",
        confirmation,
      ),
    ),
  );
  const profile = await client.request("/me/profile");
  assert.equal(profile.revision, 1);
  const feature = profile.features.find(
    (f) => f.key === "CATEGORY" && f.value === "轻食",
  );
  assert.ok(feature);
  const memory = (await client.request("/me/memories")).find(
    (m) => m.kind === "PREFERENCE",
  );
  assert.ok(memory);
  await other.request("/me/memories/" + memory.id + "?revision=0", {
    method: "DELETE",
    status: 404,
  });
  await client.request("/agent/cards/" + first.card.cardId + "/checkout", {
    method: "POST",
    key: randomUUID(),
    body: { cardRevision: first.card.cardRevision },
    status: 409,
  });
  const second = await task("预算50元，按偏好推荐两份不辣午餐，并用券");
  assert.equal(second.card.snapshot.items[0].quantity, 2);
  const used = second.view.events.find(
    (e) => e.type === "recommendation.generated",
  );
  assert.ok(used.data.appliedMemoryIds.includes(memory.id));
  assert.ok(used.data.effectiveQuery.memoryHints.length);

  const execute = promisify(execFile);
  await execute(process.execPath, ["control/cli.mjs", "stop"], {
    cwd: root,
    windowsHide: true,
  });
  await until(async () => !(await healthy()), 30000);
  await until(async () => {
    try {
      await fetch(urls.admin + "/", { signal: AbortSignal.timeout(1000) });
      return false;
    } catch {
      return true;
    }
  }, 30000);
  await execute(
    process.execPath,
    ["control/cli.mjs", "start", "--background", "--no-open"],
    { cwd: root, windowsHide: true },
  );
  await until(healthy, 120000);
  assert.ok(
    (await client.request("/me/memories")).some((m) => m.id === memory.id),
  );
  assert.equal((await client.request("/me/profile")).revision, 1);
  assert.equal((await modelSettings("lab", "GET")).body.hasKey, false);

  const third = await task("预算30元，按偏好推荐一份不辣午餐，并用券");
  assert.ok(
    third.view.events.some(
      (e) =>
        e.type === "recommendation.generated" &&
        e.data.appliedMemoryIds.includes(memory.id),
    ),
  );
  const key = randomUUID();
  const payments = await Promise.all(
    [0, 1].map(() =>
      client.request("/agent/cards/" + third.card.cardId + "/checkout", {
        method: "POST",
        key,
        body: { cardRevision: third.card.cardRevision },
      }),
    ),
  );
  assert.equal(payments[0].id, payments[1].id);
  const paid = payments[0];
  await until(
    async () =>
      (await client.request("/me/memories")).some(
        (m) => m.kind === "SELECTION_EPISODE" && m.sourceId === paid.id,
      ),
    15000,
  );
  const beforeRefund = await lab("/fixture/" + runId);
  assert.equal(beforeRefund.payments.length, 1);
  assert.equal(beforeRefund.reconciliation.walletMismatch, 0);
  assert.equal(beforeRefund.reconciliation.inventoryMismatch, 0);
  await client.cancel(paid);
  await until(
    async () =>
      !(await client.request("/me/memories")).some(
        (m) => m.sourceId === paid.id,
      ),
    10000,
  );
  const afterRefund = await lab("/fixture/" + runId);
  assert.equal(Number(afterRefund.wallet[0].balance), fixture.initialBalance);
  await client.request("/me/profile/features/" + feature.id + "?revision=1", {
    method: "DELETE",
  });
  await client.request(
    "/me/preference-proposals/" + proposal.id + "/confirm",
    confirmation,
  );
  assert.equal((await client.request("/me/profile")).revision, 2);
  assert.equal((await client.request("/me/memories")).length, 0);
  const forgotten = await task("预算30元，按当前要求推荐一份不辣午餐，并用券");
  assert.ok(
    forgotten.view.events
      .filter((e) => e.type === "recommendation.generated")
      .every((e) => e.data.appliedMemoryIds.length === 0),
  );
  assert.equal((await other.request("/me/profile")).features.length, 0);
  assert.equal((await other.request("/me/memories")).length, 0);
  assert.equal(modelErrors.length, 0);
  fs.writeFileSync(
    path.join(runtime, "m2b-engine-verification.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        controlledModel: true,
        realJavaPythonDatabase: true,
        processRestart: true,
        runId,
        conversations,
        requests,
        checks: [
          "progressive_skills",
          "human_preference_confirmation",
          "idempotent_confirmation",
          "cross_session_recall",
          "memory_changes_tool_parameters",
          "process_restart_persistence",
          "user_isolation",
          "old_card_rejected",
          "idempotent_wallet_payment",
          "reconciliation",
          "refund_revokes_episode",
          "forget_and_old_confirmation_replay",
        ],
      },
      null,
      2,
    ),
  );
  success = true;
  console.log(
    "PASS M2B actual graph/engine loop, human confirmation, memory, process restart, wallet and forgetting",
  );
} finally {
  if (!success)
    for (const conversation of conversations) {
      try {
        await client.request(
          "/agent/conversations/" + conversation + "/cancel",
          { method: "POST", body: {} },
        );
      } catch {}
    }
  try {
    await until(healthy, 120000);
    const current = await modelSettings("lab", "GET");
    if (
      current.body.baseUrl === baseUrl &&
      current.body.model === "controlled-m2b"
    ) {
      const restored = await modelSettings("lab", "PUT", {
        ...original.body,
        apiKey: "",
        clearApiKey: true,
      });
      assert.equal(restored.status, 200, "恢复验收模型元数据失败");
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
