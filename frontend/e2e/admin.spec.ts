import { test, expect, type Page } from "@playwright/test";
const adminUrl = "http://127.0.0.1:4180";
test.skip(
  !process.env.LAB_API_BASE,
  "Requires the independent local control environment",
);
async function signIn(page: Page) {
  await page.goto(adminUrl);
  await page
    .getByRole("textbox", { name: "密码", exact: true })
    .fill(process.env.LAB_ADMIN_PASSWORD ?? "chilema-admin123");
  await page
    .getByRole("button", { name: "登录管理面板 →", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "每个状态，都有依据。" }),
  ).toBeVisible();
}
async function prepare(page: Page, description: string) {
  await page.getByRole("button", { name: "场景实验", exact: true }).click();
  await page
    .locator("article")
    .filter({ hasText: description })
    .getByRole("button", { name: "构造场景", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "场景详情" });
  await expect(dialog).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "打开本场景用户端 ↗" }).click();
  const user = await popupPromise;
  await expect(
    user.getByRole("button", { name: "选择照烧实验饭", exact: true }),
  ).toBeVisible();
  return { dialog, user };
}
async function order(user: Page) {
  await user
    .getByRole("button", { name: "选择照烧实验饭", exact: true })
    .click();
  await user.getByRole("button", { name: "加入购物车", exact: true }).click();
  await user.getByRole("button", { name: "打开购物车", exact: true }).click();
  await user
    .getByRole("dialog", { name: "我的购物车" })
    .getByRole("button", { name: "去结算", exact: true })
    .click();
  const checkout = user.getByRole("dialog", { name: "确认这一餐" });
  await expect(checkout.locator(".fees .total")).toContainText("¥27");
  await checkout.getByRole("button", { name: "提交订单", exact: true }).click();
  await expect(user.getByRole("button", { name: /钱包支付/ })).toBeVisible();
}
test("管理员构造余额不足，用户端点击付款后核对真实记录", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "业务数据", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "数据表" })).toBeVisible();
  const { dialog, user } = await prepare(page, "测试钱包仅有 ¥10");
  await order(user);
  await user.getByRole("button", { name: /钱包支付/ }).click();
  await expect(user.getByRole("status")).toContainText("模拟钱包余额不足");
  await dialog.getByRole("button", { name: "核对实际结果" }).click();
  await expect(dialog).toContainText("钱包未扣款");
  await expect(dialog).toContainText("实际 1000");
  await user.close();
});
test("管理员注入付款响应丢失，用户端核实原请求后恢复", async ({ page }) => {
  await signIn(page);
  const { dialog, user } = await prepare(
    page,
    "Java 返回成功后截断本次支付响应",
  );
  await order(user);
  try {
    await dialog.getByRole("button", { name: "启用条件 / 模拟操作" }).click();
    await user.getByRole("button", { name: /钱包支付/ }).click();
    await expect(
      user.getByRole("button", { name: "查询并重试" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "核对实际结果" }).click();
    await expect(dialog).toContainText("成功响应已在代理截断");
    await expect(dialog).toContainText("数据库只有一笔支付");
  } finally {
    await dialog.getByRole("button", { name: "恢复场景条件" }).click();
  }
  await user
    .getByRole("dialog", { name: "订单详情" })
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await user.getByRole("button", { name: "查询并重试" }).click();
  await expect(user.getByRole("button", { name: "查询并重试" })).toBeHidden();
  await user.close();
});
test("管理员网页启动真实压测并取消", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "性能压测", exact: true }).click();
  await page.getByLabel("并发用户").fill("1");
  await page.getByLabel("持续时间（秒）").fill("30");
  await page.getByRole("button", { name: "开始压测 →" }).click();
  const count = page
    .locator(".stat")
    .filter({ hasText: "累计请求" })
    .locator("strong");
  await expect
    .poll(async () => Number((await count.innerText()).replaceAll(",", "")))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "停止本次压测", exact: true }).click();
  await expect(
    page
      .locator("section")
      .filter({
        has: page.getByRole("heading", { name: "吞吐变化", exact: true }),
      })
      .getByText("已取消", { exact: true }),
  ).toBeVisible();
});
