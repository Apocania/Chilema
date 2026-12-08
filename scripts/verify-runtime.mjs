import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { verifyProxyRecovery } from "./verify-proxy-recovery.mjs";

// Runs against the real local Compose stack. --faults stops/restarts project services.
// Fixtures use a separate account; existing orders, users and volumes are preserved.
const root = fileURLToPath(new URL("..", import.meta.url));
const base = process.env.VERIFY_BASE_URL ?? "http://127.0.0.1:3000";
const faults = process.argv.includes("--faults");
const evidence = {
  startedAt: new Date().toISOString(),
  base,
  faults,
  checks: [],
};
const compose = (...args) =>
  execFileSync("docker", ["compose", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 120000,
  });
const sql = (query) =>
  execFileSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "mysql",
      "sh",
      "-c",
      'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --user="$MYSQL_USER" --database="$MYSQL_DATABASE" --batch --skip-column-names --default-character-set=utf8mb4',
    ],
    { cwd: root, input: query, encoding: "utf8", timeout: 20000 },
  ).trim();
const check = (name, details = {}) => {
  evidence.checks.push({ name, ...details });
  console.log(`PASS ${name}`);
};
async function broker(path, body) {
  const response = await fetch(`http://127.0.0.1:15672/api${path}`, {
    method: body ? "POST" : "GET",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Basic ${Buffer.from(`chilema:${process.env.RABBIT_PASSWORD ?? "chilema-local"}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.equal(response.status, 200, `RabbitMQ management ${path}`);
  return response.json();
}
async function until(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  do {
    try {
      if (await fn()) return;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (Date.now() < end);
  throw new Error(`Condition timed out${last ? `: ${last.message}` : ""}`);
}
function client() {
  const cookies = new Map();
  let csrf;
  return async function request(
    path,
    { method = "GET", body, key, status = 200, noCsrf = false } = {},
  ) {
    if (method !== "GET" && !csrf && !noCsrf) {
      const token = await request("/api/v1/auth/csrf");
      csrf = token.token;
    }
    const response = await fetch(base + path, {
      method,
      signal: AbortSignal.timeout(20000),
      headers: {
        Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(csrf && !noCsrf ? { "X-XSRF-TOKEN": csrf } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";", 1)[0];
      const split = pair.indexOf("=");
      cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
    const contentType = response.headers.get("content-type") ?? "unknown";
    if (
      response.status !== status ||
      !/application\/(?:[\w.+-]*\+)?json\b/i.test(contentType)
    ) {
      await response.body?.cancel();
      throw new Error(
        `${method} ${path}: expected HTTP ${status} JSON, received HTTP ${response.status} (${contentType})`,
      );
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(
        `${method} ${path}: HTTP ${response.status} (${contentType}) contained invalid JSON`,
      );
    }
    if (
      method !== "GET" &&
      path.startsWith("/api/v1/auth/sessions") &&
      response.ok
    )
      csrf = undefined;
    return result;
  };
}
const api = client();
const post = (path, body, extra = {}) =>
  api(`/api/v1${path}`, { method: "POST", body, key: randomUUID(), ...extra });
async function quote() {
  const cart = await api("/api/v1/cart");
  await api("/api/v1/cart", {
    method: "PATCH",
    body: {
      version: cart.version,
      skuId: 3011,
      quantity: 1,
      note: "runtime verification",
      replaceStore: false,
    },
  });
  const addresses = await api("/api/v1/addresses");
  return post("/quotes", { addressId: addresses[0].id, couponId: null });
}
const place = (q, extra) =>
  post("/orders", { quoteId: q.quoteId, cartVersion: q.cartVersion }, extra);
let mqStopped = false;
try {
  await until(
    async () => (await fetch("http://127.0.0.1:8080/actuator/health")).ok,
  );
  const name = `audit-${randomUUID().slice(0, 12)}`;
  const userId = Number(
    sql(`START TRANSACTION;
    INSERT INTO users(username,display_name,password_hash) SELECT '${name}','Runtime audit',password_hash FROM users WHERE username='demo';
    SET @audit_user=LAST_INSERT_ID();
    INSERT INTO carts(user_id) VALUES(@audit_user);
    INSERT INTO addresses(user_id,label,recipient,detail) VALUES(@audit_user,'test','Audit','Local simulated address');
    INSERT INTO wallet_accounts VALUES(@audit_user,50000);
    INSERT INTO wallet_ledger(user_id,business_type,business_id,amount,balance_after) VALUES(@audit_user,'OPENING','opening',50000,50000);
    COMMIT; SELECT @audit_user;`),
  );
  assert.ok(userId > 0);
  evidence.account = name;
  await post("/auth/sessions", {
    username: name,
    password: process.env.DEMO_PASSWORD ?? "chilema123",
  });
  await client()("/api/v1/orders", { status: 401 });
  await api("/api/v1/cart", {
    method: "PATCH",
    noCsrf: true,
    body: {},
    status: 403,
  });
  check("HTTP login, ownership boundary and CSRF");

  const q = await quote();
  const key = randomUUID();
  const order = await place(q, { key });
  assert.equal((await place(q, { key })).id, order.id);
  assert.equal((await place(q)).id, order.id);
  assert.equal(order.total, 2000);
  await Promise.all(
    Array.from({ length: 8 }, () => post(`/orders/${order.id}/payments`)),
  );
  assert.equal((await api("/api/v1/wallet")).balance, 48000);
  await post(`/orders/${order.id}/cancellations`);
  await post(`/orders/${order.id}/cancellations`);
  assert.equal((await api("/api/v1/wallet")).balance, 50000);
  assert.equal(
    sql(`SELECT COUNT(*) FROM payments WHERE order_id='${order.id}'`),
    "1",
  );
  assert.equal(
    sql(
      `SELECT COUNT(*) FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.order_id='${order.id}'`,
    ),
    "1",
  );
  const other = client();
  await other("/api/v1/auth/sessions", {
    method: "POST",
    body: {
      username: "demo2",
      password: process.env.DEMO_PASSWORD ?? "chilema123",
    },
  });
  await other(`/api/v1/orders/${order.id}`, { status: 404 });
  check(
    "real HTTP order/payment replay, concurrent debit, refund and cross-user denial",
    { orderId: order.id },
  );

  const stale = await quote();
  sql(
    `UPDATE quotes SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id='${stale.quoteId}' AND user_id=${userId};`,
  );
  const renewal = await place(stale, { status: 409 });
  assert.equal(renewal.code, "QUOTE_EXPIRED");
  // Expiry rejects the old request; obtaining a new quote is a separate user action.
  const renewed = await quote();
  assert.notEqual(renewed.quoteId, stale.quoteId);
  const expiring = await place(renewed);
  sql(
    `UPDATE orders SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id='${expiring.id}' AND user_id=${userId};`,
  );
  await until(
    async () =>
      (await api(`/api/v1/orders/${expiring.id}`)).paymentState === "CLOSED",
    15000,
  );
  assert.equal((await api("/api/v1/wallet")).balance, 50000);
  assert.equal(
    sql(`SELECT state FROM stock_reservations WHERE order_id='${expiring.id}'`),
    "RELEASED",
  );
  check(
    "expired quote requires confirmation; real scheduler closes and releases stock",
    { orderId: expiring.id },
  );

  const schema = await (
    await fetch("http://127.0.0.1:8080/api/openapi")
  ).json();
  for (const path of [
    "/api/v1/menu",
    "/api/v1/cart",
    "/api/v1/quotes",
    "/api/v1/orders",
    "/api/v1/orders/{id}/payments",
  ])
    assert.ok(schema.paths[path], path);
  check("runtime OpenAPI includes future tool entry points");

  if (faults) {
    await until(
      () =>
        sql("SELECT COUNT(*) FROM outbox_events WHERE status<>'SENT'") === "0",
    );
    const deadBefore =
      (await broker("/queues/%2F/chilema.failed")).messages ?? 0;
    const poisonId = `audit-${randomUUID()}`;
    assert.equal(
      (
        await broker("/exchanges/%2F/chilema.events/publish", {
          properties: { delivery_mode: 2, message_id: poisonId },
          routing_key: "order.audit",
          payload: JSON.stringify({
            eventId: "x".repeat(80),
            orderId: order.id,
            type: "order.audit",
          }),
          payload_encoding: "string",
        })
      ).routed,
      true,
    );
    await until(
      async () =>
        (await broker("/queues/%2F/chilema.failed")).messages ===
        deadBefore + 1,
      45000,
    );
    const deadMessages = await broker("/queues/%2F/chilema.failed/get", {
      count: deadBefore + 1,
      ackmode: "ack_requeue_true",
      encoding: "auto",
      truncate: 10000,
    });
    const poison = deadMessages.find(
      (m) => m.properties.message_id === poisonId,
    );
    assert.ok(poison);
    assert.equal(poison.properties.headers["chilema-attempt"], 3);
    check(
      "failed consumer retries three times then dead-letters the poison event",
    );
    const pending = await place(await quote());
    compose("stop", "rabbitmq");
    mqStopped = true;
    const paid = await post(`/orders/${pending.id}/payments`);
    assert.equal(paid.paymentState, "PAID");
    assert.equal((await api("/api/v1/wallet")).balance, 48000);
    await until(
      () =>
        Number(
          sql(
            `SELECT attempts FROM outbox_events WHERE aggregate_id='${pending.id}' AND event_type='order.paid'`,
          ),
        ) > 0,
      30000,
    );
    assert.equal(
      sql(
        `SELECT COUNT(*) FROM outbox_events WHERE aggregate_id='${pending.id}' AND event_type='order.paid' AND status<>'SENT'`,
      ),
      "1",
    );
    check("RabbitMQ outage preserves committed payment and unsent Outbox", {
      orderId: pending.id,
    });
    compose("start", "rabbitmq");
    mqStopped = false;
    // An event has one receipt per subscriber; profile projection has its own receipt.
    await until(
      () =>
        sql(
          `SELECT COUNT(*) FROM outbox_events e JOIN consumer_receipts r ON e.id=r.event_id WHERE e.aggregate_id='${pending.id}' AND e.event_type='order.paid' AND e.status='SENT' AND r.consumer_name='simulated-fulfillment'`,
        ) === "1",
      90000,
    );
    check("RabbitMQ recovery republishes and consumes the original event once");

    compose("stop", "redis");
    try {
      assert.ok((await api("/api/v1/menu?q=番茄")).products.length > 0);
      const temporary = await place(await quote());
      await post(`/orders/${temporary.id}/cancellations`);
      check(
        "Redis outage falls back to MySQL for menu and authenticated transactions",
      );
    } finally {
      compose("start", "redis");
    }

    const balanceBefore = (await api("/api/v1/wallet")).balance;
    const ledgerBefore = sql(
      `SELECT COUNT(*) FROM wallet_ledger WHERE user_id=${userId}`,
    );
    compose("restart", "mysql", "redis", "rabbitmq", "api", "web");
    await until(
      async () => (await api("/api/v1/wallet")).balance === balanceBefore,
      90000,
    );
    assert.equal(
      sql(`SELECT COUNT(*) FROM wallet_ledger WHERE user_id=${userId}`),
      ledgerBefore,
    );
    assert.equal(
      (await api(`/api/v1/orders/${pending.id}`)).paymentState,
      "PAID",
    );
    const waiting = await api(`/api/v1/orders/${pending.id}`);
    assert.equal(waiting.fulfillmentState, "NOT_STARTED");
    assert.equal(waiting.deliveryMode, "RIDER");
    assert.equal(waiting.deliverySummary, null);
    assert.equal(
      sql(`SELECT next_run_at IS NULL FROM orders WHERE id='${pending.id}'`),
      "1",
    );
    check(
      "all-service restart preserves session, wallet, ledger and the pending merchant handoff",
    );
    check(
      "API address change recovers through Nginx without restarting web",
      await verifyProxyRecovery({ base }),
    );
    assert.equal((await api("/api/v1/wallet")).balance, balanceBefore);
  }
  const balance = Number(
    sql(`SELECT balance FROM wallet_accounts WHERE user_id=${userId}`),
  );
  assert.equal(
    Number(
      sql(`SELECT SUM(amount) FROM wallet_ledger WHERE user_id=${userId}`),
    ),
    balance,
  );
  assert.equal(
    sql("SELECT COUNT(*) FROM inventory WHERE reserved<0 OR reserved>on_hand"),
    "0",
  );
  check("wallet ledger reconciliation and inventory bounds", { balance });
  evidence.completedAt = new Date().toISOString();
} catch (error) {
  evidence.error = error.stack;
  process.exitCode = 1;
  console.error(error);
} finally {
  if (mqStopped) compose("start", "rabbitmq");
  await mkdir(new URL("../.runtime/", import.meta.url), { recursive: true });
  await writeFile(
    new URL("../.runtime/verification.json", import.meta.url),
    JSON.stringify(evidence, null, 2),
  );
}
