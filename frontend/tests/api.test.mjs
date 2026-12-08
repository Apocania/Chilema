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

test("switching accounts preserves the original user's uncertain payment without replaying it for the next user", async (t) => {
  const c = await client(t, [
    csrf(),
    broken(),
    missing(),
    json({ id: "original-order", paymentState: "PAID" }),
  ]);
  await assert.rejects(
    c.transaction(7, "PAY_ORDER", "/orders/original/payments", "original"),
  );
  const original = c.pendingOperation();
  c.resetIdentityRequests(8);
  assert.equal(c.pendingOperation(), null);
  assert.deepEqual(c.pendingOperation(7), original);
  await assert.rejects(
    c.recoverOperation(original),
    (e) => e.code === "AUTH_CHANGED",
  );
  assert.equal(c.calls.length, 3);
  c.resetIdentityRequests(7);
  assert.equal(
    (await c.recoverOperation(c.pendingOperation())).id,
    "original-order",
  );
  assert.equal(c.pendingOperation(), null);
});

test("a delayed error body from the previous identity cannot become a recovery retry under the next identity", async (t) => {
  let release;
  const stream = new ReadableStream({
    start(controller) {
      release = () => {
        controller.enqueue(
          new TextEncoder().encode('{"code":"OPERATION_UNKNOWN"}'),
        );
        controller.close();
      };
    },
  });
  const c = await client(t, [new Response(stream, { status: 404 })]);
  c.resetIdentityRequests(7);
  const pending = c.api("/operations/PAY_ORDER/by-key/old-key");
  await new Promise((resolve) => setTimeout(resolve, 0));
  c.resetIdentityRequests(8);
  release();
  await assert.rejects(pending, (e) => e.code === "AUTH_CHANGED");
  assert.equal(c.calls.length, 1);
});

test("registration rotates the cached CSRF token before a newly registered user's first mutation", async (t) => {
  const c = await client(t, [
    csrf(),
    json({ id: 7 }, 201),
    json({ token: "registered-csrf", headerName: "X-XSRF-TOKEN" }),
    json({ version: 1 }),
  ]);
  await c.api("/auth/registrations", { method: "POST", body: "{}" });
  await c.api("/cart", { method: "PATCH", body: "{}" });
  assert.equal(c.calls.at(-1).headers.get("X-XSRF-TOKEN"), "registered-csrf");
});

test("switching identity during an incomplete successful authentication body prevents recovery as the next user", async (t) => {
  let interrupt;
  const body = new ReadableStream({
    start(controller) {
      interrupt = () => controller.error(new TypeError("body interrupted"));
    },
  });
  const c = await client(t, [csrf(), new Response(body, { status: 201 })]);
  c.resetIdentityRequests(7);
  const pending = c.api("/me/merchant-onboarding", {
    method: "POST",
    body: "{}",
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  c.resetIdentityRequests(8);
  interrupt();
  await assert.rejects(pending, (e) => e.code === "AUTH_CHANGED");
  assert.equal(c.calls.length, 2);
});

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

test("rider handoff recovery verifies the original account and receipt before clearing the pending action", async (t) => {
  const cmd = {
    userId: 7,
    taskId: "task-one",
    version: 3,
    action: "pickup",
    key: "original-pickup",
  };
  const receipt = {
    taskId: cmd.taskId,
    action: "PICKUP",
    resultingVersion: 4,
    resultingState: "PICKED_UP",
  };
  const c = await client(t, [
    csrf(),
    broken(),
    json({ ...receipt, taskId: "different" }),
    json(receipt),
  ]);
  c.resetIdentityRequests(7);
  await assert.rejects(c.submitRiderAction(cmd));
  assert.deepEqual(c.pendingRiderAction(7), cmd);
  c.resetIdentityRequests(8);
  assert.equal(c.pendingRiderAction(8), null);
  await assert.rejects(
    c.submitRiderAction(cmd, true),
    (e) => e.code === "AUTH_CHANGED",
  );
  assert.equal(c.calls.length, 2);
  c.resetIdentityRequests(7);
  await assert.rejects(
    c.submitRiderAction(cmd, true),
    (e) => e.code === "RESULT_UNKNOWN",
  );
  assert.deepEqual(c.pendingRiderAction(7), cmd);
  assert.deepEqual(await c.submitRiderAction(cmd, true), receipt);
  assert.ok(
    c.calls
      .at(-1)
      .url.endsWith("/operations/RIDER_PICKUP/by-key/original-pickup"),
  );
  assert.equal(c.pendingRiderAction(7), null);
});

test("unknown rider receipt retries exactly the original handoff", async (t) => {
  const cmd = {
    userId: 4,
    taskId: "task-two",
    version: 5,
    action: "release",
    note: "临时离开",
    key: "release-key",
  };
  const receipt = {
    taskId: cmd.taskId,
    action: "RELEASE",
    resultingVersion: 6,
    resultingState: "OPEN",
  };
  const c = await client(t, [csrf(), broken(), missing(), json(receipt)]);
  c.resetIdentityRequests(4);
  await assert.rejects(c.submitRiderAction(cmd));
  assert.deepEqual(await c.submitRiderAction(cmd, true), receipt);
  assert.equal(c.calls[1].body, c.calls[3].body);
  assert.equal(c.calls[3].headers.get("Idempotency-Key"), cmd.key);
});
