import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectWheels,
  resolveClosure,
  sha256Hex,
} from "./pyodide-closure.mjs";
import { ensureWheel } from "./fetch-pyodide.mjs";

const tempDirs = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "katcpt-pyodide-test-"));
  tempDirs.push(dir);
  return dir;
};

const makeWheel = (name, content, depends = []) => ({
  name,
  content: new TextEncoder().encode(content),
  depends,
});

const buildLock = (wheels) => {
  const packages = {};
  for (const wheel of wheels) {
    packages[wheel.name] = {
      file_name: `${wheel.name}-1.0-py3-none-any.whl`,
      depends: wheel.depends,
      sha256: sha256Hex(wheel.content),
    };
  }
  return { packages };
};

describe("resolveClosure", () => {
  it("resolves transitive dependencies with deterministic sorted output", () => {
    const lock = buildLock([
      makeWheel("sympy", "sympy-bytes", ["mpmath", "numpy"]),
      makeWheel("numpy", "numpy-bytes"),
      makeWheel("mpmath", "mpmath-bytes"),
      makeWheel("matplotlib", "mpl-bytes", ["numpy"]),
      makeWheel("unrelated", "other-bytes"),
    ]);
    const entries = resolveClosure(lock, ["sympy", "matplotlib"]);
    expect(entries.map((entry) => entry.name)).toEqual([
      "matplotlib",
      "mpmath",
      "numpy",
      "sympy",
    ]);
  });

  it("throws when a locked package has no sha256", () => {
    const lock = {
      packages: { numpy: { file_name: "numpy.whl", depends: [] } },
    };
    expect(() => resolveClosure(lock, ["numpy"])).toThrow(/sha256/);
  });

  it("throws when a dependency is missing from the lock", () => {
    const lock = buildLock([makeWheel("numpy", "bytes", ["missing-dep"])]);
    expect(() => resolveClosure(lock)).toThrow(/missing-dep/);
  });
});

describe("inspectWheels", () => {
  it("verifies closure hashes and reports tampered or missing wheels", async () => {
    const dir = await makeTempDir();
    const wheels = [
      makeWheel("numpy", "numpy-good"),
      makeWheel("mpl-core", "mpl-good"),
      makeWheel("matplotlib", "matplotlib-good", ["mpl-core"]),
      makeWheel("sympy", "sympy-good"),
    ];
    const lock = buildLock(wheels);

    for (const wheel of wheels) {
      await writeFile(
        join(dir, `${wheel.name}-1.0-py3-none-any.whl`),
        wheel.content,
      );
    }

    const ok = await inspectWheels(lock, undefined, dir);
    expect(ok.missing).toEqual([]);
    expect(ok.bad).toEqual([]);
    expect(ok.entries.map((entry) => entry.name)).toEqual([
      "matplotlib",
      "mpl-core",
      "numpy",
      "sympy",
    ]);

    await writeFile(join(dir, "numpy-1.0-py3-none-any.whl"), "tampered");
    await rm(join(dir, "matplotlib-1.0-py3-none-any.whl"));

    const inspected = await inspectWheels(lock, undefined, dir);
    expect(inspected.bad).toEqual(["numpy"]);
    expect(inspected.missing).toEqual(["matplotlib"]);
  });
});

describe("ensureWheel", () => {
  it("falls back to the next mirror when the first returns bad bytes", async () => {
    const dir = await makeTempDir();
    const good = new TextEncoder().encode("good-wheel-bytes");
    const entry = {
      name: "numpy",
      fileName: "numpy-1.0.whl",
      sha256: sha256Hex(good),
    };
    const requested = [];
    const fetchFn = async (url) => {
      requested.push(url);
      const bytes = url.startsWith("https://bad.example/") ? "evil" : good;
      return new Response(bytes, { status: 200 });
    };

    const result = await ensureWheel({
      entry,
      target: join(dir, entry.fileName),
      bases: ["https://bad.example/", "https://good.example/"],
      fetchFn,
    });
    expect(result.byteLength).toBe(good.byteLength);
    expect(requested).toEqual([
      "https://bad.example/numpy-1.0.whl",
      "https://good.example/numpy-1.0.whl",
    ]);

    // A tampered cache entry is replaced only by verified bytes; a later fetch
    // with a valid cache skips the network entirely.
    await writeFile(join(dir, entry.fileName), "tampered-cache");
    let calls = 0;
    const countingFetch = async () => {
      calls += 1;
      return new Response(good, { status: 200 });
    };
    await ensureWheel({
      entry,
      target: join(dir, entry.fileName),
      bases: ["https://good.example/"],
      fetchFn: countingFetch,
    });
    expect(calls).toBe(1);

    const reused = await ensureWheel({
      entry,
      target: join(dir, entry.fileName),
      bases: ["https://good.example/"],
      fetchFn: countingFetch,
    });
    expect(reused).toBe("reused");
    expect(calls).toBe(1);
  });

  it("throws without writing when all mirrors return hash mismatches", async () => {
    const dir = await makeTempDir();
    const entry = {
      name: "sympy",
      fileName: "sympy-1.0.whl",
      sha256: sha256Hex(new TextEncoder().encode("expected")),
    };
    const fetchFn = async () => new Response("wrong-bytes", { status: 200 });
    await expect(
      ensureWheel({
        entry,
        target: join(dir, entry.fileName),
        bases: ["https://one.example/", "https://two.example/"],
        fetchFn,
      }),
    ).rejects.toThrow(/hash mismatch/);
  });
});
