// Real browser/HTTP/Java/Python/MySQL/Redis/MQ; only the model upstream is controlled.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  FaultRuntime,
  finishRiderTask,
  dir,
  sql,
} from "./fault-test-runtime.mjs";
import { until } from "../control/config.mjs";
import { BusinessClient } from "../control/business-client.mjs";

class DeliveryRuntime extends FaultRuntime {
  async modelReply(req, res) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const latest = body.messages.findLastIndex((x) => x.role === "user");
    const text = body.messages[latest].content;
    const fixture = this.fixtures.get(text.match(/\[([a-f0-9-]{36})\]/)?.[1]);
    assert.ok(fixture, "模型请求必须属于本次隔离用户");
    const current = body.messages.slice(latest + 1);
    const afterCard = current.some((x) =>
      x.tool_calls?.some((c) => c.function.name === "present_order_card"),
    );
    const eligible = fixture.afterCard ? afterCard : current.length === 0;
    if (eligible && fixture.failures?.length) {
      const fault = fixture.failures.shift();
      (fixture.injected ??= []).push({ fault, at: Date.now() });
      if (fault === "invalid-json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{broken");
      } else if (fault === "incomplete-stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end('data: {"choices":[{"delta":{"content":"未完成"}}]}\n\n');
      } else {
        res.writeHead(fault, {
          "Content-Type": "application/json",
          "Retry-After": "0",
        });
        res.end('{"error":{"message":"isolated upstream unavailable"}}');
      }
      return;
    }
    if (fixture.hardSpice != null) {
      const end = res.end.bind(res);
      res.end = (value) => {
        const payload = JSON.parse(value);
        const calls = payload.choices[0].message.tool_calls;
        if (calls?.some((c) => c.function.name === "set_constraints"))
          calls.push({
            id: "call_" + randomUUID(),
            type: "function",
            function: {
              name: "set_meal_constraints",
              arguments: JSON.stringify({
                maxSpiceLevel: fixture.hardSpice,
                excludedIngredients: fixture.excludedIngredients ?? [],
                mealPeriod: null,
                latestArrivalAt: null,
              }),
            },
          });
        return end(JSON.stringify(payload));
      };
    }
    const replay = Readable.from([Buffer.from(raw)]);
    replay.headers = req.headers;
    return super.modelReply(replay, res);
  }
}

const r = new DeliveryRuntime();
const report = {
  startedAt: new Date().toISOString(),
  status: "RUNNING",
  model: "controlled native HTTP",
  isolated: true,
  checks: [],
};
const reportPath = path.join(dir, "verification-delivery.json");
const save = () =>
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
function pass(name, evidence = {}) {
  report.checks.push({
    name,
    status: "PASSED",
    at: new Date().toISOString(),
    ...evidence,
  });
  save();
  console.log("PASS " + name);
}
async function state(f) {
  const s = await r.lab("/fixture/" + f.runId);
  assert.equal(s.reconciliation.walletMismatch, 0);
  assert.equal(s.reconciliation.inventoryMismatch, 0);
  return s;
}
async function empty(f) {
  const s = await state(f);
  assert.equal(s.orders.length, 0);
  assert.equal(s.payments.length, 0);
  assert.equal(s.wallet[0].balance, f.initialBalance);
  assert.equal(s.inventory[0].reserved, 0);
  return s;
}
async function merchant(f) {
  const m = await r.fixture("独立商家");
  sql(`UPDATE users SET role='MERCHANT' WHERE id=${m.actors[0].id};
    INSERT INTO merchant_stores(user_id,store_id) VALUES(${m.actors[0].id},${f.storeId});`);
  return m;
}
const endpoint = (f) => `/merchant/stores/${f.storeId}`;
async function storeChange(f, m, patch) {
  const list = await m.client.request("/merchant/stores");
  const current = list.find((s) => s.id === f.storeId);
  assert.ok(current);
  const body = Object.fromEntries(
    [
      "name",
      "category",
      "description",
      "open",
      "deliveryFee",
      "packagingFee",
      "minSpend",
      "discountThreshold",
      "discountAmount",
      "etaMinutes",
      "fulfillmentMode",
    ].map((k) => [k, current[k]]),
  );
  return m.client.request(endpoint(f), {
    method: "PATCH",
    body: { ...body, ...patch },
  });
}
const checkout = (f, card, status = 200) =>
  f.client.request(`/agent/cards/${card.cardId}/checkout`, {
    method: "POST",
    key: randomUUID(),
    body: { cardRevision: card.cardRevision },
    status,
  });
async function viewCard(f, prepared) {
  const page = await r.page(f);
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(f.runId) }).click();
  await page
    .getByTestId("agent-order-card")
    .getByRole("button", { name: /确认并支付/ })
    .waitFor();
  return page;
}

