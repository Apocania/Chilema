import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { root, runtime, settings, urls, until } from "./config.mjs";
const action = process.argv[2] ?? "start";
const owner = async (method, pathname) => {
  const r = await fetch(urls.admin + "/__owner/" + pathname, {
    method,
    headers: { "X-Owner-Token": settings.ownerToken },
    signal: AbortSignal.timeout(30000),
  });
  const value = await r.json();
  if (!r.ok) throw new Error(value.message);
  return value;
};
try {
  if (action === "logs") {
    const file = path.join(runtime, "manager.log");
    console.log(
      fs.existsSync(file)
        ? fs.readFileSync(file, "utf8").split("\n").slice(-100).join("\n")
        : "尚未启动",
    );
  } else if (action === "status")
    console.log(JSON.stringify(await owner("GET", "status"), null, 2));
  else if (action === "stop")
    console.log(
      await owner(
        "POST",
        "stop" +
          (process.argv.includes("--with-infrastructure") ? "?infra=1" : ""),
      ),
    );
  else if (action === "start") {
    let existing = false;
    try {
      await owner("GET", "status");
      existing = true;
    } catch {}
    if (existing) {
      console.log("启动管理器已经运行：" + urls.admin);
      await owner("POST", "start");
    } else if (process.argv.includes("--background")) {
      const log = fs.openSync(path.join(runtime, "launcher.log"), "a");
      const child = spawn(
        process.execPath,
        [
          path.join(root, "control", "server.mjs"),
          ...(process.argv.includes("--no-open") ? ["--no-open"] : []),
        ],
        {
          cwd: root,
          detached: true,
          windowsHide: true,
          stdio: ["ignore", log, log],
        },
      );
      child.unref();
      fs.closeSync(log);
      await until(async () => {
        try {
          return await owner("GET", "status");
        } catch {
          return false;
        }
      }, 20000);
      console.log(
        "后台管理器已启动：" + urls.admin + "；应用就绪后可访问 " + urls.dev,
      );
    } else {
      const { main } = await import("./server.mjs");
      await main({ open: !process.argv.includes("--no-open") });
    }
  } else throw new Error("支持 start / stop / status / logs");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
