import fs from "node:fs";
import path from "node:path";
import { root, settings } from "../control/config.mjs";

const file = path.join(root, ".env");
let content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
for (const [name, value] of Object.entries({
  AGENT_ADMIN_TOKEN: settings.agentAdminToken,
  AGENT_WORKER_TOKEN: settings.agentWorkerToken,
})) {
  const expression = new RegExp(`^${name}=(.*)$`, "m");
  const existing = content.match(expression);
  if (!existing) content += `\n${name}=${value}\n`;
  else if (!existing[1].trim())
    content = content.replace(expression, `${name}=${value}`);
}
fs.writeFileSync(file, content, { mode: 0o600 });
console.log(
  "Agent internal credentials prepared; existing configuration preserved.",
);
