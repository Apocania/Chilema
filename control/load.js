import http from "k6/http";
import { check, sleep } from "k6";
const config = JSON.parse(open(__ENV.CONFIG_PATH));
export const options = {
  vus: config.vus,
  duration: `${config.seconds}s`,
  batch: 20,
  batchPerHost: 20,
  summaryTrendStats: ["avg", "min", "med", "max", "p(95)", "p(99)"],
  thresholds: { checks: ["rate==1"], http_req_failed: ["rate<0.01"] },
};
export default function () {
  const actor = config.actors[(__VU - 1) % config.actors.length],
    base = config.base + "/api/v1";
  const [cookieName, ...cookieValue] = actor.sessionCookie.split("=");
  http
    .cookieJar()
    .set(config.base, cookieName, cookieValue.join("="), { path: "/" });
  const headers = {
    "Content-Type": "application/json",
    "X-Lab-Run": config.runId,
  };
  const params = () => ({ headers, timeout: "10s" });
  const valid = (r) => check(r, { "HTTP 成功": (x) => x.status === 200 });
  const get = (p) => http.get(base + p, params());
  const post = (p, b, key) =>
    http.post(base + p, b ? JSON.stringify(b) : null, {
      ...params(),
      headers: { ...headers, ...(key ? { "Idempotency-Key": key } : {}) },
    });
  if (config.scenario === "menu") {
    valid(get("/menu?storeId=" + config.sku.storeId));
    sleep(0.1);
    return;
  }
  try {
    const csrf = get("/auth/csrf");
    if (!valid(csrf)) return;
    headers["X-XSRF-TOKEN"] = csrf.json("token");
    const cart = get("/cart");
    if (!valid(cart)) return;
    const changed = http.patch(
      base + "/cart",
      JSON.stringify({
        version: cart.json("version"),
        skuId: config.sku.skuId,
        quantity: 1,
        note: "压测",
        replaceStore: false,
      }),
      params(),
    );
    if (!valid(changed)) return;
    const quote = post("/quotes", {
      addressId: actor.addressId,
      couponId: null,
    });
    if (!valid(quote)) return;
    const key = `${config.runId}_${__VU}_${__ITER}`;
    const order = post(
      "/orders",
      {
        quoteId: quote.json("quoteId"),
        cartVersion: quote.json("cartVersion"),
      },
      key + "_place",
    );
    if (!valid(order)) return;
    const id = order.json("id");
    if (config.scenario === "duplicate-payment") {
      const batch = http.batch(
        Array.from({ length: 8 }, (_, i) => ({
          method: "POST",
          url: base + `/orders/${id}/payments`,
          body: null,
          params: {
            ...params(),
            headers: { ...headers, "Idempotency-Key": key + "_pay_" + i },
          },
        })),
      );
      for (const result of batch) valid(result);
    } else valid(post(`/orders/${id}/payments`, null, key + "_pay"));
    const refund = post(`/orders/${id}/cancellations`, null, key + "_refund");
    valid(refund);
    check(refund, {
      交易完成并退款: (r) =>
        r.status === 200 && r.json("paymentState") === "REFUNDED",
    });
  } catch (e) {
    check(false, { 响应完整可解析: (v) => v });
  } finally {
    sleep(0.15);
  }
}
export function handleSummary(data) {
  return { [__ENV.SUMMARY_PATH]: JSON.stringify(data, null, 2) };
}