async function merchantLoop() {
  const f = await r.fixture("商家完整履约"),
    m = await merchant(f);
  const other = await merchant(await r.fixture("其他店铺"));
  const denied = await f.client.request("/merchant/stores", { status: 403 });
  assert.equal(denied.code, "FORBIDDEN");
  assert.equal(
    (await other.client.request(endpoint(f) + "/catalog", { status: 403 }))
      .code,
    "STORE_FORBIDDEN",
  );
  assert.equal(
    (
      await other.client.request(endpoint(f), {
        method: "PATCH",
        body: {
          name: "越权修改",
          category: "家常菜",
          description: "禁止跨店修改",
          open: true,
          deliveryFee: 0,
          packagingFee: 0,
          minSpend: 0,
          discountThreshold: 0,
          discountAmount: 0,
          etaMinutes: 20,
          fulfillmentMode: "MERCHANT",
        },
        status: 403,
      })
    ).code,
    "STORE_FORBIDDEN",
  );
  await storeChange(f, m, { fulfillmentMode: "MERCHANT" });
  const order = await f.client.order(f);
  const paid = await Promise.all([f.client.pay(order), f.client.pay(order)]);
  assert.equal(paid[0].id, paid[1].id);
  assert.equal((await state(f)).payments.length, 1);
  const premature = await m.client.request(
    endpoint(f) + `/orders/${order.id}/prepare`,
    {
      method: "POST",
      status: 409,
    },
  );
  assert.equal(premature.code, "FULFILLMENT_CONFLICT");
  const page = await r.page(m);
  await page.getByRole("button", { name: "商家工作台", exact: true }).click();
  const row = page
    .locator(".merchant-order-row")
    .filter({ hasText: order.id.slice(0, 8) });
  await row.getByRole("button", { name: "确认接单", exact: true }).click();
  await until(
    async () =>
      (await f.client.request(`/orders/${order.id}`)).fulfillmentState ===
      "ACCEPTED",
    10000,
  );
  const refused = await f.client.request(`/orders/${order.id}/cancellations`, {
    method: "POST",
    key: randomUUID(),
    status: 409,
  });
  assert.equal(refused.code, "CANNOT_CANCEL");
  await row.getByRole("button", { name: "开始备餐", exact: true }).click();
  await row.getByRole("button", { name: "确认出餐", exact: true }).click();
  const ready = (
    await m.client.request(endpoint(f) + "/orders?status=ACTIVE")
  ).find((o) => o.id === order.id);
  assert.equal(ready.fulfillmentState, "READY_FOR_PICKUP");
  const password = randomUUID();
  const actor = await r.lab("/actor", { password });
  const rider = new BusinessClient(actor, f.runId, m.client.base);
  await rider.request("/me/rider-onboarding", {
    method: "POST",
    body: { currentPassword: password },
    status: 201,
  });
  rider.csrf = null;
  await finishRiderTask(rider.request.bind(rider), ready.deliveryTaskId);
  await until(
    async () =>
      (await f.client.request(`/orders/${order.id}`)).fulfillmentState ===
      "COMPLETED",
    40000,
  );
  const s = await state(f);
  assert.equal(s.wallet[0].balance, f.initialBalance - paid[0].total);
  assert.equal(s.inventory[0].on_hand, f.initialStock - 1);
  const audits = await m.client.request(endpoint(f) + "/audit-logs");
  for (const action of ["ORDER_ACCEPT", "ORDER_PREPARE", "ORDER_DISPATCH"])
    assert.ok(audits.some((x) => x.action === action));
  await page.screenshot({
    path: path.join(dir, "merchant-completed.png"),
    fullPage: true,
  });
  await page.context().close();
  pass("真实商家页面接单→备餐→出餐→骑手取送，越权/越级/接单后退款被拒", {
    orderId: order.id,
  });

  const refundable = await f.client.order(f);
  await f.client.pay(refundable);
  await f.client.cancel(refundable);
  await f.client.cancel(refundable);
  assert.equal(
    (await f.client.request(`/orders/${refundable.id}`)).paymentState,
    "REFUNDED",
  );
  const after = await state(f);
  assert.equal(after.wallet[0].balance, s.wallet[0].balance);
  assert.equal(after.inventory[0].on_hand, s.inventory[0].on_hand);
  assert.equal(
    sql(
      `SELECT COUNT(*) FROM refunds p JOIN payments q ON p.payment_id=q.id WHERE q.order_id='${refundable.id}'`,
    ),
    "1",
  );
  pass("商家接单前重复取消只退款一次，余额与库存恢复", {
    orderId: refundable.id,
  });

  const created = await m.client.request(endpoint(f) + "/products", {
    method: "POST",
    status: 201,
    body: {
      name: "交付验收鸡肉饭",
      description: "商家维护真实菜单",
      category: "招牌菜",
      tags: "不辣",
      image: "rice",
      active: true,
      skuName: "标准份",
      price: 2400,
      onHand: 3,
      spiceLevel: 0,
      ingredientsKnown: true,
      ingredients: ["鸡肉", "大米"],
    },
  });
  await m.client.request(endpoint(f) + `/products/${created.id}/skus`, {
    method: "POST",
    status: 201,
    body: { name: "加量份", price: 2700, onHand: 2 },
  });
  const menu = await f.client.request(`/menu?storeId=${f.storeId}`);
  assert.ok(
    menu.products.some((p) => p.id === created.id && p.skus.length === 2),
  );
  await m.client.request(endpoint(f) + `/products/${created.id}`, {
    method: "PATCH",
    body: {
      name: "交付验收鸡肉饭",
      description: "商家维护真实菜单",
      category: "招牌菜",
      tags: "不辣",
      image: "rice",
      active: false,
      spiceLevel: 0,
      ingredientsKnown: true,
      ingredients: ["鸡肉", "大米"],
    },
  });
  assert.ok(
    !(await f.client.request(`/menu?storeId=${f.storeId}`)).products.some(
      (p) => p.id === created.id,
    ),
  );
  pass("新增菜品/规格及下架通过真实菜单可见，缓存失效生效");
}

