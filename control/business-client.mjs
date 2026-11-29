import { randomUUID } from "node:crypto";
import { urls } from "./config.mjs";
export class BusinessClient {
  constructor(actor, runId, base = urls.proxy) {
    this.actor = actor;
    this.runId = runId;
    this.base = base;
    this.cookies = new Map([actor.sessionCookie.split("=", 2)]);
  }
  async request(path, { method = "GET", body, key, status = 200 } = {}) {
    if (method !== "GET" && !this.csrf)
      this.csrf = (await this.request("/auth/csrf")).token;
    const r = await fetch(this.base + "/api/v1" + path, {
      method,
      headers: {
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        "X-Lab-Run": this.runId,
        ...(this.csrf ? { "X-XSRF-TOKEN": this.csrf } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    for (const h of r.headers.getSetCookie()) {
      const part = h.split(";", 1)[0],
        i = part.indexOf("=");
      this.cookies.set(part.slice(0, i), part.slice(i + 1));
    }
    const result = await r.json();
    if (r.status !== status)
      throw Object.assign(new Error(result.message ?? `HTTP ${r.status}`), {
        status: r.status,
        code: result.code,
        result,
      });
    return result;
  }
  async quote(fixture) {
    const cart = await this.request("/cart");
    await this.request("/cart", {
      method: "PATCH",
      body: {
        version: cart.version,
        skuId: fixture.skuId,
        quantity: 1,
        note: "管理员验收",
        replaceStore: false,
      },
    });
    return this.request("/quotes", {
      method: "POST",
      body: { addressId: this.actor.addressId, couponId: null },
    });
  }
  place(quote, key = randomUUID()) {
    return this.request("/orders", {
      method: "POST",
      key,
      body: { quoteId: quote.quoteId, cartVersion: quote.cartVersion },
    });
  }
  async order(fixture) {
    return this.place(await this.quote(fixture));
  }
  pay(order, key = randomUUID()) {
    return this.request(`/orders/${order.id}/payments`, {
      method: "POST",
      key,
    });
  }
  cancel(order, key = randomUUID()) {
    return this.request(`/orders/${order.id}/cancellations`, {
      method: "POST",
      key,
    });
  }
}
