import { randomUUID } from "node:crypto";
import { urls, agentIdentity } from "./config.mjs";

const pending = new Map();
function normalizedUrl(value) {
  const text = String(value ?? "")
    .trim()
    .replace(/\/+$/, "");
  const url = new URL(text);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /\s/.test(text) ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error("远程模型必须使用 HTTPS，HTTP 仅允许本机回环地址");
  return text;
}

// The Node process only handles the submission transiently. It keeps no credential cache.
export async function modelSettings(target, method, input, test = false) {
  const previous =
    method === "PUT"
      ? (pending.get(target) ?? Promise.resolve())
      : Promise.resolve();
  let release;
  const lock = new Promise((resolve) => {
    release = resolve;
  });
  if (method === "PUT") pending.set(target, lock);
  await previous;
  const identity = agentIdentity(target);
  const api = urls[target + "Api"] + "/internal/agent-admin/model-settings";
  const agent = `http://127.0.0.1:${target === "lab" ? 18101 : 18100}`;
  const call = async (url, method, body, credential = false) => {
    const response = await fetch(url, {
      method,
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-Agent-Admin": identity.adminToken,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(test ? 255000 : 15000),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      result = { message: "服务响应无效" };
    }
    // Never return an arbitrary credential-service response body to a browser.
    return {
      status: response.status,
      body: credential ? { hasKey: result.hasKey === true } : result,
    };
  };
  try {
    if (method === "GET" || test)
      return await call(api + (test ? "/test" : ""), method);
    let baseUrl;
    try {
      baseUrl = normalizedUrl(input.baseUrl);
    } catch {
      return {
        status: 400,
        body: {
          message: "远程模型必须使用 HTTPS；地址不得含凭据、查询参数或片段",
        },
      };
    }
    const current = await call(api, "GET");
    if (current.status !== 200) return current;
    const newKey =
      typeof input.apiKey === "string" && input.apiKey.trim().length > 0;
    if (newKey && input.clearApiKey)
      return {
        status: 400,
        body: { message: "输入新 Key 与清除 Key 不能同时选择" },
      };
    if (
      !newKey &&
      !input.clearApiKey &&
      current.body.credentialRef &&
      baseUrl !== current.body.baseUrl
    )
      return {
        status: 409,
        body: { message: "模型地址发生变化，请重新输入 Key 或明确清除旧 Key" },
      };
    const credentialRef = newKey
      ? randomUUID()
      : input.clearApiKey
        ? ""
        : (current.body.credentialRef ?? "");
    // This allowlist is the entire metadata contract accepted by Java.
    const metadata = Object.fromEntries(
      [
        "enabled",
        "protocol",
        "model",
        "requestTimeout",
        "maxOutputTokens",
        "maxTurns",
        "maxTools",
        "taskTimeout",
      ].map((name) => [name, input[name]]),
    );
    const saved = await call(api, "PUT", {
      ...metadata,
      baseUrl,
      credentialRef,
    });
    if (saved.status !== 200) return saved;
    if (newKey) {
      const result = await call(
        agent + "/internal/credentials",
        "PUT",
        { credentialRef, baseUrl, apiKey: input.apiKey },
        true,
      );
      if (result.status !== 200)
        return {
          status: 503,
          body: {
            message:
              "本次运行的 Key 未能设置，请重新输入；Key 没有保存到数据库",
          },
        };
    } else if (input.clearApiKey) {
      const result = await call(
        agent + "/internal/credentials/clear",
        "POST",
        {},
        true,
      );
      if (result.status !== 200)
        return {
          status: 503,
          body: { message: "Agent 清理暂未完成，请停止应用以释放运行中的 Key" },
        };
    }
    return await call(api, "GET");
  } finally {
    if (input) delete input.apiKey;
    release();
    if (pending.get(target) === lock) pending.delete(target);
  }
}
