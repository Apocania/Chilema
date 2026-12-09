import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { write } from "./business-api";

async function checkRiderLayout(page: Page, mobile: boolean, info: TestInfo) {
  await expect(page.locator(".app-notice")).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator("[data-sonner-toast]:visible")).toHaveCount(0, {
    timeout: 10000,
  });
  const viewports = mobile
    ? [
        [390, 844],
        [375, 812],
      ]
    : [
        [1440, 900],
        [1024, 768],
      ];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const metrics = await page.evaluate(() => {
      const tabs = document.querySelector<HTMLElement>(".rider-tabs")!;
      const actions = document.querySelector<HTMLElement>(
        ".rider-handoff-controls",
      )!;
      const code = document.querySelector<HTMLElement>(".rider-short-id")!;
      const side = document.querySelector<HTMLElement>(".rider-sidebar")!;
      const button = actions.querySelector("button")!.getBoundingClientRect();
      return {
        width: document.documentElement.scrollWidth,
        sidebar: getComputedStyle(side).display,
        tabs: getComputedStyle(tabs).position,
        buttonHeight: button.height,
        buttonBottom: button.bottom,
        barTop: tabs.getBoundingClientRect().top,
        codeBottom: code.getBoundingClientRect().bottom,
        actionTop: actions.getBoundingClientRect().top,
      };
    });
    expect(metrics.width).toBeLessThanOrEqual(width);
    expect(metrics.buttonHeight).toBeGreaterThanOrEqual(mobile ? 48 : 44);
    if (mobile) {
      expect(metrics.sidebar).toBe("none");
      expect(metrics.tabs).toBe("fixed");
      expect(metrics.buttonBottom).toBeLessThanOrEqual(metrics.barTop + 1);
      expect(metrics.codeBottom).toBeLessThan(metrics.actionTop);
    } else {
      expect(metrics.sidebar).not.toBe("none");
      expect(metrics.tabs).not.toBe("fixed");
    }
    await info.attach("取餐工作台-" + width, {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }
}

