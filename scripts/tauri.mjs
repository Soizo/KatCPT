#!/usr/bin/env node
// Forward to the Tauri CLI; `dev` additionally merges tauri.dev.conf.json so
// dev and release keep separate identifiers (data dir, single-instance lock,
// keychain service). Build and every other subcommand pass through unchanged.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
if (args[0] === "dev") {
  args.push("--config", path.join(root, "src-tauri", "tauri.dev.conf.json"));
}
// Resolve the local CLI directly so the wrapper also works outside npm's PATH.
const bin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tauri.cmd" : "tauri",
);
const result = spawnSync(bin, args, {
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
