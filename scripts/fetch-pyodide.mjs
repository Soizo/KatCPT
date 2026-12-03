/** Download the Pyodide wheels the Python tool may import.
 *
 * The npm package carries the core runtime, not the optional packages, and the
 * app must stay offline once installed: Pyodide would otherwise fetch numpy,
 * matplotlib and sympy from jsDelivr at first use. The wheels live in the npm
 * cache directory rather than the repository, so the source tree stays lean.
 * Versions and file names come from the installed package's lock file, which
 * keeps this script in step with the runtime it fetches for. */

import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pyodideDir = join(root, "node_modules", "pyodide");
const cacheDir = join(root, "node_modules", ".cache", "katcpt-pyodide");

/** The import roots the tool advertises; dependencies come from the lock. */
const ROOTS = ["numpy", "matplotlib", "sympy"];

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

const { version } = await readJson(join(pyodideDir, "package.json"));
const lock = await readJson(join(pyodideDir, "pyodide-lock.json"));

const closure = new Set();
const visit = (name) => {
  if (closure.has(name)) return;
  const pkg = lock.packages[name];
  if (!pkg) throw new Error(`Pyodide lock has no package "${name}"`);
  closure.add(name);
  for (const dependency of pkg.depends ?? []) visit(dependency);
};
for (const name of ROOTS) visit(name);

await mkdir(cacheDir, { recursive: true });

const bases = [
  `https://cdn.jsdelivr.net/pyodide/v${version}/full/`,
  `https://fastly.jsdelivr.net/pyodide/v${version}/full/`,
];
let downloaded = 0;
let reused = 0;

for (const name of [...closure]) {
  const { file_name: fileName } = lock.packages[name];
  const target = join(cacheDir, fileName);
  if (existsSync(target)) {
    reused += 1;
    continue;
  }
  let bytes;
  let failure = "no mirror answered";
  for (const base of bases) {
    try {
      const response = await fetch(base + fileName);
      if (!response.ok) {
        failure = `${response.status} ${response.statusText}`;
        continue;
      }
      bytes = new Uint8Array(await response.arrayBuffer());
      break;
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : String(cause);
    }
  }
  if (!bytes) {
    throw new Error(`Failed to download ${fileName}: ${failure}`);
  }
  const temp = `${target}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  await writeFile(temp, bytes);
  await rename(temp, target);
  downloaded += 1;
  console.log(
    `  ${fileName} ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB`,
  );
}

console.log(
  `Pyodide ${version}: ${closure.size} wheels ready (${downloaded} downloaded, ${reused} reused).`,
);
