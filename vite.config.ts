import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // @ 指向 src，和 tsconfig、components.json 里的别名保持一致
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
