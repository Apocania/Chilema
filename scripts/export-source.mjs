import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// Export the reviewed index without making a commit or including Git author metadata.
const root = fileURLToPath(new URL("../", import.meta.url));
const git = (args) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
try {
  git(["diff", "--quiet"]);
  if (git(["ls-files", "--others", "--exclude-standard"]).trim())
    throw new Error("请先审查并暂存新文件");
  execFileSync(
    process.execPath,
    [path.join(root, "scripts/repository-check.mjs"), "--staged", "--local"],
    { stdio: "inherit", windowsHide: true },
  );
  const tree = git(["write-tree"]).trim();
  const dir = path.join(root, "public-dist");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "chilema-source.zip");
  const tmp = file + ".tmp";
  git(["archive", "--format=zip", "--output=" + tmp, tree]);
  fs.renameSync(tmp, file);
  const data = fs.readFileSync(file);
  console.log(
    JSON.stringify(
      {
        file: "public-dist/chilema-source.zip",
        tree,
        bytes: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      },
      null,
      2,
    ),
  );
} catch (e) {
  console.error(
    "源码导出未完成；请检查暂存区和仓库检查结果。" +
      (e.message.includes("请先") ? e.message : ""),
  );
  process.exitCode = 1;
}
