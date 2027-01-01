import {
  createReadStream,
  existsSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { inspectWheels } from "./scripts/pyodide-closure.mjs";
import { buildNotices } from "./scripts/license-notices.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));

/** Runtime files that come straight from the npm package. The loader is
 * bundled from the package itself; these are what it fetches at boot. */
const PYODIDE_CORE = [
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
];

const mime = (name: string): string => {
  if (name.endsWith(".mjs") || name.endsWith(".js")) return "text/javascript";
  if (name.endsWith(".wasm")) return "application/wasm";
  if (name.endsWith(".json")) return "application/json";
  if (name.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
};

/** Serve the Pyodide runtime at /pyodide/ in dev and copy it into the build.
 * The optional wheels are downloaded into the npm cache by
 * scripts/fetch-pyodide.mjs, so neither the repository nor the source tree
 * carries them. The production build fails closed unless the full dependency
 * closure is cached and matches the lock's SHA-256 hashes. */
const pyodideAssets = (): Plugin => {
  const core = join(root, "node_modules", "pyodide");
  const wheels = join(root, "node_modules", ".cache", "katcpt-pyodide");
  let outDir = join(root, "dist");

  return {
    name: "katcpt-pyodide",
    configResolved(config) {
      outDir = resolve(root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use("/pyodide", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "").split("?")[0]).replace(
          /^\/+/,
          "",
        );
        if (!name || name.includes("..") || name.includes("/")) {
          next();
          return;
        }
        const file = PYODIDE_CORE.includes(name)
          ? join(core, name)
          : join(wheels, name);
        if (!existsSync(file)) {
          next();
          return;
        }
        res.setHeader("Content-Type", mime(name));
        res.setHeader("Cache-Control", "no-cache");
        createReadStream(file).pipe(res);
      });
    },
    async closeBundle() {
      for (const name of PYODIDE_CORE) {
        if (!existsSync(join(core, name))) {
          throw new Error(`Pyodide core file missing: ${join(core, name)}`);
        }
      }
      const lock = JSON.parse(
        await readFile(join(core, "pyodide-lock.json"), "utf8"),
      );
      const { entries, missing, bad } = await inspectWheels(
        lock,
        undefined,
        wheels,
      );
      if (missing.length > 0 || bad.length > 0) {
        throw new Error(
          `Pyodide wheel cache failed verification (run "node scripts/fetch-pyodide.mjs"). ` +
            `Missing: ${missing.join(", ") || "none"}; ` +
            `SHA-256 mismatch: ${bad.join(", ") || "none"}`,
        );
      }
      const target = join(outDir, "pyodide");
      mkdirSync(target, { recursive: true });
      for (const name of PYODIDE_CORE) {
        copyFileSync(join(core, name), join(target, name));
      }
      for (const entry of entries) {
        copyFileSync(
          join(wheels, entry.fileName),
          join(target, entry.fileName),
        );
      }
    },
  };
};

/** Serve third-party notices in dev and write them after public/ is copied so
 * dist/licenses/THIRD-PARTY-NOTICES.txt lands next to the bundled license texts.
 * Must run after pyodideAssets so Pyodide verification and copy run first. */
const licenseNotices = (): Plugin => {
  let outDir = join(root, "dist");

  return {
    name: "katcpt-license-notices",
    configResolved(config) {
      outDir = resolve(root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = decodeURIComponent((req.url ?? "").split("?")[0]);
        if (
          (req.method !== "GET" && req.method !== "HEAD") ||
          pathname !== "/licenses/THIRD-PARTY-NOTICES.txt"
        ) {
          next();
          return;
        }
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        try {
          const { text } = await buildNotices(root);
          res.statusCode = 200;
          res.end(text);
        } catch (error) {
          res.statusCode = 500;
          res.end(error instanceof Error ? error.message : String(error));
        }
      });
    },
    async closeBundle() {
      const { text } = await buildNotices(root);
      const target = join(outDir, "licenses");
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "THIRD-PARTY-NOTICES.txt"), text, "utf8");
    },
  };
};

const commitSha = (): string => {
  try {
    return execSync("git rev-parse --short HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? "";
  }
};

export default defineConfig({
  plugins: [react(), tailwindcss(), pyodideAssets(), licenseNotices()],
  define: {
    __KATCPT_COMMIT_SHA__: JSON.stringify(commitSha()),
  },
  // Tauri expects a fixed dev port and owns the terminal while it runs.
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  optimizeDeps: {
    // Workers are discovered on their first request. Pre-bundle Pyodide up
    // front so a Python run cannot trigger a full-page reload in development.
    include: ["pyodide"],
  },
  build: {
    // Two entries: the chat and the settings window. Settings must not pay
    // for the chat runtime, transcript elements or highlighter bundles.
    rollupOptions: {
      input: {
        main: `${root}index.html`,
        preferences: `${root}preferences.html`,
      },
    },
  },
  resolve: {
    // "@" points at src, matching the aliases in tsconfig and components.json
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