async function cardBoundaries() {
  const f = await r.fixture("商家改价"),
    m = await merchant(f);
  const prepared = await r.card(f),
    page = await viewCard(f, prepared);
  await m.client.request(endpoint(f) + `/skus/${f.skuId}`, {
    method: "PATCH",
    body: { name: "标准份", price: 2300 },
  });
  const card = page.getByTestId("agent-order-card");
  const rejected = page.waitForResponse(
    (x) => x.url().endsWith("/checkout") && x.request().method() === "POST",
  );
  await card.getByRole("button", { name: /确认并支付/ }).click();
  const response = await rejected;
  assert.equal(response.status(), 409);
  assert.equal((await response.json()).code, "PRICE_CHANGED");
  await empty(f);
  await card.getByRole("button", { name: "重新核价", exact: true }).click();
  await card.getByRole("button", { name: /确认并支付.*24/ }).waitFor();
  assert.equal(
    (await f.client.request(`/agent/cards/${prepared.card.cardId}`)).snapshot
      .fees.total,
    2400,
  );
  await empty(f); // Refreshing a price must not silently pay it.
  await page.screenshot({
    path: path.join(dir, "merchant-price-reconfirmation.png"),
    fullPage: true,
  });
  await card.getByRole("button", { name: /确认并支付/ }).click();
  await until(async () => (await state(f)).payments.length === 1, 10000);
  const paid = (await state(f)).orders[0];
  await f.client.cancel({ id: paid.id });
  await page.context().close();
  pass("出卡后商家改价：真实页面拒绝旧价，核价后再次点击才付款", {
    orderId: paid.id,
  });

  const expired = await r.fixture("报价过期"),
    c = (await r.card(expired)).card;
  sql(
    `UPDATE quotes SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id='${c.quoteId}'`,
  );
  assert.equal((await checkout(expired, c, 409)).code, "QUOTE_EXPIRED");
  await empty(expired);
  const fresh = await expired.client.request(
    `/agent/cards/${c.cardId}/refresh`,
    { method: "POST", body: { cardRevision: c.cardRevision } },
  );
  await empty(expired);
  assert.notEqual(fresh.quoteId, c.quoteId);
  const order = await checkout(expired, fresh);
  await expired.client.cancel(order);
  pass("报价过期重新核价不自动下单，二次确认可付款并退款");

  const stock = await r.fixture("最后库存"),
    sm = await merchant(stock);
  await sm.client.request(endpoint(stock) + `/skus/${stock.skuId}/inventory`, {
    method: "PATCH",
    body: { onHand: 1 },
  });
  const sc = (await r.card(stock)).card;
  const competitor = await r.fixture("竞争买家");
  const held = await competitor.client.order(stock);
  assert.equal(
    (
      await sm.client.request(
        endpoint(stock) + `/skus/${stock.skuId}/inventory`,
        {
          method: "PATCH",
          body: { onHand: 0 },
          status: 409,
        },
      )
    ).code,
    "INVENTORY_BELOW_RESERVED",
  );
  await competitor.client.pay(held);
  assert.equal((await checkout(stock, sc, 409)).code, "OUT_OF_STOCK");
  const ss = await state(stock);
  assert.equal(ss.orders.length, 1);
  assert.equal(ss.payments.length, 1);
  assert.equal(ss.wallet[0].balance, stock.initialBalance);
  await competitor.client.cancel(held);
  assert.equal((await state(stock)).inventory[0].on_hand, 1);
  pass("跨用户买走最后库存后旧卡拒付，商家不能将总库存降至预占以下");

  const coupon = await r.fixture("跨入口用券"),
    cc = (await r.card(coupon)).card;
  const cart = await coupon.client.request("/cart");
  await coupon.client.request("/cart", {
    method: "PATCH",
    body: {
      version: cart.version,
      skuId: coupon.skuId,
      quantity: 1,
      note: "",
      replaceStore: false,
    },
  });
  const quote = await coupon.client.request("/quotes", {
    method: "POST",
    body: {
      addressId: coupon.actors[0].addressId,
      couponId: cc.snapshot.couponId,
    },
  });
  const manual = await coupon.client.place(quote);
  await coupon.client.pay(manual);
  assert.equal((await checkout(coupon, cc, 409)).code, "COUPON_INVALID");
  assert.equal((await state(coupon)).payments.length, 1);
  await coupon.client.cancel(manual);
  pass("手动订单先使用同一张券后 Agent 卡拒付，无第二笔扣款");

  const diet = await r.fixture("商家修改配料"),
    dm = await merchant(diet);
  diet.hardSpice = 0;
  diet.excludedIngredients = ["辣椒"];
  const dc = (await r.card(diet)).card;
  const catalog = await dm.client.request(endpoint(diet) + "/catalog");
  const p = catalog.products.find((x) => x.id === diet.productId);
  await dm.client.request(endpoint(diet) + `/products/${p.id}`, {
    method: "PATCH",
    body: {
      name: p.name,
      description: p.description,
      category: p.category,
      tags: p.tags.join(","),
      image: p.image,
      active: true,
      spiceLevel: 2,
      ingredientsKnown: true,
      ingredients: ["鸡肉", "大米", "辣椒"],
    },
  });
  assert.equal((await checkout(diet, dc, 409)).code, "DIETARY_CONFLICT");
  await empty(diet);
  pass("商家改配料后付款重新核对食材排除条件，不能沿用旧卡放行");
}

