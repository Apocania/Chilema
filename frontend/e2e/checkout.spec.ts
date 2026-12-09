import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

async function newTestUser() {
  if (process.env.LAB_API_BASE && process.env.LAB_CONTROL_TOKEN) {
    const response = await fetch(
      process.env.LAB_API_BASE + "/internal/lab/actor",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Lab-Control": process.env.LAB_CONTROL_TOKEN,
        },
        body: JSON.stringify({
          password: process.env.DEMO_PASSWORD ?? "chilema123",
        }),
      },
    );
    if (!response.ok)
      throw new Error("Cannot prepare isolated browser test user");
    return (await response.json()).username as string;
  }
  const username = `e2e-${test.info().project.name}-${randomUUID().slice(0, 8)}`;
  // Seed only an isolated account. All tested business actions still go through the real UI/API.
  execFileSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "mysql",
      "sh",
      "-c",
      'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --user="$MYSQL_USER" --database="$MYSQL_DATABASE" --default-character-set=utf8mb4',
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      input: `START TRANSACTION;
      INSERT INTO users(username,display_name,password_hash) SELECT '${username}','Browser test',password_hash FROM users WHERE username='demo';
      SET @test_user=LAST_INSERT_ID();
      INSERT INTO carts(user_id) VALUES(@test_user);
      INSERT INTO addresses(user_id,is_default,label,recipient,detail) VALUES(@test_user,TRUE,'test','Test','Local simulated address');
      INSERT INTO wallet_accounts VALUES(@test_user,50000);
      INSERT INTO wallet_ledger(user_id,business_type,business_id,amount,balance_after) VALUES(@test_user,'OPENING','opening',50000,50000);
      COMMIT;`,
      encoding: "utf8",
      timeout: 20000,
    },
  );
  return username;
}

test("真实 API：选餐、领券、付款、接单前退款与余额恢复", async ({
  page,
  request,
}) => {
  // This suite requires the real Compose stack. It never intercepts or fabricates API responses.
  await page.goto("/");
  await page
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .click();
  const login = page.getByRole("dialog", { name: "欢迎来，好好吃饭。" });
  await login
    .getByRole("textbox", { name: "账号", exact: true })
    .fill(await newTestUser());
  await login
    .getByRole("textbox", { name: "密码", exact: true })
    .fill(process.env.DEMO_PASSWORD ?? "chilema123");
  await login.getByRole("button", { name: "开始点餐", exact: true }).click();
  await expect(login).toBeHidden();
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: /我的钱包/ }).click();
  await expect(page.locator(".wallet-card h2")).toHaveText(/^¥/);
  const initialBalance = await page.locator(".wallet-card h2").innerText();
  await page.getByRole("button", { name: "吃了吗首页", exact: true }).click();
  await page
    .getByRole("link", { name: /一碗好饭/ })
    .first()
    .click();
  await page
    .getByRole("button", { name: "选择照烧鸡腿饭", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "选一份喜欢的" })
    .getByRole("button", { name: "加入购物车", exact: true })
    .click();
  await page.getByRole("button", { name: "去结算", exact: true }).click();
  const checkout = page.getByRole("region", { name: "确认这一餐" });
  await expect
    .poll(
      async () =>
        (await checkout.getByRole("button", { name: /领券/ }).count()) +
        (await checkout
          .locator("#coupon option")
          .filter({ hasText: "好饭新客券" })
          .count()),
    )
    .toBeGreaterThan(0);
  const claim = checkout.getByRole("button", { name: /领券/ });
  if (await claim.count()) await claim.click();
  await checkout
    .getByLabel("优惠券", { exact: true })
    .selectOption({ label: "好饭新客券 · 满 ¥20 减 ¥4" });
  await expect(checkout.locator(".fees .total")).toContainText("¥23");
  await checkout.getByRole("button", { name: "提交订单", exact: true }).click();
  const order = page.getByRole("region", { name: "订单详情" });
  await expect(order.getByText("等待付款", { exact: true })).toBeVisible();
  await order.getByRole("button", { name: /钱包支付/ }).click();
  await expect(order.getByText("已通过钱包余额支付")).toBeVisible();
  await order
    .getByRole("button", { name: "取消订单并退款", exact: true })
    .click();
  await expect(order.getByText("已退款", { exact: true })).toBeVisible();
  await order.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: /我的钱包/ }).click();
  await expect(page.locator(".wallet-card h2")).toHaveText(initialBalance);
  await expect(page.locator(".ledger-list")).toContainText("订单退款");
  await page.goto("/orders");
  await page.getByRole("button", { name: "快速预览" }).first().click();
  const preview = page.getByRole("dialog", { name: "订单预览" });
  await expect(preview).toContainText("照烧鸡腿饭");
  await expect(preview).toContainText("已退款");
  await preview.getByRole("button", { name: "关闭" }).click();
  await page.getByRole("button", { name: "再来一单" }).first().click();
  await expect(page).toHaveURL(/\/store\/1$/);
  await page.getByRole("button", { name: "打开购物车" }).click();
  await expect(page.getByRole("dialog", { name: "我的购物车" })).toContainText(
    "照烧鸡腿饭",
  );
  const noLogin = await request.get("/api/v1/orders");
  expect(noLogin.status()).toBe(401);
});

