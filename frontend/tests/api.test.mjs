import { test } from "node:test";
import assert from "node:assert/strict";

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
}

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const csrf = () => json({ token: "test-csrf", headerName: "X-XSRF-TOKEN" });
const broken = () => new Response('{"id":', { status: 200 });
const missing = () => json({ code: "OPERATION_UNKNOWN" }, 404);
const input = { quoteId: "quote-one", cartVersion: 4 };

test("login refreshes CSRF before subsequent concurrent mutations", async (t) => {
  const { api, calls } = await client(t, [
    csrf(),
    json({ id: 1, username: "demo" }),
    json({ token: "after-login", headerName: "X-XSRF-TOKEN" }),
    json({ version: 1 }),
    json({ quoteId: "fresh" }),
  ]);
  await api("/auth/sessions", { method: "POST", body: "{}" });
  await Promise.all([
    api("/cart", { method: "PATCH", body: "{}" }),
    api("/quotes", { method: "POST", body: "{}" }),
  ]);
  assert.equal(calls.filter((c) => c.url.endsWith("/auth/csrf")).length, 2);
  assert.ok(
    calls
      .slice(-2)
      .every((c) => c.headers.get("X-XSRF-TOKEN") === "after-login"),
  );
});

async function client(t, responses) {
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    value: storage(),
    configurable: true,
  });
  t.after(() => {
    if (originalStorage)
      Object.defineProperty(globalThis, "sessionStorage", originalStorage);
    else delete globalThis.sessionStorage;
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({
      url: String(url),
      method: options.method ?? "GET",
      headers: new Headers(options.headers),
      body: options.body,
      signal: options.signal,
    });
    const next = responses.shift();
    assert.ok(next, `Unexpected request: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  });
  const api = await import(`../.api-tests/api.js?case=${crypto.randomUUID()}`);
  return { ...api, calls };
}

test("truncated successful mutation queries its existing operation before reporting a result", async (t) => {
  const c = await client(t, [
    csrf(),
    broken(),
    json({ id: "committed-order", paymentState: "PENDING" }),
  ]);
  const order = await c.transaction(
    7,
    "PLACE_ORDER",
    "/orders",
    "quote-one",
    input,
  );
  assert.equal(order.id, "committed-order");
  assert.deepEqual(
    c.calls.map((r) => r.method),
    ["GET", "POST", "GET"],
  );
  assert.equal(
    c.calls[2].url,
    `/api/v1/operations/PLACE_ORDER/by-key/${c.calls[1].headers.get("Idempotency-Key")}`,
  );
  assert.equal(c.pendingOperation(), null);
});

test("an unknown result retains the original request and prevents a different transaction", async (t) => {
  const c = await client(t, [csrf(), broken(), missing()]);
  await assert.rejects(
    c.transaction(7, "PLACE_ORDER", "/orders", "quote-one", input),
    (e) => e instanceof c.ApiError && e.uncertain,
  );
  assert.deepEqual(c.pendingOperation().body, input);
  assert.equal(
    c.pendingOperation().key,
    c.calls[1].headers.get("Idempotency-Key"),
  );
  await assert.rejects(
    c.transaction(7, "PAY_ORDER", "/orders/other/payments", "other"),
    (e) => e.code === "RESOLVE_PREVIOUS_OPERATION",
  );
  assert.equal(c.calls.length, 3);
});

test("recovery queries first, then retries the exact original payload and key if still unknown", async (t) => {
  const c = await client(t, [
    csrf(),
    broken(),
    missing(),
    missing(),
    json({ id: "same-order", paymentState: "PENDING" }),
  ]);
  await assert.rejects(
    c.transaction(7, "PLACE_ORDER", "/orders", "quote-one", input),
  );
  const order = await c.recoverOperation(c.pendingOperation());
  assert.equal(order.id, "same-order");
  assert.equal(c.calls[3].method, "GET");
  assert.equal(c.calls[4].method, "POST");
  assert.equal(c.calls[4].body, c.calls[1].body);
  assert.equal(
    c.calls[4].headers.get("Idempotency-Key"),
    c.calls[1].headers.get("Idempotency-Key"),
  );
  assert.equal(c.pendingOperation(), null);
});

test("a definitive business rejection clears recovery without creating another order", async (t) => {
  const c = await client(t, [
    csrf(),
    json({ code: "QUOTE_EXPIRED", message: "报价已过期" }, 409),
  ]);
  await assert.rejects(
    c.transaction(7, "PLACE_ORDER", "/orders", "quote-one", input),
    (e) => e.code === "QUOTE_EXPIRED" && !e.uncertain,
  );
  assert.equal(c.pendingOperation(), null);
  assert.equal(c.calls.length, 2);
});

test("response body stream failure after a successful header remains an uncertain payment", async (t) => {
  const failedBody = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(
          new TypeError("connection interrupted during body transfer"),
        );
      },
    }),
    { status: 200 },
  );
  const c = await client(t, [csrf(), failedBody, missing()]);
  await assert.rejects(
    c.transaction(7, "PAY_ORDER", "/orders/one/payments", "one"),
    (e) => e.uncertain && e.code === "RESULT_UNKNOWN",
  );
  assert.equal(c.pendingOperation().operation, "PAY_ORDER");
});

test("invalid CSRF bootstrap cannot send a mutation or leave a fictitious pending transaction", async (t) => {
  const c = await client(t, [json({ token: null })]);
  await assert.rejects(
    c.transaction(7, "PLACE_ORDER", "/orders", "quote-one", input),
    (e) => e.code === "CONNECTION_FAILED" && !e.uncertain,
  );
  assert.equal(c.calls.length, 1);
  assert.ok(c.calls[0].signal instanceof AbortSignal);
  assert.equal(c.pendingOperation(), null);
});

test("a malformed read-only response is retryable reading, not an uncertain financial mutation", async (t) => {
  const c = await client(t, [broken()]);
  await assert.rejects(
    c.api("/wallet"),
    (e) => e instanceof c.ApiError && !e.uncertain,
  );
  assert.equal(c.pendingOperation(), null);
});

test("valid JSON without an order result must not clear the pending transaction", async (t) => {
  const c = await client(t, [csrf(), json({ ok: true }), missing()]);
  await assert.rejects(
    c.transaction(7, "PLACE_ORDER", "/orders", "quote-one", input),
    (e) => e.code === "RESULT_UNKNOWN" && e.uncertain,
  );
  assert.equal(c.pendingOperation().subject, "quote-one");
});

test("an incomplete lookup result cannot falsely resolve a previous payment", async (t) => {
  const c = await client(t, [csrf(), broken(), missing(), json({ id: "one" })]);
  await assert.rejects(
    c.transaction(7, "PAY_ORDER", "/orders/one/payments", "one"),
  );
  await assert.rejects(
    c.recoverOperation(c.pendingOperation()),
    (e) => e.uncertain,
  );
  assert.equal(c.pendingOperation().operation, "PAY_ORDER");
  assert.equal(c.calls.length, 4);
});
