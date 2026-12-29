/** Download the Pyodide wheels the Python tool may import.
 *
 * The npm package carries the core runtime, not the optional packages, and the
 * app must stay offline once installed: Pyodide would otherwise fetch numpy,
 * matplotlib and sympy from jsDelivr at first use. The wheels live in the npm
 * cache directory rather than the repository, so the source tree stays lean.
 * Versions and file names come from the installed package's lock file, which
 * keeps this script in step with the runtime it fetches for. Every cached or
 * downloaded wheel is verified against the lock's SHA-256 before it is used. */

import { existsSync, realpathSync } from "node:fs";
import {
  mkdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveClosure, sha256Hex } from "./pyodide-closure.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pyodideDir = join(root, "node_modules", "pyodide");
const defaultCacheDir = join(root, "node_modules", ".cache", "katcpt-pyodide");

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

export const mirrorBases = (version) => [
  `https://cdn.jsdelivr.net/pyodide/v${version}/full/`,
  `https://fastly.jsdelivr.net/pyodide/v${version}/full/`,
];

export async function ensureWheel({
  entry,
  target,
  bases,
  fetchFn = globalThis.fetch,
}) {
  if (existsSync(target)) {
    const cached = await readFile(target);
    if (sha256Hex(cached) === entry.sha256.toLowerCase()) {
      return "reused";
    }
    await unlink(target);
  }

  const failures = [];
  for (const base of bases) {
    try {
      const response = await fetchFn(base + entry.fileName);
      if (!response.ok) {
        failures.push(`${base}: ${response.status} ${response.statusText}`);
        continue;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (sha256Hex(bytes) !== entry.sha256.toLowerCase()) {
        failures.push(`${base}: hash mismatch (got ${sha256Hex(bytes)})`);
        continue;
      }
      const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
      await mkdir(dirname(target), { recursive: true });
      try {
        await writeFile(temp, bytes);
        await rename(temp, target);
      } catch (cause) {
        await rm(temp, { force: true }).catch(() => {});
        throw cause;
      }
      return bytes;
    } catch (cause) {
      failures.push(
        `${base}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  throw new Error(
    `Failed to download ${entry.fileName} from all mirrors:\n  ${failures.join("\n  ")}`,
  );
}

export async function fetchWheels({
  pyodideDir: pyodidePath = pyodideDir,
  cacheDir = defaultCacheDir,
  fetchFn = globalThis.fetch,
  log = console.log,
} = {}) {
  const { version } = await readJson(join(pyodidePath, "package.json"));
  const lock = await readJson(join(pyodidePath, "pyodide-lock.json"));
  const closure = resolveClosure(lock);
  const bases = mirrorBases(version);

  await mkdir(cacheDir, { recursive: true });

  let downloaded = 0;
  let reused = 0;
  for (const entry of closure) {
    const target = join(cacheDir, entry.fileName);
    const result = await ensureWheel({ entry, target, bases, fetchFn });
    if (result === "reused") {
      reused += 1;
    } else {
      downloaded += 1;
      log(
        `  ${entry.fileName} ${(result.byteLength / 1024 / 1024).toFixed(1)} MB`,
      );
    }
  }

  log(
    `Pyodide ${version}: ${closure.length} wheels ready (${downloaded} downloaded, ${reused} reused).`,
  );
  return { total: closure.length, downloaded, reused };
}

const invokedPath =
  process.argv[1] && existsSync(process.argv[1])
    ? realpathSync(process.argv[1])
    : "";
const selfPath = realpathSync(fileURLToPath(import.meta.url));
if (invokedPath && invokedPath === selfPath) {
  await fetchWheels();
}