async function modelFailures() {
  const recovered = await r.fixture("模型短暂失败");
  recovered.failures = [429, 503];
  const prepared = await r.card(recovered);
  assert.deepEqual(
    recovered.injected.map((x) => x.fault),
    [429, 503],
  );
  assert.equal(
    sql(`SELECT COUNT(*) FROM agent_drafts WHERE run_id='${prepared.run.id}'`),
    "1",
  );
  await empty(recovered);
  const order = await checkout(recovered, prepared.card);
  await recovered.client.cancel(order);
  pass("真实模型 HTTP 429→503→成功：有限重试后出卡，工具不重复执行");
  for (const [label, faults, code, count] of [
    ["持续503", [503, 503, 503, 503], "MODEL_REQUEST_FAILED", 3],
    ["损坏JSON", ["invalid-json"], "MODEL_INVALID_RESPONSE", 1],
    ["不完整流", ["incomplete-stream"], "MODEL_STREAM_INCOMPLETE", 1],
  ]) {
    const f = await r.fixture(label);
    f.failures = [...faults];
    const task = await r.task(f),
      view = await r.finish(f, task);
    assert.equal(view.run.state, "FAILED");
    assert.equal(view.run.errorCode, code);
    assert.equal(f.injected.length, count);
    assert.equal(view.cards.length, 0);
    await empty(f);
    pass(`模型${label}：明确终态，无虚构订单或无限重试`, {
      code,
      attempts: count,
    });
  }
  const existing = await r.fixture("出卡后说明失败");
  existing.afterCard = true;
  existing.failures = [503, 503, 503, 503];
  const task = await r.task(existing),
    view = await r.finish(existing, task);
  assert.equal(view.run.state, "CARD_READY");
  assert.equal(existing.injected.length, 3);
  assert.ok(JSON.stringify(view.events).includes("补充说明暂时未能完成"));
  const card = view.cards.find((x) => x.status === "QUOTED");
  assert.ok(card);
  const paid = await checkout(existing, card);
  await existing.client.cancel(paid);
  pass("出卡后模型补充回复失败，有效卡片仍可独立付款和退款");
}

save();
try {
  await r.start();
  await merchantLoop();
  await cardBoundaries();
  await modelFailures();
  const final = await r.fixture("故障解除后闭环"),
    card = (await r.card(final)).card;
  const paid = await checkout(final, card);
  await final.client.cancel(paid);
  assert.equal((await state(final)).wallet[0].balance, final.initialBalance);
  pass("全部边界验证后普通选餐、付款、退款与对账正常");
  report.status = "PASSED";
} catch (error) {
  report.status = "FAILED";
  report.error = { name: error.name, message: error.message, code: error.code };
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await r.close().catch((error) => {
    report.cleanupError = error.message;
    process.exitCode = 1;
  });
  report.finishedAt = new Date().toISOString();
  save();
}
