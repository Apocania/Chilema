import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { write } from "./business-api";

test("店内领券、满减进度、结算报价与跨店确认", async ({ page }) => {
  const suffix = randomUUID().slice(0, 8);
  await write(page.request, "POST", "/auth/registrations", {
    username: "deal_" + suffix,
    displayName: "领券验收",
    password: "catalog-test-password",
  });
  await page.goto("/store/1");
  await page
    .getByRole("button", { name: /一键领券/ })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: /已领 · 结算可用/ }).first(),
  ).toBeDisabled();
  await page.getByRole("button", { name: "选择照烧鸡腿饭" }).click();
  const sku = page.getByRole("dialog", { name: "选一份喜欢的" });
  await sku.getByRole("button", { name: "增加一份" }).click();
  await sku.getByRole("button", { name: "加入购物车" }).click();
  await page.getByRole("button", { name: "打开购物车" }).click();
  const cart = page.getByRole("dialog", { name: "我的购物车" });
  await expect(cart).toContainText("已享满 ¥35 减 ¥5");
  await cart.getByRole("button", { name: "去结算", exact: true }).click();
  await expect(page.locator(".fees .total")).toContainText(
    "¥" + (44 + 4 + 3 - 5 - 4),
  );
  await page.goto("/store/2");
  await page.getByRole("button", { name: "选择彩虹蔬菜沙拉" }).click();
  await page.getByRole("button", { name: "加入购物车" }).click();
  const confirm = page.getByRole("alertdialog", { name: "切换门店购物车" });
  await expect(confirm).toContainText("一碗好饭");
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/v1/cart")).json()).storeId,
    )
    .toBe(1);
  await page.getByRole("button", { name: "加入购物车" }).click();
  await confirm.getByRole("button", { name: "清空并加入" }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/v1/cart")).json()).storeId,
    )
    .toBe(2);
});

test("商家从图库选图、保存自定义封面、图片失败时出现回退", async ({ page }) => {
  const suffix = randomUUID().slice(0, 8);
  const seller = await write(
    page.request,
    "POST",
    "/auth/merchant-registrations",
    {
      username: "photo_" + suffix,
      displayName: "图库验收",
      password: "catalog-test-password",
      storeName: "图片区验收 " + suffix,
      category: "轻食",
      description: "检验店铺封面与餐品图库",
    },
  );
  const store = seller.merchantStoreIds[0],
    base = "/merchant/stores/" + store;
  await write(page.request, "POST", base + "/products", {
    name: "图库测试饭",
    description: "检验点餐展示",
    category: "招牌饭",
    image: "rice",
    active: true,
    skuName: "一份",
    price: 1200,
    onHand: 10,
  });
  await page.goto("/merchant/catalog");
  await page.getByRole("button", { name: "编辑菜品", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑菜品" });
  await edit.getByRole("button", { name: "咖喱饭", exact: true }).click();
  await edit.getByRole("button", { name: /保存/ }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/v1" + base + "/catalog")).json())
          .products[0].image,
    )
    .toBe("curry_rice");
  await page.goto("/merchant/settings");
  await page.getByRole("tab", { name: "自定义图片" }).click();
  await page.route("https://images.example.test/**", (r) => r.abort());
  await page
    .getByLabel("图片 URL", { exact: true })
    .fill("https://images.example.test/store.webp");
  await page.getByRole("button", { name: "保存店铺设置" }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/v1" + base + "/catalog")).json())
          .store.image,
    )
    .toBe("https://images.example.test/store.webp");
  await page.goto("/store/" + store);
  await expect(page.locator(".store-cover .food-fallback")).toBeVisible();
  await expect(page.locator(".dish-photo img")).toHaveAttribute(
    "src",
    "/images/food/preset-curry-rice.webp",
  );
});
