/** Dependency closure and SHA-256 verification for the Pyodide wheel lock. */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const DEFAULT_ROOTS = ["numpy", "matplotlib", "sympy"];

export const sha256Hex = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

export function resolveClosure(lock, roots = DEFAULT_ROOTS) {
  const names = new Set();
  const visit = (name) => {
    if (names.has(name)) return;
    const pkg = lock?.packages?.[name];
    if (!pkg) throw new Error(`Pyodide lock has no package "${name}"`);
    names.add(name);
    for (const dependency of pkg.depends ?? []) visit(dependency);
  };
  for (const root of roots) visit(root);

  return [...names].sort().map((name) => {
    const pkg = lock.packages[name];
    if (!pkg.file_name) {
      throw new Error(`Pyodide package "${name}" has no file_name`);
    }
    if (!pkg.sha256) {
      throw new Error(`Pyodide package "${name}" has no sha256 in the lock`);
    }
    return { name, fileName: pkg.file_name, sha256: pkg.sha256 };
  });
}

export async function inspectWheels(lock, roots = DEFAULT_ROOTS, wheelsDir) {
  const entries = resolveClosure(lock, roots);
  const missing = [];
  const bad = [];
  for (const entry of entries) {
    let bytes;
    try {
      bytes = await readFile(join(wheelsDir, entry.fileName));
    } catch (cause) {
      if (cause && cause.code === "ENOENT") {
        missing.push(entry.name);
        continue;
      }
      throw cause;
    }
    if (sha256Hex(bytes) !== entry.sha256.toLowerCase()) {
      bad.push(entry.name);
    }
  }
  return { entries, missing, bad };
}
