import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { root, runtime, urls, settings, env, buildId } from "./config.mjs";
export async function startChecks(jobs, kind) {
  if (!["quick", "backend", "browser"].includes(kind))
    throw new Error("未知检查类型");
  jobs.requireReady();
  jobs.idle();
  const id = randomUUID(),
    run = {
      id,
      type: "checks",
      title: {
        quick: "客户端测试与构建",
        backend: "Java 真实容器回归",
        browser: "桌面与手机页面回归",
      }[kind],
      status: "RUNNING",
      environment: "本地开发 / 独立测试容器",
      buildId: buildId(),
      createdAt: new Date().toISOString(),
      steps: [],
      assertions: [],
    };
  jobs.runs.set(id, run);
  jobs.active = id;
  jobs.manager.frozen = true;
  jobs.save(run);
  const work = async () => {
    try {
      if (kind === "quick") {
        await jobs.manager.command(process.execPath, ["--run", "test:api"], {
          name: "client-tests",
          cwd: path.join(root, "frontend"),
        });
        jobs.step(run, "客户端恢复测试通过");
        await jobs.manager.command(process.execPath, ["--run", "build"], {
          name: "frontend-build",
          cwd: path.join(root, "frontend"),
        });
        jobs.step(run, "TypeScript 与生产构建通过");
      } else if (kind === "backend") {
        await jobs.manager.maven(["-B", "-ntp", "verify"], "backend-tests");
        await jobs.manager.command(
          process.execPath,
          [path.join(root, "scripts", "assert-integration-tests.mjs")],
          { name: "integration-gate" },
        );
        run.javaResults = fs
          .readdirSync(path.join(root, "backend", "target", "surefire-reports"))
          .filter((n) => n.startsWith("TEST-") && n.endsWith(".xml"))
          .map((n) => {
            const xml = fs.readFileSync(
              path.join(root, "backend", "target", "surefire-reports", n),
              "utf8",
            );
            const attrs = Object.fromEntries(
              [
                ...xml
                  .match(/<testsuite\b([^>]*)>/)[1]
                  .matchAll(/([\w.-]+)="([^"]*)"/g),
              ].map((m) => [m[1], m[2]]),
            );
            return {
              name: attrs.name,
              tests: +attrs.tests,
              failures: +attrs.failures,
              errors: +attrs.errors,
              skipped: +attrs.skipped,
            };
          });
        jobs.step(run, "Java 与真实中间件集成测试通过", run.javaResults);
      } else {
        const output = path.join(runtime, "reports", id, "browser");
        await jobs.manager.command(
          process.execPath,
          [
            path.join(
              root,
              "frontend",
              "node_modules",
              "@playwright",
              "test",
              "cli.js",
            ),
            "test",
            "checkout.spec.ts",
            "rider.spec.ts",
          ],
          {
            name: "browser-tests",
            cwd: path.join(root, "frontend"),
            timeout: 600000,
            extraEnv: {
              E2E_BASE_URL: urls.lab,
              E2E_BROWSER_CHANNEL:
                env.E2E_BROWSER_CHANNEL ??
                (process.platform === "win32" ? "msedge" : ""),
              LAB_API_BASE: urls.labApi,
              LAB_CONTROL_TOKEN: settings.controlToken,
              PLAYWRIGHT_HTML_OUTPUT_DIR: output,
            },
          },
        );
        jobs.step(run, "桌面与手机真实交易回归通过");
        run.browserReport = true;
      }
      jobs.assert(run, "检查进程成功退出", 0, 0);
      run.status = "PASSED";
    } catch (e) {
      run.status = "FAILED";
      run.error = e.message;
      jobs.step(run, "检查失败", e.message);
    } finally {
      run.completedAt = new Date().toISOString();
      jobs.active = null;
      jobs.manager.frozen = false;
      jobs.save(run);
    }
  };
  void work();
  return run;
}
