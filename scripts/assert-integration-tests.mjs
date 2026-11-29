import { readFile } from "node:fs/promises";

// Surefire produces this report locally and in CI. A skipped container suite cannot satisfy V1.
const report = new URL(
  "../backend/target/surefire-reports/TEST-com.chilema.BusinessIntegrationTest.xml",
  import.meta.url,
);
try {
  const xml = await readFile(report, "utf8");
  const root = xml.match(/<testsuite\b([^>]*)>/)?.[1];
  if (!root) throw new Error("Missing testsuite result");
  const attributes = Object.fromEntries(
    Array.from(root.matchAll(/\b([\w:.-]+)="([^"]*)"/g), (m) => [m[1], m[2]]),
  );
  const counts = Object.fromEntries(
    ["tests", "errors", "skipped", "failures"].map((name) => [
      name,
      Number(attributes[name]),
    ]),
  );
  if (
    Object.values(counts).some((n) => !Number.isInteger(n) || n < 0) ||
    counts.tests < 14 ||
    counts.skipped !== 0 ||
    counts.errors !== 0 ||
    counts.failures !== 0
  )
    throw new Error(
      `Real integration suite has not passed: ${JSON.stringify(counts)}`,
    );
  console.log(
    `Real integration suite passed: ${counts.tests} tests, none skipped`,
  );
} catch (error) {
  console.error(error.message);
  console.error(
    "Run the suite with a working Docker engine before accepting V1.",
  );
  process.exitCode = 1;
}
