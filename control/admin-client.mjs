import { urls, env } from "./config.mjs";
export class AdminClient {
  constructor() {
    this.cookies = new Map();
  }
  async request(
    path,
    { method = "GET", body, status = 200, csrf = true } = {},
  ) {
    if (method !== "GET" && csrf && !this.token)
      this.token = (await this.request("/session")).csrfToken;
    const r = await fetch(urls.admin + "/admin-api" + path, {
      method,
      headers: {
        Origin: urls.admin,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(csrf && this.token ? { "X-Control-CSRF": this.token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(45000),
    });
    for (const h of r.headers.getSetCookie()) {
      const p = h.split(";", 1)[0],
        i = p.indexOf("=");
      this.cookies.set(p.slice(0, i), p.slice(i + 1));
    }
    const value = await r.json();
    if (r.status !== status)
      throw new Error(`${method} ${path}: ${r.status} ${value.message ?? ""}`);
    return value;
  }
  async login() {
    return this.request("/login", {
      method: "POST",
      body: {
        username: "admin",
        password: env.LAB_ADMIN_PASSWORD ?? "chilema-admin123",
      },
    });
  }
}
