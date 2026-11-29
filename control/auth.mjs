import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHmac,
} from "node:crypto";
import path from "node:path";
import {
  runtime,
  env,
  settings,
  readJson,
  writeJson,
  digest,
} from "./config.mjs";
const file = path.join(runtime, "administrator.json");
let record = readJson(file);
if (!record) {
  const salt = randomBytes(16).toString("hex");
  record = {
    username: "admin",
    salt,
    passwordHash: scryptSync(
      env.LAB_ADMIN_PASSWORD ?? "chilema-admin123",
      salt,
      32,
    ).toString("hex"),
  };
  writeJson(file, record);
}
const sessionsFile = path.join(runtime, "admin-sessions.json");
const sessions = readJson(sessionsFile, {});
const attempts = new Map();
export const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie ?? "")
      .split(";")
      .filter((s) => s.includes("="))
      .map((s) => {
        const i = s.indexOf("=");
        return [s.slice(0, i).trim(), s.slice(i + 1)];
      }),
  );
const sign = (value) =>
  createHmac("sha256", settings.authSecret).update(value).digest("hex");
export function csrf(req, res) {
  let value = cookies(req).CHILEMA_ADMIN_CSRF;
  if (
    !value ||
    value.split(".").length !== 2 ||
    sign(value.split(".")[0]) !== value.split(".")[1]
  ) {
    const nonce = randomBytes(24).toString("hex");
    value = nonce + "." + sign(nonce);
    res.setHeader(
      "Set-Cookie",
      `CHILEMA_ADMIN_CSRF=${value}; HttpOnly; SameSite=Strict; Path=/admin-api; Max-Age=86400`,
    );
  }
  return value;
}
export function checkCsrf(req) {
  if (
    !["http://127.0.0.1:4180", "http://localhost:4180"].includes(
      req.headers.origin,
    )
  )
    throw Object.assign(new Error("请求来源无效"), { status: 403 });
  const value = cookies(req).CHILEMA_ADMIN_CSRF;
  if (
    !value ||
    value !== req.headers["x-control-csrf"] ||
    sign(value.split(".")[0]) !== value.split(".")[1]
  )
    throw Object.assign(new Error("请求验证失败，请重新登录或刷新"), {
      status: 403,
    });
}
export function user(req) {
  const key = digest(cookies(req).CHILEMA_ADMIN_SESSION ?? "");
  const session = sessions[key];
  return session && session.expiresAt > Date.now()
    ? { username: record.username, role: "ADMIN" }
    : null;
}
export function requireAdmin(req) {
  const who = user(req);
  if (!who)
    throw Object.assign(new Error("请先使用管理员账号登录"), { status: 401 });
  return who;
}
export function login(req, res, body) {
  const ip = req.socket.remoteAddress;
  let count = attempts.get(ip);
  if (!count || count.start < Date.now() - 60000) {
    count = { start: Date.now(), value: 0 };
    attempts.set(ip, count);
  }
  if (++count.value > 15)
    throw Object.assign(new Error("尝试较多，请一分钟后再试"), { status: 429 });
  const password =
    typeof body.password === "string" && body.password.length <= 100
      ? body.password
      : "";
  if (
    body.username !== record.username ||
    !timingSafeEqual(
      scryptSync(password, record.salt, 32),
      Buffer.from(record.passwordHash, "hex"),
    )
  )
    throw Object.assign(new Error("管理员账号或密码不正确"), { status: 401 });
  const token = randomBytes(32).toString("hex");
  sessions[digest(token)] = { expiresAt: Date.now() + 8 * 3600000 };
  for (const key in sessions)
    if (sessions[key].expiresAt < Date.now()) delete sessions[key];
  writeJson(sessionsFile, sessions);
  res.setHeader(
    "Set-Cookie",
    `CHILEMA_ADMIN_SESSION=${token}; HttpOnly; SameSite=Strict; Path=/admin-api; Max-Age=28800`,
  );
  return { username: record.username, role: "ADMIN" };
}
export function logout(req, res) {
  delete sessions[digest(cookies(req).CHILEMA_ADMIN_SESSION ?? "")];
  writeJson(sessionsFile, sessions);
  res.setHeader(
    "Set-Cookie",
    "CHILEMA_ADMIN_SESSION=; HttpOnly; SameSite=Strict; Path=/admin-api; Max-Age=0",
  );
}
