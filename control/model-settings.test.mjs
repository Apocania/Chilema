import test from "node:test";
import assert from "node:assert/strict";
import { modelSettings } from "./model-settings.mjs";
import { runtimeEnvironment } from "./config.mjs";

test("provider key goes only to the Agent; Java gets metadata; changing host cannot reuse it", async () => {
  const original = globalThis.fetch;
  const marker = "transient-contract-key";
  let state = {
    revision: 1,
    baseUrl: "https://provider.invalid/v1",
    credentialRef: "old-reference",
    hasKey: true,
  };
  let keyRequests = 0;
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    if (url.includes("/internal/agent-admin/")) {
      assert.ok(!options.body?.includes(marker));
      assert.ok(!Object.hasOwn(body ?? {}, "apiKey"));
      if (options.method === "PUT")
        state = { ...body, revision: 2, hasKey: false };
      return Response.json(state);
    }
    assert.ok(url.endsWith("/internal/credentials"));
    assert.equal(body.apiKey, marker);
    assert.equal(body.credentialRef, state.credentialRef);
    keyRequests++;
    state.hasKey = true;
    return Response.json({ hasKey: true });
  };
  const input = {
    enabled: true,
    protocol: "responses",
    baseUrl: state.baseUrl,
    model: "model",
    apiKey: marker,
    clearApiKey: false,
    requestTimeout: 10,
    maxOutputTokens: 1024,
    maxTurns: 8,
    maxTools: 16,
    taskTimeout: 120,
  };
  try {
    const result = await modelSettings("lab", "PUT", input);
    assert.equal(result.status, 200);
    assert.equal(keyRequests, 1);
    assert.ok(!JSON.stringify(result).includes(marker));
    assert.ok(!Object.hasOwn(input, "apiKey"));
    const change = await modelSettings("lab", "PUT", {
      ...input,
      baseUrl: "https://another.invalid/v1",
    });
    assert.equal(change.status, 409);
    assert.equal(keyRequests, 1);
    const http = await modelSettings("lab", "PUT", {
      ...input,
      baseUrl: "http://remote.invalid/v1",
      apiKey: marker,
    });
    assert.equal(http.status, 400);
    assert.equal(keyRequests, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("Vite/build processes cannot inherit provider or service credentials", () => {
  const previous = { ...process.env };
  try {
    process.env.MODEL_API_KEY = "transient-contract-key";
    process.env.AGENT_ADMIN_TOKEN = "admin-contract-token";
    process.env.AGENT_WORKER_TOKEN = "worker-contract-token";
    process.env.AGENT_ENCRYPTION_KEY = "obsolete-master";
    const child = runtimeEnvironment({ VITE_PORT: "5174" });
    for (const name of [
      "MODEL_API_KEY",
      "AGENT_ADMIN_TOKEN",
      "AGENT_WORKER_TOKEN",
      "AGENT_ENCRYPTION_KEY",
    ])
      assert.ok(!Object.hasOwn(child, name));
    assert.equal(child.VITE_PORT, "5174");
    assert.equal(
      runtimeEnvironment({ AGENT_WORKER_TOKEN: "explicit-worker" })
        .AGENT_WORKER_TOKEN,
      "explicit-worker",
    );
  } finally {
    for (const name of Object.keys(process.env))
      if (!Object.hasOwn(previous, name)) delete process.env[name];
    Object.assign(process.env, previous);
  }
});
