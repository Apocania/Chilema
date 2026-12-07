// Isolated UI contract tests. Business transactions are covered separately against real MySQL.
import { test, expect, type Page } from "@playwright/test";

async function fixture(page: Page, expired = false) {
  const conversation = "00000000-0000-4000-8000-000000000001",
    cardId = "00000000-0000-4000-8000-000000000002";
  const snapshot = {
    storeId: 1,
    storeName: "一碗好饭",
    items: [
      {
        skuId: 1011,
        productId: 101,
        name: "照烧鸡腿饭",
        skuName: "标准份",
        quantity: 1,
        price: 2200,
        note: "",
        image: "rice",
      },
    ],
    address: { id: 1, label: "家", recipient: "测试用户", detail: "模拟地址" },
    couponId: 1,
    appliedCoupon: {
      id: 1,
      name: "好饭新客券",
      threshold: 2000,
      discount: 400,
    },
    fees: {
      subtotal: 2200,
      packagingFee: 200,
      deliveryFee: 300,
      storeDiscount: 0,
      couponDiscount: 400,
      total: 2300,
    },
    etaMinutes: 25,
    etaSimulated: true,
  };
  let card: any = {
    cardId,
    cardRevision: 1,
    status: expired ? "EXPIRED" : "QUOTED",
    quoteId: "quote-1",
    expiresAt: new Date(Date.now() + (expired ? -1000 : 120000)).toISOString(),
    snapshot,
    reason: "不辣，含全部费用满足25元预算",
    orderId: null,
    order: null,
    actions: ["CHECKOUT"],
  };
  const order = {
    id: "order-1",
    paymentState: "PAID",
    fulfillmentState: "NOT_STARTED",
    total: 2300,
    snapshot,
    version: 1,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 900000).toISOString(),
    history: [],
  };
  let events: any[] = [],
    active = "",
    payments = 0,
    lookupKey = "",
    loseResponse = false;
  let userMessage = "";
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", "");
    let response: any = {};
    if (path === "/auth/csrf")
      response = { token: "ui-token", headerName: "X-XSRF-TOKEN" };
    else if (path === "/auth/session")
      response = { id: 1, username: "test", displayName: "小禾" };
    else if (
      path === "/stores" ||
      path === "/coupons" ||
      path === "/orders" ||
      path === "/wallet/ledger"
    )
      response = [];
    else if (path === "/menu") response = { products: [], store: null };
    else if (path === "/cart")
      response = { items: [], version: 0, storeId: null };
    else if (path === "/addresses") response = [snapshot.address];
    else if (path === "/wallet") response = { balance: 50000, currency: "CNY" };
    else if (path === "/agent/conversations" && request.method() === "POST") {
      active = request.postDataJSON().id;
      response = { id: active };
    } else if (path === "/agent/conversations")
      response = active ? [{ id: active, title: userMessage }] : [];
    else if (path.endsWith("/messages")) {
      userMessage = request.postDataJSON().text;
      card = { ...card, conversationId: active };
      events = [
        {
          seq: 1,
          type: "message",
          runId: "run-1",
          data: { role: "user", text: userMessage },
        },
        { seq: 2, type: "card.upsert", runId: "run-1", data: { card } },
        {
          seq: 3,
          type: "message",
          runId: "run-1",
          data: {
            role: "assistant",
            text: "已经为你核算好费用，由你确认支付。",
          },
        },
        {
          seq: 4,
          type: "run.state",
          runId: "run-1",
          data: { state: "CARD_READY" },
        },
      ];
      response = { id: "run-1", state: "QUEUED" };
    } else if (path.endsWith("/stream")) {
      return route.fulfill({
        contentType: "text/event-stream",
        body: events
          .map(
            (e) => `id: ${e.seq}\nevent: agent\ndata: ${JSON.stringify(e)}\n\n`,
          )
          .join(""),
      });
    } else if (path.endsWith("/checkout")) {
      payments++;
      expect(request.postDataJSON()).toEqual({
        cardRevision: card.cardRevision,
      });
      lookupKey = request.headers()["idempotency-key"];
      expect(lookupKey).toMatch(/^[a-f0-9-]{36}$/);
      card = {
        ...card,
        status: "PAID",
        cardRevision: card.cardRevision + 1,
        orderId: order.id,
        order,
      };
      response = order;
      if (loseResponse) return route.abort("connectionreset");
    } else if (path.startsWith("/operations/AGENT_CHECKOUT/by-key/")) {
      expect(path.endsWith(lookupKey)).toBeTruthy();
      response = order;
    } else if (path.endsWith("/refresh")) {
      card = {
        ...card,
        cardRevision: card.cardRevision + 1,
        status: "QUOTED",
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      };
      response = card;
    } else if (path.startsWith("/agent/conversations/"))
      response = {
        id: active,
        events,
        cards: [card],
        run: { id: "run-1", state: "CARD_READY" },
      };
    else if (path.startsWith("/orders/")) response = order;
    return route.fulfill({ json: response });
  });
  return {
    payments: () => payments,
    loseResponse: () => {
      loseResponse = true;
    },
    conversation,
  };
}

test("报价卡片、付款响应丢失恢复、刷新后历史仍可见", async ({ page }) => {
  const f = await fixture(page);
  await page.goto("/");
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page
    .getByRole("textbox", { name: "告诉助手你的选餐需求" })
    .fill("25元以内，不辣");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.getByTestId("agent-order-card");
  await expect(card).toContainText("好饭新客券");
  await expect(card).toContainText("一碗好饭");
  await expect(card).toContainText("照烧鸡腿饭");
  f.loseResponse();
  await card.getByRole("button", { name: "确认并支付 ¥23" }).click();
  await expect(card).toContainText("付款成功");
  expect(f.payments()).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await expect(page.getByTestId("agent-order-card")).toContainText("付款成功");
  await expect(
    page.getByText("25元以内，不辣", { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: `test-results/agent-${test.info().project.name}.png`,
    fullPage: true,
  });
});

test("过期卡片必须重新核价并再次点击，不能刷新后自动扣款", async ({ page }) => {
  const f = await fixture(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page
    .getByRole("textbox", { name: "告诉助手你的选餐需求" })
    .fill("选一份鸡腿饭");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.getByTestId("agent-order-card");
  await expect(
    card.getByRole("button", { name: "确认并支付 ¥23" }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "重新核价" }).click();
  await expect(
    card.getByRole("button", { name: "确认并支付 ¥23" }),
  ).toBeVisible();
  expect(f.payments()).toBe(0);
});
