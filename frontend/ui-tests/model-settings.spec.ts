import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

test("管理员可保存模型参数，Key不回显，并验证已保存配置", async ({ page }) => {
  let saved: any = {
    revision: 0,
    enabled: false,
    protocol: "chat_completions",
    baseUrl: "https://provider.invalid/v1",
    model: "",
    hasKey: false,
    requestTimeout: 45,
    maxOutputTokens: 2048,
    maxTurns: 8,
    maxTools: 16,
    taskTimeout: 120,
  };
  let tested = false;
  let rejectNextSave = true;
  await page.route("http://admin.test/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (!path.startsWith("/admin-api/"))
      return route.fulfill({
        path: fileURLToPath(
          new URL(
            `../../control/public/${path === "/" ? "index.html" : path.slice(1)}`,
            import.meta.url,
          ),
        ),
      });
    let response: any = {};
    if (path === "/admin-api/session")
      response = { user: { username: "admin" }, csrfToken: "fixture-csrf" };
    else if (path === "/admin-api/environment")
      response = {
        manager: { status: "RUNNING" },
        states: {},
        queues: [],
        services: [],
      };
    else if (path === "/admin-api/runs" || path === "/admin-api/scenarios")
      response = [];
    else if (path === "/admin-api/logs") response = { lines: [] };
    else if (path === "/admin-api/model-settings/test") {
      tested = true;
      saved.testOk = true;
      saved.testSummary = "认证、工具调用、工具结果回传均通过";
      response = { ok: true, message: saved.testSummary };
    } else if (path === "/admin-api/model-settings") {
      if (request.method() === "PUT") {
        const body = request.postDataJSON();
        if (rejectNextSave) {
          rejectNextSave = false;
          return route.fulfill({status:503,json:{message:"暂时无法设置本次运行的 Key"}});
        }
        expect(body.apiKey).toBe("ui-only-test-key");
        expect(body.enabled).toBe(true);
        expect(body.maxTurns).toBe(8);
        const { apiKey, clearApiKey, ...publicSettings } = body;
        saved = { ...publicSettings, revision: 1, hasKey: true };
      }
      response = saved;
    }
    return route.fulfill({ json: response });
  });
  await page.goto("http://admin.test/");
  await page.getByRole("button", { name: "模型 Settings" }).click();
  await page.getByLabel("模型名称", { exact: true }).fill("configured-model");
  await page.getByLabel("API Key", { exact: true }).fill("ui-only-test-key");
  await page.getByLabel("启用用户 Agent").check();
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");
  await expect(page.locator("#notice")).toContainText("暂时无法设置本次运行的 Key");
  await page.getByLabel("API Key", {exact:true}).fill("ui-only-test-key");
  await page.getByRole("button", {name:"保存配置",exact:true}).click();
  await expect(page.getByLabel("API Key", {exact:true})).toHaveValue("");
  await page
    .getByRole("button", { name: "测试已保存配置", exact: true })
    .click();
  await expect(page.locator(".content")).toContainText(
    "认证、工具调用、工具结果回传均通过",
  );
  expect(tested).toBe(true);
});
