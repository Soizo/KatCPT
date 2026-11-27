import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Tauri expects a fixed dev port and owns the terminal while it runs.
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  resolve: {
    // "@" points at src, matching the aliases in tsconfig and components.json
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
