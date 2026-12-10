#!/usr/bin/env node
import { spawnSync, spawn } from "node:child_process";
import { existsSync, statSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const quiet = { cwd: root, stdio: ["ignore", process.stderr, process.stderr], shell: process.platform === "win32" };

function newest(dir) {
  let t = 0;
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    t = Math.max(t, f.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

if (!existsSync(join(root, "node_modules", "playwright-core"))) {
  spawnSync(npm, ["install", "--no-audit", "--no-fund"], quiet);
}
const cli = join(root, "dist", "cli.js");
if (!existsSync(cli) || newest(join(root, "src")) > statSync(cli).mtimeMs) {
  spawnSync(npm, ["run", "build"], quiet);
}
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
