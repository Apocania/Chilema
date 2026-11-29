import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
export const root = fileURLToPath(new URL("../", import.meta.url));
export const runtime = path.join(root, ".runtime", "control");
fs.mkdirSync(runtime, { recursive: true });
export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export const env = { ...process.env };
const dotenv = path.join(root, ".env");
if (fs.existsSync(dotenv))
  for (const line of fs.readFileSync(dotenv, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match && !Object.hasOwn(env, match[1]))
      env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
export const settingsFile = path.join(runtime, "settings.json");
export const settings = readJson(settingsFile) ?? {
  controlToken: randomBytes(32).toString("hex"),
  ownerToken: randomBytes(32).toString("hex"),
  authSecret: randomBytes(32).toString("hex"),
};
if (!fs.existsSync(settingsFile)) writeJson(settingsFile, settings);
export const urls = {
  admin: "http://127.0.0.1:4180",
  dev: "http://127.0.0.1:5173",
  lab: "http://127.0.0.1:5174",
  devApi: "http://127.0.0.1:8080",
  labApi: "http://127.0.0.1:18080",
  proxy: "http://127.0.0.1:18081",
};
export const digest = (v) => createHash("sha256").update(v).digest("hex");
export const buildId = () =>
  digest(
    [
      "backend/src/main",
      "backend/pom.xml",
      "frontend/src",
      "frontend/package.json",
      "frontend/pnpm-lock.yaml",
      "frontend/vite.config.ts",
      "control",
      "compose.yaml",
      "compose.lab.yaml",
    ]
      .flatMap((dir) => {
        const walk = (p) =>
          fs
            .readdirSync(p, { withFileTypes: true })
            .flatMap((e) =>
              e.isDirectory()
                ? walk(path.join(p, e.name))
                : e.name.endsWith(".jpg")
                  ? []
                  : [fs.readFileSync(path.join(p, e.name))],
            );
        const target = path.join(root, dir);
        return fs.statSync(target).isDirectory()
          ? walk(target)
          : [fs.readFileSync(target)];
      })
      .map((b) => digest(b))
      .join("|"),
  ).slice(0, 16);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(fn, timeout = 90000) {
  const end = Date.now() + timeout;
  let error;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) {
      error = e;
    }
    await sleep(500);
  }
  throw new Error("等待超时" + (error ? ": " + error.message : ""));
}
export async function lab(pathname, body, base = urls.labApi) {
  const r = await fetch(base + "/internal/lab" + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Lab-Control": settings.controlToken,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.message ?? `Lab HTTP ${r.status}`);
  return data;
}
export function publicFixture(f) {
  return { ...f, actors: f.actors.map(({ sessionCookie, ...a }) => a) };
}
