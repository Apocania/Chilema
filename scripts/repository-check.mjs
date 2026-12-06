import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

// Read Git's publication candidates. Never import control/config: it creates local secrets.
const root = fileURLToPath(new URL("../", import.meta.url));
const git = (args, input) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    input,
    windowsHide: true,
  });
const badPath =
  /(^|\/)(?:node_modules|target|dist|\.runtime|\.cache|\.tools|\.private|\.aws|\.ssh|\.codex|\.agents)(\/|$)|(^|\/)\.env(?:\.|$)|\.(?:pem|key|p12|pfx|jks|dump|dmp|zip|7z)$|^[^/]+\.pdf$|^docs\/evidence\/(?:.*\.html|e2e\.txt|final-panel-load\.json|load-results\.json)$/i;
const patterns = [
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["cloud-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  [
    "github-token",
    /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/,
  ],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/],
  ["model-api-key", /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/],
  [
    "local-user-path",
    /\b[A-Z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\s<>"'\\/]+|\/(?:Users|home)\/[A-Za-z0-9_.-]+\//i,
  ],
  [
    "private-network-address",
    /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/,
  ],
];
export function inspect(name, data, secrets = []) {
  const problems = [];
  if (badPath.test(name) && !name.endsWith(".env.example"))
    problems.push("private-or-generated-path");
  if (data.length > 2 * 1024 * 1024) problems.push("file-over-2MiB");
  if (/\.(?:jpg|jpeg|png|ico|woff2?)$/i.test(name)) return problems;
  if (data.includes(0)) return [...problems, "unexpected-binary"];
  const text = data.toString("utf8");
  for (const [kind, pattern] of patterns)
    if (pattern.test(text)) problems.push(kind);
  if (
    secrets.some(
      (s) => typeof s === "string" && s.length >= 16 && text.includes(s),
    )
  )
    problems.push("local-runtime-credential");
  return problems;
}
function selfTest() {
  assert.deepEqual(
    inspect(".env.example", Buffer.from("DB_PASSWORD=chilema-local")),
    [],
  );
  assert.ok(
    inspect("backend/.env.local", Buffer.from("x")).includes(
      "private-or-generated-path",
    ),
  );
  for (const file of [
    "source.pdf",
    "docs/evidence/final-panel-load.json",
    "docs/evidence/report.html",
  ])
    assert.ok(
      inspect(file, Buffer.from("x")).includes("private-or-generated-path"),
    );
  for (const [name, value, expected] of [
    ["example.txt", ["ghp_", "A".repeat(36)].join(""), "github-token"],
    [
      "example.txt",
      ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
      "private-key",
    ],
    [
      "report.txt",
      ["C:", "Users", "example", "project"].join("\\"),
      "local-user-path",
    ],
    ["report.txt", "value=" + "demo".repeat(8), "local-runtime-credential"],
  ])
    assert.ok(
      inspect(name, Buffer.from(value), ["demo".repeat(8)]).includes(expected),
      expected,
    );
  console.log("PASS repository scanner negative and positive fixtures");
}
function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const staged = process.argv.includes("--staged");
  const files = [
    ...new Set(
      git([
        "ls-files",
        "--cached",
        ...(staged ? [] : ["--others", "--exclude-standard"]),
        "-z",
      ])
        .split("\0")
        .filter(Boolean),
    ),
  ].sort();
  const secrets = [];
  const collectSecrets = (value) => {
    if (typeof value === "string") secrets.push(value);
    else if (value && typeof value === "object")
      Object.values(value).forEach(collectSecrets);
  };
  if (process.argv.includes("--local")) {
    for (const file of ["settings.json", "administrator.json"]) {
      try {
        collectSecrets(
          JSON.parse(
            fs.readFileSync(path.join(root, ".runtime/control", file), "utf8"),
          ),
        );
      } catch {}
    }
    const privateDir = path.join(root, ".runtime/control/private");
    if (fs.existsSync(privateDir))
      for (const file of fs
        .readdirSync(privateDir)
        .filter((n) => n.endsWith(".json"))) {
        try {
          const value = JSON.parse(
            fs.readFileSync(path.join(privateDir, file), "utf8"),
          );
          for (const a of value.actors ?? [])
            if (a.sessionCookie) {
              secrets.push(a.sessionCookie);
              secrets.push(
                a.sessionCookie.slice(a.sessionCookie.indexOf("=") + 1),
              );
            }
        } catch {}
      }
  }
  const problems = [];
  let bytes = 0;
  for (const name of files) {
    const full = path.join(root, name);
    if (!fs.existsSync(full)) {
      problems.push({ file: name, rules: ["tracked-file-missing"] });
      continue;
    }
    if (fs.lstatSync(full).isSymbolicLink()) {
      problems.push({ file: name, rules: ["symlink-needs-review"] });
      continue;
    }
    const data = staged
      ? execFileSync("git", ["-C", root, "show", ":" + name], {
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
        })
      : fs.readFileSync(full);
    bytes += data.length;
    const rules = inspect(name, data, secrets);
    if (rules.length) problems.push({ file: name, rules });
    if (name.endsWith(".json"))
      try {
        JSON.parse(data.toString("utf8"));
      } catch {
        problems.push({ file: name, rules: ["invalid-json"] });
      }
  }
  const blocked = [
    ".env",
    ".env.local",
    "backend/.env.test",
    ".runtime/control/settings.json",
    ".tools/test.exe",
    ".cache/output.log",
    "frontend/node_modules/test.js",
    "backend/target/app.jar",
    ".private/source.pdf",
    "source.pdf",
    "docs/evidence/final-panel-load.json",
    "docs/evidence/report.html",
  ];
  for (const name of blocked) {
    try {
      git(["check-ignore", "--no-index", "--quiet", "--", name]);
    } catch {
      problems.push({ file: name, rules: ["ignore-rule-missing"] });
    }
  }
  for (const name of [
    ".env.example",
    "frontend/pnpm-lock.yaml",
    "backend/.mvn/wrapper/maven-wrapper.properties",
    "LICENSE",
  ]) {
    if (!files.includes(name))
      problems.push({ file: name, rules: ["required-public-file-missing"] });
  }
  // Only relative filenames and rule names are reported; never print matched credentials.
  console.log(
    JSON.stringify(
      {
        scope: staged
          ? "Git index blobs; not commit history"
          : "current Git candidate files; not commit history",
        files: files.length,
        bytes,
        status: problems.length ? "FAILED" : "PASSED",
        problems,
      },
      null,
      2,
    ),
  );
  if (problems.length) process.exitCode = 1;
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url))
  main();
