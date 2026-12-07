// Real merchant/user pages, real Java/Python/MySQL/Redis/MQ; controlled model only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { FaultRuntime, apiBase, webBase, sql } from "./fault-test-runtime.mjs";
import { root, until } from "../control/config.mjs";
import { BusinessClient } from "../control/business-client.mjs";

const r = new FaultRuntime(),
  suffix = randomUUID().slice(0, 8),
  password = randomUUID();
const out = path.join(root, ".runtime/spec-checks");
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
let last;
async function api(
  p,
  pathname,
  { method = "GET", body, status = 200, key } = {},
) {
  const headers = {};
  if (method !== "GET") {
    const csrf = await (
      await p.request.get(webBase + "/api/v1/auth/csrf")
    ).json();
    headers[csrf.headerName] = csrf.token;
  }
  if (key) headers["Idempotency-Key"] = key;
  const response = await p.request.fetch(webBase + "/api/v1" + pathname, {
    method,
    headers,
    ...(body === undefined ? {} : { data: body }),
  });
  const value = await response.json();
  assert.equal(
    response.status(),
    status,
    pathname + ": " + (value.code ?? "unexpected"),
  );
  return value;
}
async function page(mobile = false) {
  const c = await r.browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 1100 },
  });
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  last = p;
  await p.goto(webBase);
  return p;
}
async function register(p, merchant = false) {
  const value = await api(
    p,
    merchant ? "/auth/merchant-registrations" : "/auth/registrations",
    {
      method: "POST",
      status: 201,
      body: {
        username: `spec_${merchant ? "m" : "u"}_${randomUUID().slice(0, 8)}`,
        displayName: merchant ? "规格商家" : "规格顾客",
        password,
        ...(merchant
          ? {
              storeName: "组合茶室" + suffix,
              category: "饮品",
              description: "规格真实验收",
            }
          : {}),
      },
    },
  );
  await p.reload();
  await p.getByRole("button", { name: "退出登录", exact: true }).waitFor();
  return value;
}
async function select(p, product, values) {
  last = p;
  await p.getByRole("button", { name: "吃了吗首页", exact: true }).click();
  await p
    .getByRole("textbox", { name: "搜索餐品或口味", exact: true })
    .fill(product);
  await p.getByRole("button", { name: "搜索", exact: true }).click();
  await p.getByRole("button", { name: "选择" + product, exact: true }).click();
  for (const [group, value] of values)
    await p
      .getByRole("group", { name: group, exact: true })
      .getByRole("button", { name: value, exact: true })
      .click();
}
async function currentProduct(m, storeId, id) {
  return (await api(m, `/merchant/stores/${storeId}/catalog`)).products.find(
    (p) => p.id === id,
  );
}
function configuration(product) {
  return {
    version: product.specVersion,
    groups: product.specGroups,
    variants: product.skus
      .filter((s) => Object.keys(s.specValues ?? {}).length)
      .map((s) => ({
        skuId: s.id,
        values: s.specValues,
        price: s.price,
        onHand: s.onHand,
        enabled: s.enabled,
        expectedOnHand: s.onHand,
        skuVersion: s.version,
      })),
  };
}
try {
  save();
  await r.start();
  const merchant = await page(),
    buyer = await page();
  await register(merchant, true);
  const user = await register(buyer);
  const store = (await api(merchant, "/merchant/stores"))[0];
  last = merchant;
  await merchant.getByRole("tab", { name: /菜单与库存/ }).click();
  await merchant.getByRole("button", { name: "新增菜品", exact: true }).click();
  assert.equal(await merchant.locator("#np-tags").inputValue(), "");
  assert.equal(await merchant.locator("#np-spice").count(), 0);
  const name = "自选鲜奶茶" + suffix;
  await merchant.locator("#np-name").fill(name);
  await merchant.locator("#np-desc").fill("商家配置杯型、糖度和冰度");
  await merchant.locator("#np-image").selectOption("tea");
  await merchant.locator("#np-price").fill("15");
  await merchant.locator("#np-stock").fill("9");
  await merchant.locator("#np-ingredients").fill("茶,乳制品");
  await merchant
    .getByRole("button", { name: "创建并上架", exact: true })
    .click();
  const block = merchant
    .locator(".merchant-product-block")
    .filter({ hasText: name });
  await block.getByRole("button", { name: "配置规格", exact: true }).click();
  const editor = block.getByRole("region", {
    name: name + " 规格配置",
    exact: true,
  });
  await editor.getByRole("checkbox", { name: "启用分量", exact: true }).check();
  await editor.getByRole("checkbox", { name: "启用甜度", exact: true }).check();
  await editor
    .getByRole("button", { name: "删除甜度选项4", exact: true })
    .click();
  await editor
    .getByRole("button", { name: "删除甜度选项2", exact: true })
    .click();
  await editor.getByRole("checkbox", { name: "启用冰度", exact: true }).check();
  await editor
    .getByRole("button", { name: "删除冰度选项1", exact: true })
    .click();
  await editor
    .getByRole("button", { name: "删除冰度选项1", exact: true })
    .click();
  await editor.getByLabel("批量售价（元）", { exact: true }).fill("15");
  await editor.getByLabel("批量总库存", { exact: true }).fill("3");
  await editor
    .getByRole("button", { name: "应用到全部组合", exact: true })
    .click();
  await editor
    .getByRole("checkbox", { name: "销售 中杯 · 无糖 · 全冰", exact: true })
    .uncheck();
  await merchant.screenshot({
    path: path.join(out, "merchant-specifications.png"),
    fullPage: true,
  });
  const saving = merchant.waitForResponse(
    (x) =>
      x.url().endsWith("/specifications") && x.request().method() === "PUT",
  );
  await editor
    .getByRole("button", { name: "保存规格配置", exact: true })
    .click();
  assert.equal((await saving).status(), 200);
  await editor.waitFor({ state: "hidden" });
  let product = (
    await api(merchant, `/merchant/stores/${store.id}/catalog`)
  ).products.find((p) => p.name === name);
  assert.equal(product.specGroups.length, 3);
  assert.equal(product.skus.filter((s) => s.enabled).length, 7);
  assert.equal(
    product.skus.filter((s) => Object.keys(s.specValues).length).length,
    8,
  );
  assert.equal(
    product.skus.find((s) => !Object.keys(s.specValues).length).enabled,
    false,
  );
  await merchant.getByRole("button", { name: "恢复营业", exact: true }).click();
  await merchant
    .getByRole("button", { name: "暂停营业", exact: true })
    .waitFor();
  pass("真实商家配置三类选项生成8个稳定组合SKU，7个可售，原规格停售且保留");

  const legacy = await api(merchant, `/merchant/stores/${store.id}/products`, {
    method: "POST",
    status: 201,
    body: {
      name: "旧版奶茶" + suffix,
      description: "沿用旧糖度规格",
      category: "奶茶",
      tags: "茶",
      image: "tea",
      active: true,
      skuName: "三分糖",
      price: 1500,
      onHand: 6,
      ingredientsKnown: true,
      ingredients: ["茶", "乳制品"],
    },
  });
  const sugarFree = await api(
    merchant,
    `/merchant/stores/${store.id}/products/${legacy.id}/skus`,
    {
      method: "POST",
      status: 201,
      body: { name: "无糖", price: 1500, onHand: 7 },
    },
  );
  const legacyProduct = await currentProduct(merchant, store.id, legacy.id);
  const options = legacyProduct.skus.map((s) => ({
    id: randomUUID(),
    label: s.name,
  }));
  await api(
    merchant,
    `/merchant/stores/${store.id}/products/${legacy.id}/specifications`,
    {
      method: "PUT",
      body: {
        version: 0,
        groups: [{ type: "SWEETNESS", options }],
        variants: legacyProduct.skus.map((s, i) => ({
          skuId: s.id,
          values: { SWEETNESS: options[i].id },
          price: s.price,
          onHand: s.onHand,
          enabled: true,
          expectedOnHand: s.onHand,
          skuVersion: s.version,
        })),
      },
    },
  );
  const adopted = await currentProduct(merchant, store.id, legacy.id);
  assert.deepEqual(
    adopted.skus.map((s) => [s.id, s.price, s.onHand]),
    legacyProduct.skus.map((s) => [s.id, s.price, s.onHand]),
  );
  assert.ok(adopted.skus.every((s) => Object.keys(s.specValues).length === 1));
  assert.ok(adopted.skus.some((s) => s.id === sugarFree.id));
  pass("既有三分糖/无糖SKU可沿用到甜度配置，原ID、价格和库存均保留");

  await select(buyer, name, [
    ["分量", "大杯"],
    ["甜度", "半糖"],
    ["冰度", "少冰"],
  ]);
  await buyer.getByRole("button", { name: /加入购物车/ }).click();
  await buyer.getByRole("dialog").waitFor({ state: "hidden" });
  await select(buyer, name, [
    ["分量", "中杯"],
    ["甜度", "半糖"],
    ["冰度", "全冰"],
  ]);
  await buyer.getByRole("button", { name: /加入购物车/ }).click();
  await buyer.getByRole("dialog").waitFor({ state: "hidden" });
  const cart = await api(buyer, "/cart");
  assert.equal(cart.items.length, 2);
  assert.notEqual(cart.items[0].skuId, cart.items[1].skuId);
  await buyer.getByRole("button", { name: /去结算/ }).click();
  const placing = buyer.waitForResponse(
    (x) =>
      x.url().endsWith("/api/v1/orders") && x.request().method() === "POST",
  );
  await buyer
    .getByRole("dialog", { name: "确认这一餐", exact: true })
    .getByRole("button", { name: /提交订单/ })
    .click();
  const placed = await placing;
  assert.equal(placed.status(), 200);
  const order = await placed.json();
  await buyer.getByRole("button", { name: /钱包支付/ }).click();
  await buyer.locator(".paid-note").waitFor();
  assert.equal(order.total, 3700);
  assert.equal((await api(buyer, "/wallet")).balance, 46300);
  await buyer.screenshot({
    path: path.join(out, "two-combinations-order.png"),
  });
  await buyer
    .getByRole("button", { name: "取消订单并退款", exact: true })
    .click();
  await until(
    async () => (await api(buyer, "/wallet")).balance === 50000,
    10000,
  );
  product = await currentProduct(merchant, store.id, product.id);
  for (const item of cart.items)
    assert.equal(product.skus.find((s) => s.id === item.skuId).onHand, 3);
  assert.equal(
    sql(`SELECT COUNT(*) FROM payments WHERE order_id='${order.id}'`),
    "1",
  );
  pass("用户分组选择两杯同款不同口味，按不同SKU下单付款退款，金额和库存恢复", {
    orderId: order.id,
  });

  const mobile = await page(true);
  await register(mobile);
  await select(mobile, name, [
    ["分量", "中杯"],
    ["甜度", "无糖"],
  ]);
  assert.equal(
    await mobile
      .getByRole("group", { name: "冰度", exact: true })
      .getByRole("button", { name: /全冰/ })
      .isDisabled(),
    true,
  );
  await mobile
    .getByRole("group", { name: "分量", exact: true })
    .getByRole("button", { name: "大杯", exact: true })
    .click();
  await mobile
    .getByRole("group", { name: "冰度", exact: true })
    .getByRole("button", { name: "全冰", exact: true })
    .click();
  assert.ok(
    await mobile.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await mobile.screenshot({
    path: path.join(out, "mobile-specification-selector.png"),
  });
  await mobile.getByRole("button", { name: /加入购物车/ }).click();
  await mobile.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(
    (await api(mobile, "/cart")).items[0].skuName,
    "大杯 · 无糖 · 全冰",
  );
  pass("手机选择器仅允许商家可售组合，切换前置选项可继续选择，无横向溢出");

  const cookie = (await buyer.context().cookies()).find(
    (c) => c.name === "CHILEMA_LAB_SESSION",
  );
  const actor = {
    id: user.id,
    addressId: (await api(buyer, "/addresses"))[0].id,
    sessionCookie: `${cookie.name}=${cookie.value}`,
  };
  const f = {
    runId: randomUUID(),
    storeId: store.id,
    actors: [actor],
    skuId: cart.items.find((item) => item.skuName === "大杯 · 半糖 · 少冰")
      .skuId,
  };
  f.client = new BusinessClient(actor, f.runId, apiBase);
  r.fixtures.set(f.runId, f);
  const prepared = await r.card(f, "预算30元，选一杯大杯半糖少冰奶茶");
  assert.equal(prepared.card.snapshot.items[0].skuId, f.skuId);
  assert.equal(prepared.card.snapshot.items[0].skuName, "大杯 · 半糖 · 少冰");
  await buyer.getByRole("button", { name: "关闭", exact: true }).click();
  await buyer.getByRole("button", { name: "选餐助手", exact: true }).click();
  await buyer.getByRole("button", { name: new RegExp(f.runId) }).click();
  await buyer.getByTestId("agent-order-card").waitFor();
  await buyer.screenshot({
    path: path.join(out, "agent-combination-card.png"),
  });
  const payload = configuration(product);
  payload.groups[0].options[0].label = "标准杯";
  await api(
    merchant,
    `/merchant/stores/${store.id}/products/${product.id}/specifications`,
    { method: "PUT", body: payload },
  );
  const renamed = await currentProduct(merchant, store.id, product.id);
  assert.deepEqual(
    renamed.skus.map((s) => s.id),
    product.skus.map((s) => s.id),
  );
  assert.deepEqual(
    renamed.skus.map((s) => s.onHand),
    product.skus.map((s) => s.onHand),
  );
  const stale = await f.client.request(
    `/agent/cards/${prepared.card.cardId}/checkout`,
    {
      method: "POST",
      key: randomUUID(),
      body: { cardRevision: prepared.card.cardRevision },
      status: 409,
    },
  );
  assert.equal(stale.code, "PRICE_CHANGED");
  assert.equal((await api(buyer, "/wallet")).balance, 50000);
  const fresh = await f.client.request(
    `/agent/cards/${prepared.card.cardId}/refresh`,
    { method: "POST", body: { cardRevision: prepared.card.cardRevision } },
  );
  const paid = await f.client.request(
    `/agent/cards/${prepared.card.cardId}/checkout`,
    {
      method: "POST",
      key: randomUUID(),
      body: { cardRevision: fresh.cardRevision },
    },
  );
  await f.client.cancel(paid);
  assert.equal((await api(buyer, "/wallet")).balance, 50000);
  pass(
    "Agent沿用原菜单和报价Tool选择组合SKU，配置变化使旧卡失效，重新确认后付款退款；重命名保留ID与库存",
  );

  const duplicate = configuration(renamed);
  duplicate.variants.push(duplicate.variants[0]);
  assert.equal(
    (
      await api(
        merchant,
        `/merchant/stores/${store.id}/products/${product.id}/specifications`,
        { method: "PUT", body: duplicate, status: 409 },
      )
    ).code,
    "DUPLICATE_VARIANT",
  );
  await api(
    buyer,
    `/merchant/stores/${store.id}/products/${product.id}/specifications`,
    { method: "PUT", body: configuration(renamed), status: 403 },
  );
  assert.equal(
    (await currentProduct(merchant, store.id, product.id)).specVersion,
    renamed.specVersion,
  );
  pass("重复组合与消费者修改配置被拒，配置版本和库存不变");

  last = merchant;
  await merchant.reload();
  await merchant.getByRole("tab", { name: /菜单与库存/ }).click();
  await block.getByRole("button", { name: "配置规格", exact: true }).click();
  const originalHandler = r.proxy.listeners("request")[0];
  r.proxy.removeAllListeners("request");
  let dropped = false;
  r.proxy.on("request", (req, res) => {
    if (
      dropped ||
      req.method !== "PUT" ||
      !req.url.endsWith(`/products/${product.id}/specifications`)
    )
      return originalHandler(req, res);
    dropped = true;
    const upstream = http.request(
      apiBase + req.url,
      {
        method: req.method,
        headers: { ...req.headers, host: new URL(apiBase).host },
      },
      (response) => {
        response.resume();
        response.on("end", () => res.destroy());
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  const idsBefore = renamed.skus.map((s) => s.id);
  await editor
    .getByRole("button", { name: "保存规格配置", exact: true })
    .click();
  await editor
    .getByRole("alert")
    .filter({ hasText: "保存结果待确认" })
    .waitFor();
  assert.ok(dropped);
  await editor
    .getByRole("button", { name: "重新读取菜单", exact: true })
    .click();
  await editor.waitFor({ state: "hidden" });
  const recovered = await currentProduct(merchant, store.id, product.id);
  assert.deepEqual(
    recovered.skus.map((s) => s.id),
    idsBefore,
  );
  assert.equal(recovered.specVersion, renamed.specVersion + 1);
  pass("配置真实提交后丢响应，商家读取权威菜单恢复结果，没有重复创建SKU");
  report.status = "PASSED";
  report.finishedAt = new Date().toISOString();
  save();
} catch (e) {
  report.status = "FAILED";
  report.error = e.message;
  save();
  await last
    ?.screenshot({ path: path.join(out, "failure.png") })
    .catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await r.close();
}