test("商家出餐后骑手领取、核对规格、上报异常并送达，买家同步看到交接结果", async ({
  page,
  browser,
  baseURL,
  isMobile,
}, testInfo) => {
  test.setTimeout(120000);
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
    deliveryFee: 350,
    image: "tea",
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
    await merchant.getByRole("button", { name: "账户菜单" }).click();
    await merchant
      .getByRole("menuitem", { name: "商家工作台", exact: true })
      .click();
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
      quantity: 2,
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
    if (customer.viewportSize()!.width < 768) {
      await customer
        .getByRole("navigation", { name: "移动导航" })
        .getByRole("link", { name: "订单", exact: true })
        .click();
    } else {
      await customer
        .getByRole("button", { name: "我的订单", exact: true })
        .click();
    }
    await customer.locator(".order-row").filter({ hasText: storeName }).click();
    const detail = customer.getByRole("region", { name: "订单详情" });

    await expect(detail.locator(".status")).toHaveText("等待店铺接单");
    await merchant.getByRole("tab", { name: "订单处理" }).click();
    await merchant
      .getByRole("button", { name: "确认接单", exact: true })
      .click();
    await merchant
      .getByRole("button", { name: "开始备餐", exact: true })
      .click();
    await merchant
      .getByRole("button", { name: "确认出餐", exact: true })
      .click();
    await expect(merchant.getByText(/交接编号/)).toBeVisible();
    await expect(detail).toContainText("已出餐，等待骑手", { timeout: 12000 });

    await write(rider.request, "POST", "/auth/registrations", {
      username: "rider_" + suffix,
      displayName: "验收骑手",
      password,
    });
    await page.goto("/");
    await page.getByRole("button", { name: "账户菜单" }).click();
    await page.getByRole("menuitem", { name: "开通骑手", exact: true }).click();
    await page.getByLabel("当前密码").fill(password);
    await page
      .getByRole("button", { name: "确认开通骑手", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "骑手工作台" }),
    ).toBeVisible();
    const hallCard = page.getByRole("article").filter({ hasText: storeName });
    await expect(
      hallCard.getByRole("button", { name: "接这单" }),
    ).toBeDisabled();
    await expect(hallCard).toContainText("1 种 · 共 2 件");
    await expect(hallCard).toContainText("¥3.50");
    await expect(hallCard.locator("img")).toBeVisible();
    await expect(hallCard.locator(".rider-store-image")).toHaveCSS(
      "width",
      "56px",
    );
    await expect(hallCard.locator(".rider-store-image")).toHaveCSS(
      "height",
      "56px",
    );
    const available = await (
      await rider.request.get("/api/v1/rider/tasks/available")
    ).json();
    const summary = available.items.find(
      (t: { storeName: string }) => t.storeName === storeName,
    );
    expect(summary).toMatchObject({
      storeImage: "tea",
      totalQuantity: 2,
      itemKinds: 1,
      deliveryFee: 350,
      etaMinutes: 20,
    });
    expect(summary.shortId).toBe(summary.id.slice(0, 8).toUpperCase());
    expect(summary.durationMinutes).toBeNull();
    for (const field of [
      "address",
      "recipient",
      "items",
      "note",
      "issue",
      "resolution",
      "events",
    ])
      expect(summary).not.toHaveProperty(field);
    await page.getByRole("button", { name: "开始接单", exact: true }).click();
    await page
      .getByRole("article")
      .filter({ hasText: storeName })
      .getByRole("button", { name: "接这单" })
      .click();
    await expect(
      page.getByRole("heading", { name: "前往门店取餐" }),
    ).toBeVisible();
    await expect(detail.locator(".status")).toHaveText("骑手正在前往取餐", {
      timeout: 12000,
    });
    await expect(page.getByRole("article")).toContainText("门店取餐柜台");
    await expect(page.getByRole("article")).toContainText("大杯 · 半糖");
    await expect(page.getByRole("article")).toContainText("分开装");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
    const active = page.getByRole("article");
    await expect(active).toHaveCount(1);
    await expect(
      active.getByRole("figure", { name: "模拟导航路线" }),
    ).toHaveClass(/pickup-leg/);
    await expect(active).toContainText("接单已用");
    await expect(
      active.getByRole("progressbar", { name: "餐品核对进度" }),
    ).toHaveAttribute("value", "0");
    await active.getByRole("checkbox", { name: "核对青茶" }).check();
    await expect(active).toContainText("已核对 1 / 1 项");
    await active.getByRole("button", { name: "门店出餐排队久" }).click();
    await expect(active.getByLabel("释放原因")).toHaveValue("门店出餐排队久");
    await checkRiderLayout(page, isMobile, testInfo);
    await rider.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: baseURL,
    });
    await active.getByRole("button", { name: "复制完整编号" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(summary.id);
    await active.getByRole("button", { name: "复制地址" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(addresses[0].detail);
    // Exercise recovery against a committed pickup with a lost browser response.
    if (!isMobile)
      await page.route(
        "**/api/v1/rider/tasks/*/pickup",
        async (route) => {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          await response.dispose();
          await route.abort("connectionreset");
        },
        { times: 1 },
      );
    await page.getByRole("button", { name: "确认取餐", exact: true }).click();
    await expect(active).toContainText("已核对 1/1 项餐品与交接编号");
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await page.getByRole("button", { name: "确认取餐", exact: true }).click();
    await page.getByRole("button", { name: "确认已取餐", exact: true }).click();
    await expect(detail).toContainText("骑手已取餐，配送中", {
      timeout: 12000,
    });
    if (!isMobile) {
      const recover = page.getByRole("button", { name: "核实交接结果" });
      await expect(recover).toBeVisible();
      await recover.click();
      await expect(recover).toHaveCount(0);
    }
    await expect(
      active.getByRole("figure", { name: "模拟导航路线" }),
    ).toHaveClass(/delivery-leg/);
    await expect(active).toContainText("取餐已用");
    await expect(
      active.getByRole("checkbox", { name: "核对青茶" }),
    ).toBeChecked();
    await expect(active.getByText("阶段 2/2 · 极速送往收货点")).toBeVisible();
    const current = (
      await (await rider.request.get("/api/v1/rider/tasks/current")).json()
    ).task;
    expect(current.items[0].image).toBe("tea");
    expect(
      current.events.filter((e: { action: string }) => e.action === "PICKUP"),
    ).toHaveLength(1);
    await active.getByRole("button", { name: "联系不上收件人" }).click();
    await expect(active.getByLabel("配送问题")).toHaveValue("联系不上收件人");
    await page.getByLabel("配送问题").fill("约定在门口交接");
    await page.getByRole("button", { name: "上报异常" }).click();
    await expect(page.getByRole("button", { name: "确认送达" })).toBeDisabled();
    await expect(
      active.getByRole("figure", { name: "模拟导航路线" }),
    ).toHaveClass(/interrupted/);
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
    await page.getByRole("button", { name: "今日送达", exact: true }).click();
    await expect(page.getByText("今日累计送达 1 单")).toBeVisible();
    const history = page.getByRole("article").filter({ hasText: storeName });
    await history.getByRole("button", { name: "查看详情" }).click();
    for (const label of ["门店出餐", "骑手接单", "确认取餐", "送达签收"])
      await expect(history.getByText(label, { exact: true })).toBeVisible();
    await expect(history.locator(".rider-timeline time")).toHaveCount(4);
    await testInfo.attach("送达单据", {
      body: await history.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await expect(history).toContainText(summary.id);
    await expect(history).toContainText("¥3.50");
    const delivered = (
      await (
        await rider.request.get("/api/v1/rider/tasks/history?range=today")
      ).json()
    ).items[0];
    expect(delivered.durationMinutes).toBeGreaterThanOrEqual(1);
    expect(Object.keys(delivered).sort()).toEqual(Object.keys(summary).sort());
    const profile = await (await rider.request.get("/api/v1/rider/me")).json();
    expect(profile).toMatchObject({
      todayDeliveredCount: 1,
      totalDeliveredCount: 1,
    });
    expect(profile.avgDeliveryMinutes).toBeGreaterThanOrEqual(0);
    await page.getByRole("button", { name: "全部记录" }).click();
    await expect(
      history.getByRole("button", { name: "查看详情" }),
    ).toHaveAttribute("aria-expanded", "false");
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