test("移动与桌面首页没有横向溢出，关闭的商品无法加购", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "今日好饭", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "选择原味司康", exact: true }),
  ).toBeDisabled();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await page.goto("/store/1");
  const category = page
    .locator(".category-rail")
    .getByRole("button", { name: "汤品" });
  await category.click();
  await expect(
    page.getByRole("heading", { name: "汤品", exact: true }),
  ).toBeInViewport();
  await expect(category).toHaveAttribute("aria-current", "true");
});

test("内置面馆付款后等待商家接单，可在接单前退款", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "登录 / 开始点餐", exact: true })
    .click();
  const login = page.getByRole("dialog", { name: "欢迎来，好好吃饭。" });
  await login
    .getByRole("textbox", { name: "账号", exact: true })
    .fill(await newTestUser());
  await login
    .getByRole("textbox", { name: "密码", exact: true })
    .fill(process.env.DEMO_PASSWORD ?? "chilema123");
  await login.getByRole("button", { name: "开始点餐", exact: true }).click();
  await expect(login).toBeHidden();
  await page
    .getByRole("link", { name: /巷口面馆/ })
    .first()
    .click();
  await page
    .getByRole("button", { name: "选择番茄鸡蛋面", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "选一份喜欢的" })
    .getByRole("button", { name: "加入购物车", exact: true })
    .click();
  await page.getByRole("button", { name: "去结算", exact: true }).click();
  await page
    .getByRole("region", { name: "确认这一餐" })
    .getByRole("button", { name: "提交订单", exact: true })
    .click();
  const order = page.getByRole("region", { name: "订单详情" });
  await order.getByRole("button", { name: /钱包支付/ }).click();
  await expect(order.locator(".status")).toHaveText("等待店铺接单");
  await expect(order).toContainText("由门店出餐，骑手交接配送");
  await order.getByRole("button", { name: "取消订单并退款" }).click();
  await expect(order.locator(".status")).toHaveText("已退款");
});

test("地址簿：添加、编辑、切换默认、删除与最后一条保护", async ({ page }) => {
  await page.goto("/account?tab=addresses");
  const login = page.getByRole("dialog", { name: "欢迎来，好好吃饭。" });
  await login
    .getByRole("textbox", { name: "账号", exact: true })
    .fill(await newTestUser());
  await login
    .getByRole("textbox", { name: "密码", exact: true })
    .fill(process.env.DEMO_PASSWORD ?? "chilema123");
  await login.getByRole("button", { name: "开始点餐", exact: true }).click();
  await page.getByRole("button", { name: "新增地址" }).click();
  const form = page.getByRole("dialog", { name: "新增地址" });
  await form.getByLabel("地址标签").fill("公司");
  await form.getByLabel("收件人").fill("地址验收");
  await form.getByLabel("详细地址").fill("梧桐路 8 号");
  await form.getByRole("button", { name: "保存地址" }).click();
  const card = page.getByRole("article").filter({ hasText: "地址验收" });
  await card.getByRole("button", { name: "设为默认" }).click();
  await expect(card.locator("em")).toHaveText("默认");
  await card.getByRole("button", { name: "编辑" }).click();
  const edit = page.getByRole("dialog", { name: "编辑地址" });
  await edit.getByLabel("详细地址").fill("梧桐路 8 号二楼");
  await edit.getByRole("button", { name: "保存地址" }).click();
  await expect(card).toContainText("二楼");
  await page.reload();
  await expect(card.locator("em")).toHaveText("默认");
  await card.getByRole("button", { name: "删除" }).click();
  await page
    .getByRole("alertdialog", { name: "删除收货地址" })
    .getByRole("button", { name: "确认", exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await expect(page.locator(".address-row em")).toHaveText("默认");
  await page
    .locator(".address-row")
    .getByRole("button", { name: "删除" })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "请至少保留一个收货地址",
  );
});
