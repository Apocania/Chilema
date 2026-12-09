import { test, expect, type Page } from "@playwright/test";

async function mockTriPortal(page: Page) {
  let currentUser: any = null;
  let lastRegPath = "";

  const store = {
    id: 1,
    name: "一碗好饭",
    category: "家常菜",
    description: "热气腾腾的现炒家常菜。",
    image: "rice",
    open: true,
    deliveryFee: 300,
    packagingFee: 200,
    minSpend: 1500,
    discountThreshold: 3500,
    discountAmount: 500,
    etaMinutes: 25,
    fulfillmentMode: "MERCHANT",
    deliveryMode: "RIDER",
    pickupPoint: "门店取餐柜台",
    version: 1,
    stats: {
      pendingAccept: 1,
      inProgress: 2,
      paidOrders: 15,
      paidRevenue: 45800,
    },
  };

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace("/api/v1", "");

    if (path === "/auth/csrf")
      return route.fulfill({
        json: { token: "test-csrf", headerName: "X-XSRF-TOKEN" },
      });
    if (path === "/auth/session") {
      if (!currentUser)
        return route.fulfill({
          status: 401,
          json: { code: "UNAUTHENTICATED", message: "请先登录" },
        });
      return route.fulfill({ json: currentUser });
    }
    if (path === "/auth/sessions" && req.method() === "POST") {
      const body = req.postDataJSON();
      if (body.username === "merchant1") {
        currentUser = {
          id: 10,
          username: "merchant1",
          displayName: "一碗好饭店长",
          role: "MERCHANT",
          merchantStoreIds: [1],
          canDeliver: false,
        };
      } else {
        currentUser = {
          id: 2,
          username: body.username,
          displayName: "小禾",
          role: "CONSUMER",
          merchantStoreIds: [],
          canDeliver: false,
        };
      }
      return route.fulfill({ json: currentUser });
    }
    if (path === "/auth/rider-registrations" && req.method() === "POST") {
      lastRegPath = path;
      const body = req.postDataJSON();
      currentUser = {
        id: 88,
        username: body.username,
        displayName: body.displayName,
        role: "CONSUMER",
        merchantStoreIds: [],
        canDeliver: true,
      };
      return route.fulfill({ status: 201, json: currentUser });
    }
    if (path === "/auth/sessions/current" && req.method() === "DELETE") {
      currentUser = null;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/stores") return route.fulfill({ json: [store] });
    if (path === "/menu")
      return route.fulfill({ json: { store: null, products: [] } });
    if (path === "/cart")
      return route.fulfill({ json: { version: 0, storeId: null, items: [] } });
    if (path === "/addresses")
      return route.fulfill({
        json: [
          {
            id: 1,
            label: "家",
            recipient: "小禾",
            detail: "春日路 28 号",
            isDefault: true,
          },
        ],
      });
    if (path === "/coupons" || path === "/orders" || path === "/wallet/ledger")
      return route.fulfill({ json: [] });
    if (path === "/wallet")
      return route.fulfill({ json: { balance: 50000, currency: "CNY" } });

    if (path === "/merchant/stores") return route.fulfill({ json: [store] });
    if (path === "/merchant/stores/1/analytics")
      return route.fulfill({
        json: {
          days: 7,
          dailyTrend: [
            { date: "12-03", fullDate: "2026-12-03", paidOrders: 2, paidRevenue: 5400 },
            { date: "12-04", fullDate: "2026-12-04", paidOrders: 3, paidRevenue: 8200 },
            { date: "12-05", fullDate: "2026-12-05", paidOrders: 1, paidRevenue: 2800 },
            { date: "12-06", fullDate: "2026-12-06", paidOrders: 4, paidRevenue: 11600 },
            { date: "12-07", fullDate: "2026-12-07", paidOrders: 2, paidRevenue: 6200 },
            { date: "12-08", fullDate: "2026-12-08", paidOrders: 5, paidRevenue: 14500 },
            { date: "12-09", fullDate: "2026-12-09", paidOrders: 3, paidRevenue: 9100 },
          ],
          topProducts: [
            {
              id: 101,
              name: "照烧鸡腿饭",
              image: "rice",
              category: "招牌饭",
              minPrice: 2200,
              totalAvailable: 4,
              sales30d: 32,
              lowStock: true,
            },
          ],
          statusBreakdown: {
            pendingAccept: 1,
            preparing: 1,
            readyForPickup: 1,
            delivering: 0,
            openIssues: 0,
            todayOrders: 3,
            todayRevenue: 9100,
          },
        },
      });
    if (path === "/merchant/stores/1/orders") return route.fulfill({ json: [] });
    if (path === "/merchant/stores/1/catalog")
      return route.fulfill({
        json: {
          store,
          products: [
            {
              id: 101,
              storeId: 1,
              name: "照烧鸡腿饭",
              description: "嫩煎鸡腿配照烧汁",
              category: "招牌饭",
              tags: ["不辣"],
              image: "rice",
              active: true,
              ingredientsKnown: true,
              ingredients: ["鸡肉", "大米"],
              attributesVersion: 1,
              skus: [
                {
                  id: 1011,
                  name: "标准份",
                  price: 2200,
                  version: 1,
                  onHand: 30,
                  reserved: 0,
                  available: 30,
                  enabled: true,
                },
              ],
            },
          ],
        },
      });
    if (path === "/merchant/stores/1/audit-logs")
      return route.fulfill({ json: [] });

    if (path === "/rider/me")
      return route.fulfill({
        json: {
          acceptingTasks: true,
          todayDeliveredCount: 4,
          totalDeliveredCount: 19,
          avgDeliveryMinutes: 14,
          openHallCount: 2,
        },
      });
    if (path === "/rider/tasks/current")
      return route.fulfill({ json: { task: null } });
    if (path.startsWith("/rider/tasks/"))
      return route.fulfill({ json: { items: [], nextCursor: null } });

    return route.fulfill({ json: {} });
  });

  return { lastRegPath: () => lastRegPath };
}

