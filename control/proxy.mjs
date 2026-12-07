import http from "node:http";
import { randomBytes } from "node:crypto";
import { urls, digest, sleep } from "./config.mjs";

export function makeProxy(
  jobs,
  { apiBase = urls.labApi, webBase = urls.lab, publicBase = urls.proxy } = {},
) {
  const tickets = new Map();
  jobs.handoff = (runId) => {
    const run = jobs.runs.get(runId);
    if (!run) throw new Error("场景不存在");
    const ticket = randomBytes(24).toString("hex");
    tickets.set(ticket, { runId, expires: Date.now() + 120000 });
    return publicBase + "/__lab/enter?ticket=" + ticket;
  };
  return http.createServer(async (req, res) => {
    const start = Date.now();
    try {
      const url = new URL(req.url, publicBase);
      if (url.pathname === "/__lab/enter") {
        const entry = tickets.get(url.searchParams.get("ticket"));
        tickets.delete(url.searchParams.get("ticket"));
        if (!entry || entry.expires < Date.now()) {
          res.writeHead(410, { "Content-Type": "text/plain;charset=utf-8" });
          return res.end("测试入口已过期，请从管理员面板重新打开");
        }
        const f = jobs.fixture(entry.runId),
          actor = f.actors[0];
        jobs.sessions.set(digest(actor.sessionCookie), entry.runId);
        res.writeHead(302, {
          "Set-Cookie":
            actor.sessionCookie +
            "; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800",
          Location:
            webBase + "/?labStore=" + f.storeId + "&labRun=" + entry.runId,
          "Cache-Control": "no-store",
        });
        return res.end();
      }
      if (!url.pathname.startsWith("/api/v1/")) {
        res.writeHead(404);
        return res.end();
      }
      const cookie = (req.headers.cookie ?? "")
        .split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith("CHILEMA_LAB_SESSION="));
      const runId =
        jobs.sessions.get(digest(cookie ?? "")) ?? req.headers["x-lab-run"];
      const fault = jobs.faultFor(runId);
      if (
        fault?.kind === "payment-response-loss" &&
        url.pathname.includes("/operations/")
      ) {
        jobs.observe(runId, {
          method: req.method,
          path: url.pathname,
          status: 503,
          kind: "lookup-blocked",
          durationMs: Date.now() - start,
        });
        res.writeHead(503, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            code: "LAB_CONNECTION_UNAVAILABLE",
            message: "验收场景：结果查询暂时不可达",
            retryable: true,
          }),
        );
      }
      if (fault?.kind === "slow-response" && url.pathname.endsWith("/menu"))
        await sleep(3000);
      const headers = {
        ...req.headers,
        host: new URL(apiBase).host,
        ...(runId ? { "x-lab-run": runId } : {}),
      };
      delete headers.connection;
      const upstream = http.request(
        apiBase + req.url,
        { method: req.method, headers },
        (reply) => {
          const shouldDrop =
            fault?.kind === "payment-response-loss" &&
            !fault.dropped &&
            req.method === "POST" &&
            (url.pathname.endsWith("/payments") ||
              /^\/api\/v1\/agent\/cards\/[^/]+\/checkout$/.test(
                url.pathname,
              )) &&
            reply.statusCode === 200;
          if (shouldDrop) {
            fault.dropped = true;
            reply.resume();
            reply.on("end", () => {
              jobs.observe(runId, {
                method: req.method,
                path: url.pathname,
                status: 0,
                upstreamStatus: 200,
                kind: "response-dropped-after-commit",
                keyHash: digest(req.headers["idempotency-key"] ?? ""),
                durationMs: Date.now() - start,
              });
              req.socket.destroy();
            });
          } else {
            res.writeHead(reply.statusCode, reply.headers);
            reply.pipe(res);
            reply.on("end", () =>
              jobs.observe(runId, {
                method: req.method,
                path: url.pathname,
                status: reply.statusCode,
                durationMs: Date.now() - start,
              }),
            );
          }
        },
      );
      upstream.on("error", (e) => {
        jobs.observe(runId, {
          method: req.method,
          path: url.pathname,
          status: 502,
          kind: "upstream-unavailable",
          durationMs: Date.now() - start,
        });
        if (!res.headersSent)
          res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "LAB_API_UNAVAILABLE",
            message: "验收服务暂时不可达，请稍后核实状态",
            retryable: true,
          }),
        );
      });
      upstream.setTimeout(30000, () =>
        upstream.destroy(new Error("Upstream timeout")),
      );
      req.pipe(upstream);
    } catch (e) {
      if (!res.headersSent)
        res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: e.message }));
    }
  });
}
