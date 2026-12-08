// Public registration, real browser/services/database. Faults only discard actual HTTP responses.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import {
  FaultRuntime,
  finishRiderTask,
  sql,
  apiBase,
  webBase,
} from "./fault-test-runtime.mjs";
import { root, until } from "../control/config.mjs";
import { BusinessClient } from "../control/business-client.mjs";

const r = new FaultRuntime();
const out = path.join(root, ".runtime/auth-checks");
fs.mkdirSync(out, { recursive: true });
const report = {
  startedAt: new Date().toISOString(),
  status: "RUNNING",
  checks: [],
};
const save = () =>
  fs.writeFileSync(
    path.join(out, "verification.json"),
    JSON.stringify(report, null, 2),
  );
const pass = (name, evidence = {}) => {
  report.checks.push({ name, status: "PASSED", ...evidence });
  save();
  console.log("PASS " + name);
};
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const password = randomUUID(); // Synthetic, never written to evidence.
let drop = null,
  blockOperations = false;
let lastPage;
async function page(mobile = false) {
  const context = await r.browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 1000 },
  });
  const p = await context.newPage();
  lastPage = p;
  p.setDefaultTimeout(15000);
  await p.goto(webBase);
  await p
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .waitFor();
  return p;
}
async function api(
  p,
  pathname,
  { method = "GET", body, raw, status = 200, key } = {},
) {
  const headers = { "X-Lab-Run": suffix };
  if (method !== "GET") {
    const csrf = await (
      await p.request.get(webBase + "/api/v1/auth/csrf")
    ).json();
    headers[csrf.headerName] = csrf.token;
  }
  if (key) headers["Idempotency-Key"] = key;
  if (body !== undefined || raw !== undefined)
    headers["Content-Type"] = "application/json";
  const response = await p.request.fetch(webBase + "/api/v1" + pathname, {
    method,
    headers,
    ...(raw !== undefined
      ? { data: raw }
      : body !== undefined
        ? { data: body }
        : {}),
  });
  const value = await response.json();
  assert.equal(
    response.status(),
    status,
    pathname + ": " + (value.code ?? "unexpected status"),
  );
  return value;
}
async function login(p, account) {
  await p.getByRole("button", { name: "登录 / 开始点餐", exact: true }).click();
  await p.getByLabel("账号", { exact: true }).fill(account.username);
  await p.getByLabel("密码", { exact: true }).fill(password);
  await p.getByRole("button", { name: "开始点餐", exact: true }).click();
  await p.getByRole("button", { name: "退出登录", exact: true }).waitFor();
  assert.equal((await api(p, "/auth/session")).id, account.id);
}
async function logout(p) {
  if (await p.getByRole("dialog").count())
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
  await p.getByRole("button", { name: "退出登录", exact: true }).click();
  await p
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .waitFor();
  await until(
    async () => (await p.getByText("已退出登录", { exact: true }).count()) > 0,
    10000,
  );
}
async function storeFields(p, name) {
  await p.getByLabel("店铺名称", { exact: true }).fill(name);
  await p.getByLabel("店铺类目", { exact: true }).selectOption("轻食");
  await p
    .getByLabel("店铺简介", { exact: true })
    .fill("公开注册创建的独立店铺");
}
async function register(p, label, merchant = false, lost = false) {
  lastPage = p;
  const username = `auth_${label}_${suffix}`;
  await p.getByRole("button", { name: "登录 / 开始点餐", exact: true }).click();
  await p
    .getByRole("button", {
      name: merchant ? "商家注册" : "用户注册",
      exact: true,
    })
    .click();
  await p.getByLabel("账号", { exact: true }).fill(username);
  await p.getByLabel("昵称", { exact: true }).fill("注册验收" + label);
  if (merchant) await storeFields(p, "新店" + label + suffix);
  if (lost)
    drop = { path: "/api/v1/auth/registrations", method: "POST", used: false };
  if (merchant || lost)
    await p.screenshot({
      path: path.join(
        out,
        merchant ? "merchant-signup.png" : "mobile-signup.png",
      ),
    });
  await p.getByLabel("密码", { exact: true }).fill(password);
  await p.getByLabel("确认密码", { exact: true }).fill(password);
  await p
    .getByRole("button", {
      name: merchant ? "注册并创建店铺" : "注册并开始点餐",
      exact: true,
    })
    .click();
  if (lost) {
    await p.getByRole("alert").filter({ hasText: "提交结果待确认" }).waitFor();
    assert.ok(drop.used);
    drop = null;
    await p.getByRole("button", { name: "登录", exact: true }).click();
    await p.getByLabel("密码", { exact: true }).fill(password);
    await p.getByRole("button", { name: "开始点餐", exact: true }).click();
  }
  await p.getByRole("button", { name: "退出登录", exact: true }).waitFor();
  const account = await api(p, "/auth/session");
  assert.equal(account.username, username);
  assert.equal(account.role, merchant ? "MERCHANT" : "CONSUMER");
  assert.equal((await api(p, "/wallet")).balance, 50000);
  assert.equal(
    sql(
      `SELECT COUNT(*) FROM wallet_ledger WHERE user_id=${account.id} AND business_type='OPENING'`,
    ),
    "1",
  );
  assert.equal((await api(p, "/orders")).length, 0);
  assert.equal((await api(p, "/me/profile")).features.length, 0);
  return account;
}
function installFaults() {
  const ordinary = r.proxy.listeners("request")[0];
  r.proxy.removeAllListeners("request");
  r.proxy.on("request", (req, res) => {
    const pathname = new URL(req.url, webBase).pathname;
    if (blockOperations && pathname.startsWith("/api/v1/operations/")) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          code: "TEST_LINK_UNAVAILABLE",
          message: "查询连接暂不可用",
        }),
      );
      return;
    }
    if (
      !drop ||
      drop.used ||
      drop.path !== pathname ||
      drop.method !== req.method
    )
      return ordinary(req, res);
    drop.used = true;
    const upstream = http.request(
      apiBase + req.url,
      {
        method: req.method,
        headers: { ...req.headers, host: new URL(apiBase).host },
      },
      (response) => {
        // Commit really happened. Consume upstream without forwarding Set-Cookie or body.
        response.resume();
        response.on("end", () => res.destroy());
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
}
async function orderUi(p, product) {
  lastPage = p;
  await p.getByRole("button", { name: "发现好饭", exact: true }).click();
  await p
    .getByRole("textbox", { name: "搜索餐品或口味", exact: true })
    .fill(product);
  await p.getByRole("button", { name: "搜索", exact: true }).click();
  await p.getByRole("button", { name: "选择" + product, exact: true }).click();
  await p.getByRole("button", { name: "加入购物车", exact: false }).click();
  await p.getByRole("button", { name: /去结算/ }).click();
  const response = p.waitForResponse(
    (x) =>
      x.url().endsWith("/api/v1/orders") && x.request().method() === "POST",
  );
  await p
    .getByRole("dialog", { name: "确认这一餐", exact: true })
    .getByRole("button", { name: "提交订单", exact: false })
    .click();
  const created = await response;
  assert.equal(created.status(), 200);
  const order = await created.json();
  await p.getByRole("button", { name: /钱包支付/ }).waitFor();
  return order;
}
async function createMenu(p, store) {
  lastPage = p;
  await p.getByRole("button", { name: "恢复营业", exact: true }).click();
  await p
    .getByRole("alert")
    .filter({ hasText: "请先添加至少一款上架且有库存的餐品，再开启营业" })
    .waitFor();
  assert.equal((await api(p, "/merchant/stores"))[0].open, false);
  await p.getByRole("tab", { name: /菜单与库存/ }).click();
  await p.getByRole("button", { name: "新增菜品", exact: true }).click();
  const product = "注册闭环鸡肉饭" + suffix;
  await p.locator("#np-name").fill(product);
  await p.locator("#np-desc").fill("注册商家维护并交付的鸡肉饭");
  await p.locator("#np-ingredients").fill("鸡肉,大米");
  await p.getByRole("button", { name: "创建并上架", exact: true }).click();
  await p
    .getByRole("status")
    .getByText(`已上架新菜品「${product}」`, { exact: false })
    .waitFor();
  await p.getByRole("button", { name: "恢复营业", exact: true }).click();
  await p.getByRole("button", { name: "暂停营业", exact: true }).waitFor();
  await p.screenshot({ path: path.join(out, "merchant-new-menu.png") });
  assert.ok(
    (await api(p, `/stores/${store.id}/menu`)).products.some(
      (x) => x.name === product,
    ),
  );
  return product;
}

try {
  save();
  await r.start();
  installFaults();
  const a = await page(),
    b = await page(),
    m1 = await page(),
    m2 = await page();
  const ua = await register(a, "a"),
    ub = await register(b, "b");
  const um1 = await register(m1, "m1", true),
    um2 = await register(m2, "m2", true);
  const store1 = (await api(m1, "/merchant/stores"))[0],
    store2 = (await api(m2, "/merchant/stores"))[0];
  assert.notEqual(store1.id, store2.id);
  for (const store of [store1, store2]) {
    assert.equal(store.open, false);
    assert.equal(store.fulfillmentMode, "MERCHANT");
    assert.equal(store.deliveryMode, "RIDER");
    assert.equal(store.deliveryFee, 300);
    assert.equal(store.packagingFee, 200);
  }
  await api(a, "/merchant/stores", { status: 403 });
  await api(m2, `/merchant/stores/${store1.id}/catalog`, { status: 403 });
  await api(a, "/auth/registrations", {
    method: "POST",
    status: 400,
    body: {
      username: "bad_" + suffix,
      displayName: "越权",
      password,
      role: "ADMIN",
      storeId: store1.id,
    },
  });
  pass(
    "2 个消费者与 2 个商家从公开页面注册，独立资源、一次开户及店铺权限隔离",
    {
      userIds: [ua.id, ub.id, um1.id, um2.id],
      storeIds: [store1.id, store2.id],
    },
  );

  const product = await createMenu(m1, store1);
  pass("新店不能空菜单营业，商家页面上架后主动营业且消费者可见");
  const uncertain = await orderUi(a, product);
  drop = {
    path: `/api/v1/orders/${uncertain.id}/payments`,
    method: "POST",
    used: false,
  };
  blockOperations = true;
  await a.getByRole("button", { name: /钱包支付/ }).click();
  await a.getByRole("button", { name: "查询并重试", exact: true }).waitFor();
  assert.ok(drop.used);
  drop = null;
  assert.ok(
    await a.evaluate(
      (id) => sessionStorage.getItem(`chilema.pending-operation:${id}`),
      ua.id,
    ),
  );
  await logout(a);
  await login(a, ub);
  assert.equal(
    await a.getByRole("button", { name: "查询并重试", exact: true }).count(),
    0,
  );
  assert.equal((await api(a, "/orders")).length, 0);
  assert.ok(
    await a.evaluate(
      (id) => sessionStorage.getItem(`chilema.pending-operation:${id}`),
      ua.id,
    ),
  );
  await logout(a);
  blockOperations = false;
  await login(a, ua);
  await a.getByRole("button", { name: "查询并重试", exact: true }).click();
  await a
    .getByRole("button", { name: "取消订单并退款", exact: true })
    .waitFor();
  await a.getByRole("button", { name: "取消订单并退款", exact: true }).click();
  await until(async () => (await api(a, "/wallet")).balance === 50000, 10000);
  assert.equal(
    sql(`SELECT COUNT(*) FROM payments WHERE order_id='${uncertain.id}'`),
    "1",
  );
  assert.equal(
    sql(
      `SELECT COUNT(*) FROM refunds p JOIN payments q ON p.payment_id=q.id WHERE q.order_id='${uncertain.id}'`,
    ),
    "1",
  );
  await a.getByRole("button", { name: "关闭", exact: true }).click();
  pass(
    "付款真实提交后丢响应，切到 B 不泄露/重放，A 返回用原请求核实且仅退款一次",
    { orderId: uncertain.id },
  );

  const order = await orderUi(a, product);
  await a.getByRole("button", { name: /钱包支付/ }).click();
  await a.locator(".paid-note").waitFor();
  await m1.getByRole("tab", { name: /订单/ }).first().click();
  const row = m1
    .locator(".merchant-order-row")
    .filter({ hasText: order.id.slice(0, 8) });
  await row.getByRole("button", { name: "确认接单", exact: true }).click();
  await row.getByRole("button", { name: "开始备餐", exact: true }).click();
  await row.getByRole("button", { name: "确认出餐", exact: true }).click();
  const ready = (
    await api(m1, `/merchant/stores/${store1.id}/orders?status=ACTIVE`)
  ).find((o) => o.id === order.id);
  assert.equal(ready.fulfillmentState, "READY_FOR_PICKUP");
  await api(b, "/me/rider-onboarding", {
    method: "POST",
    body: { currentPassword: password },
    status: 201,
  });
  await finishRiderTask(
    (path, options) => api(b, path, options),
    ready.deliveryTaskId,
  );
  await until(
    async () =>
      (await api(a, `/orders/${order.id}`)).fulfillmentState === "COMPLETED",
    40000,
  );
  await m1.screenshot({
    path: path.join(out, "registered-merchant-completed.png"),
    fullPage: true,
  });
  assert.equal((await api(a, "/wallet")).balance, 50000 - order.total);
  pass("新注册消费者下单付款，新注册商家页面接单→备餐→出餐→骑手取送", {
    orderId: order.id,
  });

  await a.getByRole("button", { name: "关闭", exact: true }).click();
  await a.getByRole("button", { name: "我的偏好", exact: true }).click();
  await a.getByRole("combobox", { name: /偏好内容/ }).selectOption("轻食");
  await a.getByRole("button", { name: "保存长期偏好", exact: true }).click();
  await a.getByText("长期偏好已保存", { exact: false }).waitFor();
  const profileBefore = await api(a, "/me/profile"),
    walletBefore = await api(a, "/wallet");
  const memoriesBefore = await api(a, "/me/memories");
  assert.ok(memoriesBefore.length > 0);
  const conversation = randomUUID();
  const address = (await api(a, "/addresses"))[0];
  const selected = (await api(a, `/stores/${store1.id}/menu`)).products.find(
    (x) => x.name === product,
  );
  const cookie = (await a.context().cookies()).find(
    (x) => x.name === "CHILEMA_LAB_SESSION",
  );
  const actor = {
    id: ua.id,
    addressId: address.id,
    sessionCookie: `${cookie.name}=${cookie.value}`,
  };
  const publicFixture = {
    runId: randomUUID(),
    actors: [actor],
    storeId: store1.id,
    skuId: selected.skus[0].id,
  };
  publicFixture.client = new BusinessClient(
    actor,
    publicFixture.runId,
    apiBase,
  );
  r.fixtures.set(publicFixture.runId, publicFixture);
  const prepared = await r.card(
    publicFixture,
    "预算30元，准备一份不辣鸡肉饭",
    conversation,
  );
  assert.ok(prepared.view.events.length > 0);
  const device = await page();
  await login(device, ua);
  await a.getByRole("button", { name: "我要开店", exact: true }).click();
  await storeFields(a, "原账号开店" + suffix);
  await a.getByLabel("当前密码", { exact: true }).fill(password);
  drop = {
    path: "/api/v1/me/merchant-onboarding",
    method: "POST",
    used: false,
  };
  await a.getByRole("button", { name: "确认开通店铺", exact: true }).click();
  await a
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .waitFor();
  assert.ok(drop.used);
  drop = null;
  await login(a, ua);
  const promoted = await api(a, "/auth/session");
  assert.equal(promoted.role, "MERCHANT");
  await api(device, "/auth/session", { status: 401 });
  assert.equal((await api(a, "/wallet")).balance, walletBefore.balance);
  assert.deepEqual(
    (await api(a, "/me/profile")).features,
    profileBefore.features,
  );
  assert.deepEqual(
    (await api(a, "/me/memories")).map((x) => x.id).sort(),
    memoriesBefore.map((x) => x.id).sort(),
  );
  assert.ok((await api(a, "/orders")).some((x) => x.id === order.id));
  assert.ok(
    (await api(a, "/agent/conversations/" + conversation)).cards.some(
      (x) => x.cardId === prepared.card.cardId,
    ),
  );
  const bindings = await api(a, "/merchant/stores");
  assert.equal(bindings.length, 1);
  await api(a, "/me/merchant-onboarding", {
    method: "POST",
    body: {
      currentPassword: password,
      storeName: "不会重复建店",
      category: "轻食",
      description: "重复请求验证",
    },
  });
  assert.equal((await api(a, "/merchant/stores")).length, 1);
  assert.equal(
    sql(
      `SELECT COUNT(*) FROM wallet_ledger WHERE user_id=${ua.id} AND business_type='OPENING'`,
    ),
    "1",
  );
  pass(
    "普通用户开店丢响应后重新登录恢复，原 userId/钱包/订单/偏好/会话保留，旧设备凭据失效且不重复建店",
  );

  const mobile = await page(true);
  const mobileUser = await register(mobile, "mobile", false, true);
  assert.ok(
    await mobile.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await mobile.screenshot({ path: path.join(out, "mobile-signed-in.png") });
  await logout(mobile);
  await mobile
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .click();
  await mobile.getByLabel("账号", { exact: true }).fill(mobileUser.username);
  await mobile.getByLabel("密码", { exact: true }).fill(password);
  drop = { path: "/api/v1/auth/sessions", method: "POST", used: false };
  await mobile.getByRole("button", { name: "开始点餐", exact: true }).click();
  await mobile
    .getByRole("alert")
    .filter({ hasText: "登录结果待确认" })
    .waitFor();
  assert.ok(drop.used);
  drop = null;
  await mobile.getByLabel("密码", { exact: true }).fill(password);
  await mobile.getByRole("button", { name: "开始点餐", exact: true }).click();
  await mobile.getByRole("button", { name: "退出登录", exact: true }).waitFor();
  const otherTab = await mobile.context().newPage();
  await otherTab.goto(webBase);
  await otherTab
    .getByRole("button", { name: "退出登录", exact: true })
    .waitFor();
  drop = {
    path: "/api/v1/auth/sessions/current",
    method: "DELETE",
    used: false,
  };
  await logout(mobile);
  assert.ok(drop.used);
  drop = null;
  await otherTab
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .waitFor();
  await api(mobile, "/auth/session", { status: 401 });
  await api(mobile, "/auth/sessions/current", { method: "DELETE" });
  await api(mobile, "/auth/sessions/current", { method: "DELETE" });
  assert.equal((await api(b, "/auth/session")).id, ub.id);
  pass(
    "移动端注册丢响应后登录恢复、仅开户一次；退出丢响应可核实，多标签同步且其他设备不受影响",
    { userId: mobileUser.id },
  );

  const race1 = await page(),
    race2 = await page();
  const raceName = "race_" + suffix;
  const noCsrf = await race1.request.post(
    webBase + "/api/v1/auth/registrations",
    { data: { username: "csrf_" + suffix, displayName: "拦截", password } },
  );
  assert.equal(noCsrf.status(), 403);
  assert.equal(
    sql(`SELECT COUNT(*) FROM users WHERE username='csrf_${suffix}'`),
    "0",
  );
  // Compare statuses explicitly; no SQL creates users in this suite.
  const create = async (p) => {
    const csrf = await (
      await p.request.get(webBase + "/api/v1/auth/csrf")
    ).json();
    return p.request.post(webBase + "/api/v1/auth/registrations", {
      headers: { [csrf.headerName]: csrf.token },
      data: { username: raceName, displayName: "竞争注册", password },
    });
  };
  const collisions = await Promise.all([create(race1), create(race2)]);
  assert.deepEqual(collisions.map((x) => x.status()).sort(), [201, 409]);
  assert.equal(
    sql(`SELECT COUNT(*) FROM users WHERE username='${raceName}'`),
    "1",
  );
  pass("同名账号并发注册通过真实 HTTP 得到一次成功/一次冲突，没有孤立资源");

  const marker = "fictional-password-redaction-check";
  for (const raw of [
    '{"currentPassword":"' + marker,
    JSON.stringify({ currentPassword: marker, extra: "x".repeat(9000) }),
  ])
    await api(a, "/me/merchant-onboarding", {
      method: "POST",
      raw,
      status: 400,
    });
  const trace = await r.lab("/requests?runId=" + suffix);
  const hidden = trace.filter(
    (x) => x.path === "/api/v1/me/merchant-onboarding",
  );
  assert.ok(hidden.length >= 2);
  assert.ok(hidden.every((x) => x.request === "认证内容已隐藏"));
  assert.ok(!JSON.stringify(trace).includes(marker));
  pass("开店日志对畸形 JSON 与超长内容均整段隐藏，未落下密码明文");

  const f = await r.fixture("注册改动后 Agent 回归"),
    card = (await r.card(f)).card;
  const paid = await f.client.request(`/agent/cards/${card.cardId}/checkout`, {
    method: "POST",
    key: randomUUID(),
    body: { cardRevision: card.cardRevision },
  });
  await f.client.cancel(paid);
  const state = await r.lab("/fixture/" + f.runId);
  assert.equal(state.reconciliation.walletMismatch, 0);
  assert.equal(state.reconciliation.inventoryMismatch, 0);
  pass(
    "真实 Python 图→Java 工具→卡片→模拟钱包付款退款回归（本地受控模型，无真实 Key）",
  );
  report.status = "PASSED";
  report.finishedAt = new Date().toISOString();
  save();
} catch (error) {
  report.status = "FAILED";
  report.error = error.message;
  save();
  await lastPage
    ?.screenshot({ path: path.join(out, "failure.png") })
    .catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await r.close();
}