test("商家登录自动直达商家旗舰主页，支持趋势图、菜单画廊、装修实时预览与空间切换记忆", async ({
  page,
}) => {
  await mockTriPortal(page);
  await page.goto("/");
  await page.getByRole("button", { name: "登录 / 开始点餐" }).click();
  const dialog = page.getByRole("dialog", { name: "欢迎来，好好吃饭。" });
  await dialog.getByRole("textbox", { name: "账号", exact: true }).fill("merchant1");
  await dialog.getByRole("textbox", { name: "密码", exact: true }).fill("chilema123");
  await dialog.getByRole("button", { name: "开始点餐", exact: true }).click();

  await expect(page).toHaveURL(/\/merchant\/overview$/);
  await expect(page.getByRole("heading", { name: "一碗好饭" })).toBeVisible();
  await expect(page.getByText("近 7 日经营趋势")).toBeVisible();
  await expect(page.getByText("照烧鸡腿饭")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);

  await page.getByRole("tab", { name: "菜单与库存" }).click();
  await expect(page.getByRole("button", { name: /视觉画廊/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("heading", { name: "照烧鸡腿饭" })).toBeVisible();

  await page.getByRole("tab", { name: "店铺设置与审计" }).click();
  await expect(page.getByText("顾客端实时预览")).toBeVisible();
  await page.getByLabel("店铺名称").fill("一碗好饭 · 旗舰店");
  await expect(page.locator(".merchant-live-preview")).toContainText(
    "一碗好饭 · 旗舰店",
  );

  await page.getByRole("button", { name: "切换身份空间" }).click();
  await page.getByRole("menuitem", { name: /点餐商城/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(page).toHaveURL(/\/$/);
});

test("通过 /welcome 一步注册成为骑手后自动直达骑手旗舰主页且无横向溢出", async ({
  page,
}) => {
  const state = await mockTriPortal(page);
  await page.goto("/welcome?role=rider");
  await page.getByRole("button", { name: "新骑手注册" }).click();
  await page.getByLabel("账号", { exact: true }).fill("rider_fast01");
  await page.getByLabel("昵称", { exact: true }).fill("疾风骑手");
  await page.getByLabel("密码", { exact: true }).fill("chilema123");
  await page.getByLabel("确认密码", { exact: true }).fill("chilema123");
  await page.getByRole("button", { name: "一步注册成为骑手" }).click();

  await expect(page).toHaveURL(/\/rider$/);
  expect(state.lastRegPath()).toBe("/auth/rider-registrations");
  await expect(
    page.getByRole("heading", { name: "骑手配送大厅" }),
  ).toBeVisible();
  await expect(page.getByText("今日跑单战绩")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
});

test("商家设置页全宽双栏排版、自动接单开关生效，且账户菜单无冗余工作台入口", async ({
  page,
}) => {
  let savedAutoAccept: boolean | undefined;
  await mockTriPortal(page);
  await page.route("**/api/v1/merchant/stores/1", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { autoAccept?: boolean };
      savedAutoAccept = body.autoAccept;
      return route.fulfill({
        json: {
          id: 1,
          name: "一碗好饭",
          category: "家常菜",
          description: "现炒热饭",
          image: "rice",
          open: true,
          autoAccept: !!body.autoAccept,
          deliveryFee: 300,
          packagingFee: 100,
          minSpend: 1500,
          discountThreshold: 3000,
          discountAmount: 500,
          etaMinutes: 25,
          fulfillmentMode: "MERCHANT",
          version: 2,
        },
      });
    }
    return route.fallback();
  });

  await page.goto("/welcome?role=merchant");
  await page.getByLabel("账号", { exact: true }).fill("merchant1");
  await page.getByLabel("密码", { exact: true }).fill("chilema123");
  await page.getByRole("button", { name: "登录并进入商家主页" }).click();
  await expect(page).toHaveURL(/\/merchant\/overview$/);

  // AccountMenu should not contain legacy workbench links
  await page.getByRole("button", { name: "账户菜单" }).click();
  await expect(page.getByRole("menuitem", { name: /我的钱包/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "商家工作台" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "骑手工作台" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Navigate to Settings tab and verify full-width 2-column layout + auto-accept toggle
  await page.getByRole("tab", { name: "店铺设置与审计" }).click();
  await expect(page.getByRole("heading", { name: "基础信息与封面图" })).toBeVisible();
  const autoSwitch = page.getByRole("switch", { name: "开启自动接单" });
  await expect(autoSwitch).toBeVisible();
  await autoSwitch.click();
  await page.getByRole("button", { name: "保存店铺设置" }).click();
  await expect.poll(() => savedAutoAccept).toBe(true);

  // On desktop viewport, forms and live preview must be side-by-side (grid), not stacked
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 1120) {
    const layoutCheck = await page.evaluate(() => {
      const forms = document.querySelector(".merchant-settings-forms")?.getBoundingClientRect();
      const preview = document.querySelector(".merchant-live-preview")?.getBoundingClientRect();
      const audit = document.querySelector(".merchant-settings-audit")?.getBoundingClientRect();
      const panel = document.querySelector(".merchant-settings-layout")?.getBoundingClientRect();
      return {
        sideBySide: !!forms && !!preview && preview.left >= forms.right - 2,
        auditFullWidth: !!audit && !!panel && audit.width >= panel.width - 4,
      };
    });
    expect(layoutCheck.sideBySide).toBe(true);
    expect(layoutCheck.auditFullWidth).toBe(true);
  }
});
