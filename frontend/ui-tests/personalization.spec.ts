// UI contracts with isolated HTTP fixtures; persistence and authorization use real-engine checks.
import { test, expect, type Page } from "@playwright/test";

async function setup(page: Page, proposalMode = false) {
  const conversation = "00000000-0000-4000-8000-000000000001";
  const proposal = {
    id: "00000000-0000-4000-8000-000000000003",
    key: "CATEGORY",
    value: "轻食",
    scene: "ALL",
    revision: 0,
    status: "PENDING",
    expiresAt: new Date(Date.now() + 900000).toISOString(),
  };
  let profile: any = {
    revision: 0,
    learningEnabled: true,
    personalizationEnabled: true,
    dataOrigin: "REAL_USAGE",
    updatedAt: null,
    features: [],
    suppressed: [],
  };
  let memories: any[] = [],
    events: any[] = [],
    active = "",
    confirms = 0;
  const saved = () => {
    profile = {
      ...profile,
      revision: profile.revision + 1,
      features: [
        {
          id: "feature-1",
          key: "CATEGORY",
          value: "轻食",
          scene: "ALL",
          source: "EXPLICIT",
          evidenceCount: 1,
          observedAt: new Date().toISOString(),
          evidence: [],
        },
      ],
    };
    memories = [
      {
        id: "memory-1",
        kind: "PREFERENCE",
        summary: "你确认的偏好：类目 轻食",
        sourceType: "FEATURE",
        sourceId: "feature-1",
        observedAt: new Date().toISOString(),
      },
    ];
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace("/api/v1", "");
    let response: any = {};
    if (path === "/auth/session")
      response = { id: 1, username: "test", displayName: "小禾" };
    else if (path === "/auth/csrf")
      response = { token: "ui-csrf", headerName: "X-XSRF-TOKEN" };
    else if (path === "/stores")
      response = [
        { id: 1, name: "一碗好饭", category: "家常菜" },
        { id: 2, name: "青禾轻食", category: "轻食" },
      ];
    else if (path === "/menu") response = { products: [], store: null };
    else if (["/coupons", "/orders", "/wallet/ledger"].includes(path))
      response = [];
    else if (path === "/cart")
      response = { items: [], version: 0, storeId: null };
    else if (path === "/addresses")
      response = [
        { id: 1, label: "家", recipient: "测试用户", detail: "模拟地址" },
      ];
    else if (path === "/wallet") response = { balance: 50000, currency: "CNY" };
    else if (path === "/me/profile" && request.method() === "PATCH") {
      expect(request.postDataJSON()).toEqual({
        revision: 0,
        feature: { key: "CATEGORY", value: "轻食", scene: "ALL" },
      });
      saved();
      response = profile;
    } else if (path === "/me/profile") response = profile;
    else if (path === "/me/memories") response = memories;
    else if (path === "/me/profile/features/feature-1") {
      expect(url.searchParams.get("revision")).toBe("1");
      profile = {
        ...profile,
        revision: 2,
        features: [],
        suppressed: [
          {
            scope: "FEATURE",
            feature_key: "CATEGORY",
            feature_value: "轻食",
            scene: "ALL",
          },
        ],
      };
      memories = [];
      response = profile;
    } else if (path.endsWith("/confirm")) {
      confirms++;
      expect(proposalMode).toBe(true);
      expect(request.headers()["idempotency-key"]).toBe(
        "preference_" + proposal.id,
      );
      expect(request.postDataJSON()).toEqual({ revision: 0 });
      proposal.status = "CONFIRMED";
      saved();
      return route.abort("connectionreset");
    } else if (path === "/agent/conversations" && request.method() === "POST") {
      active = conversation;
      response = { id: active };
    } else if (path === "/agent/conversations")
      response = active ? [{ id: active, title: "保存轻食偏好" }] : [];
    else if (path.endsWith("/messages")) {
      events = [
        {
          seq: 1,
          runId: "run-1",
          type: "message",
          data: { role: "user", text: request.postDataJSON().text },
        },
        {
          seq: 2,
          runId: "run-1",
          type: "preference.proposed",
          data: { proposal: { ...proposal } },
        },
        {
          seq: 3,
          runId: "run-1",
          type: "run.state",
          data: { state: "SUCCEEDED" },
        },
      ];
      response = { id: "run-1", state: "QUEUED" };
    } else if (path.endsWith("/stream"))
      return route.fulfill({
        contentType: "text/event-stream",
        body: events
          .map(
            (e) =>
              "id: " +
              e.seq +
              "\nevent: agent\ndata: " +
              JSON.stringify(e) +
              "\n\n",
          )
          .join(""),
      });
    else if (path.startsWith("/agent/conversations/"))
      response = {
        id: conversation,
        cards: [],
        events,
        proposals: [proposal],
        run: { id: "run-1", state: "SUCCEEDED" },
      };
    return route.fulfill({ json: response });
  });
  return { confirmations: () => confirms };
}

test("user can inspect saved sources and forget a preference on desktop and mobile", async ({
  page,
}, testInfo) => {
  await setup(page);
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: "我的偏好", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "我的口味偏好" }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "偏好内容", exact: true })
    .selectOption("轻食");
  await page.getByRole("button", { name: "保存长期偏好", exact: true }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "餐品类目 · 轻食" }),
  ).toContainText("你确认的偏好");
  await expect(
    page.getByText("你确认的偏好：类目 轻食", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("profile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "忘记轻食偏好", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "已忘记的偏好" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "允许重新学习" }),
  ).toBeVisible();
  await expect(
    page.getByText("你确认的偏好：类目 轻食", { exact: true }),
  ).toHaveCount(0);
});

test("preference confirmation recovers a lost response without saving twice", async ({
  page,
}, testInfo) => {
  const state = await setup(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "选餐助手", exact: true }).click();
  await page
    .getByRole("textbox", { name: "告诉助手你的选餐需求" })
    .fill("记住我喜欢轻食");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.getByTestId("preference-proposal");
  await expect(card).toContainText("由你决定是否长期保存");
  expect(state.confirmations()).toBe(0);
  await card
    .getByRole("button", { name: "保存为长期偏好", exact: true })
    .click();
  await expect(card).toContainText("已记住这条口味偏好");
  await expect(page.getByRole("status")).toContainText("已核实，偏好已保存");
  await expect(
    card.getByRole("button", { name: "保存为长期偏好" }),
  ).toHaveCount(0);
  expect(state.confirmations()).toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("preference-confirmed.png"),
    fullPage: true,
    animations: "disabled",
  });
});
