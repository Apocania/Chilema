import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const docker = (...args) =>
  execFileSync("docker", args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const compose = (...args) => docker("compose", ...args);
const inspect = (id) => JSON.parse(docker("inspect", id))[0];
async function waitFor(label, fn, timeout = 90000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} timed out${last ? ": " + last : ""}`);
}
export async function verifyProxyRecovery({
  base = process.env.VERIFY_BASE_URL ?? "http://127.0.0.1:3000",
  apiBase = "http://127.0.0.1:8080",
} = {}) {
  const initial = await fetch(base + "/api/v1/menu", {
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(
    initial.status,
    200,
    "Proxy must work before changing the API address",
  );
  assert.ok((await initial.json()).products.length > 0);
  const apiId = compose("ps", "-q", "api");
  const webId = compose("ps", "-q", "web");
  assert.ok(apiId && webId, "Compose API and web must be running");
  const original = inspect(apiId),
    webStarted = inspect(webId).State.StartedAt;
  const project = original.Config.Labels["com.docker.compose.project"];
  const networks = Object.entries(original.NetworkSettings.Networks).filter(
    ([name]) =>
      inspectNetwork(name).Labels?.["com.docker.compose.project"] === project,
  );
  assert.equal(networks.length, 1, "Expected one project network");
  const [network, info] = networks[0];
  const image = compose("images", "-q", "redis");
  assert.ok(
    image,
    "Use the project's existing Redis image for the address holder",
  );
  const holder = "chilema-network-probe-" + randomUUID();
  let created = false;
  try {
    compose("stop", "api");
    compose("rm", "-f", "api");
    // Reserve the old address so Docker cannot hand it back to the replacement API.
    docker(
      "create",
      "--name",
      holder,
      "--network",
      network,
      "--ip",
      info.IPAddress,
      image,
      "sh",
      "-c",
      "sleep 300",
    );
    created = true;
    docker("start", holder);
    compose("up", "-d", "--no-deps", "api");
    const replacement = inspect(compose("ps", "-q", "api"));
    assert.notEqual(
      replacement.NetworkSettings.Networks[network].IPAddress,
      info.IPAddress,
      "API address must actually change",
    );
    await waitFor("API health after address change", async () => {
      const r = await fetch(apiBase + "/actuator/health", {
        signal: AbortSignal.timeout(2000),
      });
      return r.ok && (await r.json()).status === "UP";
    });
    await waitFor(
      "Nginx proxy after address change",
      async () => {
        const r = await fetch(base + "/api/v1/menu", {
          signal: AbortSignal.timeout(3000),
        });
        const type = r.headers.get("content-type") ?? "";
        if (r.status !== 200 || !type.includes("application/json")) {
          await r.body?.cancel();
          throw new Error(`GET /api/v1/menu: HTTP ${r.status} (${type})`);
        }
        return (await r.json()).products.length > 0;
      },
      20000,
    );
    assert.equal(compose("ps", "-q", "web"), webId);
    assert.equal(
      inspect(webId).State.StartedAt,
      webStarted,
      "Nginx must recover without a restart",
    );
    return { apiAddressChanged: true, webRestarted: false, proxyStatus: 200 };
  } finally {
    try {
      if (!compose("ps", "-q", "api")) compose("up", "-d", "--no-deps", "api");
    } finally {
      if (created) docker("rm", "-f", holder);
    }
  }
}
function inspectNetwork(name) {
  return JSON.parse(docker("network", "inspect", name))[0];
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  try {
    console.log(
      "PASS API address change recovery",
      await verifyProxyRecovery(),
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
