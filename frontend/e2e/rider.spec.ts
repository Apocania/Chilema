import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";

async function write(
  request: APIRequestContext,
  method: "POST" | "PATCH",
  path: string,
  data: object,
) {
  const csrf = await (await request.get("/api/v1/auth/csrf")).json();
  const response = await request.fetch("/api/v1" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token, "Idempotency-Key": randomUUID() },
  });
  expect(
    response.ok(),
    method + " " + path + " " + (await response.text()),
  ).toBeTruthy();
  return response.json();
}

test("商家出餐后骑手领取、核对规格、上报异常并送达，买家同步看到交接结果", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  const seller = await browser.newContext({ baseURL });
  const buyer = await browser.newContext({ baseURL });
  const rider = page.context();
  for (const context of [seller, buyer, rider])
    context.setDefaultTimeout(12000);
  const suffix = randomUUID().slice(0, 8);
  const password = "test-rider-password";
  const storeName = "骑手交接店" + suffix;
  const settings = {
    name: storeName,
    category: "饮品",
    description: "端到端验收",
    open: true,
    deliveryFee: 0,
    packagingFee: 0,
    minSpend: 0,
    discountThreshold: 0,
    discountAmount: 0,
    etaMinutes: 20,
    fulfillmentMode: "MERCHANT",
  };
  let storePath: string | undefined;
  try {
    const sellerAccount = await write(
      seller.request,
      "POST",
      "/auth/merchant-registrations",
      {
        username: "shop_" + suffix,
        displayName: "验收商家",
        password,
        storeName,
        category: settings.category,
        description: settings.description,
      },
    );
    storePath = "/merchant/stores/" + sellerAccount.merchantStoreIds[0];
    const product = await write(
      seller.request,
      "POST",
      storePath + "/products",
      {
        name: "青茶",
        description: "测试用茶",
        category: "饮品",
        image: "tea",
        active: true,
        skuName: "大杯 · 半糖",
        price: 800,
        onHand: 5,
        ingredientsKnown: true,
        ingredients: ["茶"],
      },
    );
    await write(seller.request, "PATCH", storePath, settings);
    const merchant = await seller.newPage();
    await merchant.goto("/");
    await merchant
      .getByRole("button", { name: "商家工作台", exact: true })
      .click();
    await merchant.getByRole("tab", { name: "店铺设置与审计" }).click();
    await merchant
      .getByRole("combobox", { name: "配送方式", exact: true })
      .selectOption("RIDER");
    await merchant.getByLabel("门店取餐点").fill("东门三号窗");
    await merchant.getByRole("button", { name: "保存配送设置" }).click();
    await expect(
      merchant.getByText("新订单配送设置已保存", { exact: true }),
    ).toBeVisible();

    await write(buyer.request, "POST", "/auth/registrations", {
      username: "buyer_" + suffix,
      displayName: "验收买家",
      password,
    });
    const addresses = await (
      await buyer.request.get("/api/v1/addresses")
    ).json();
    const cart = await (await buyer.request.get("/api/v1/cart")).json();
    await write(buyer.request, "PATCH", "/cart", {
      version: cart.version,
      skuId: product.skus[0].id,
      quantity: 1,
      note: "分开装",
      replaceStore: false,
    });
    const quote = await write(buyer.request, "POST", "/quotes", {
      addressId: addresses[0].id,
    });
    const order = await write(buyer.request, "POST", "/orders", {
      quoteId: quote.quoteId,
      cartVersion: quote.cartVersion,
    });
    await write(buyer.request, "POST", "/orders/" + order.id + "/payments", {});
    const customer = await buyer.newPage();
    await customer.goto("/");
    await customer
      .getByRole("button", { name: "我的订单", exact: true })
      .click();
    await customer.locator(".order-row").filter({ hasText: storeName }).click();
    const detail = customer.getByRole("dialog", { name: "订单详情" });

    await merchant.getByRole("tab", { name: "订单处理" }).click();
    await merchant
      .getByRole("button", { name: "确认接单", exact: true })
      .click();
    await merchant
      .getByRole("button", { name: "开始备餐", exact: true })
      .click();
    await merchant
      .getByRole("button", { name: "已出餐，等待骑手", exact: true })
      .click();
    await expect(merchant.getByText(/交接编号/)).toBeVisible();
    await expect(detail).toContainText("已出餐，等待骑手", { timeout: 12000 });

    await write(rider.request, "POST", "/auth/registrations", {
      username: "rider_" + suffix,
      displayName: "验收骑手",
      password,
    });
    await page.goto("/");
    await page.getByRole("button", { name: "开通骑手", exact: true }).click();
    await page.getByLabel("当前密码").fill(password);
    await page
      .getByRole("button", { name: "确认开通骑手", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "骑手工作台" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "开始接单", exact: true }).click();
    await page
      .getByRole("article")
      .filter({ hasText: storeName })
      .getByRole("button", { name: "接这单" })
      .click();
    await expect(
      page.getByRole("heading", { name: "前往门店取餐" }),
    ).toBeVisible();
    await expect(page.getByRole("article")).toContainText("大杯 · 半糖");
    await expect(page.getByRole("article")).toContainText("分开装");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
    await page.getByRole("button", { name: "确认取餐" }).click();
    await expect(detail).toContainText("骑手已取餐，配送中", {
      timeout: 12000,
    });
    await page.getByLabel("配送问题").fill("约定在门口交接");
    await page.getByRole("button", { name: "上报异常" }).click();
    await expect(page.getByRole("button", { name: "确认送达" })).toBeDisabled();
    await merchant.getByRole("button", { name: "刷新订单" }).click();
    await merchant.getByLabel("处理结果").fill("收件人已在门口");
    await merchant.getByRole("button", { name: "确认恢复配送" }).click();
    await expect(page.getByText("商家处理结果 · 收件人已在门口")).toBeVisible({
      timeout: 12000,
    });
    await page.getByRole("button", { name: "确认送达" }).click();
    await page.getByRole("button", { name: "确认已交付" }).click();
    await expect(
      page.getByRole("button", { name: "配送记录" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("article").filter({ hasText: storeName }),
    ).toBeVisible();
    await expect(detail).toContainText("骑手已送达", { timeout: 12000 });
  } finally {
    try {
      if (storePath)
        await write(seller.request, "PATCH", storePath, {
          ...settings,
          open: false,
        });
    } finally {
      await Promise.all([seller.close(), buyer.close()]);
    }
  }
});
