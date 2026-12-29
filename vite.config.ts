import {
  createReadStream,
  existsSync,
  mkdirSync,
  copyFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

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
 * carries them; a missing cache only disables the Python tool at runtime. */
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
    closeBundle() {
      const target = join(outDir, "pyodide");
      mkdirSync(target, { recursive: true });
      for (const name of PYODIDE_CORE) {
        copyFileSync(join(core, name), join(target, name));
      }
      if (existsSync(wheels)) {
        for (const name of readdirSync(wheels)) {
          if (name.endsWith(".whl")) {
            copyFileSync(join(wheels, name), join(target, name));
          }
        }
      }
    },
  };
};

export default defineConfig({
  plugins: [react(), tailwindcss(), pyodideAssets()],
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
