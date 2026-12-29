import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Copies dist/index.html -> dist/404.html so direct GitHub Pages navigation to
 * /rules, /cards, /decks, or /play falls back cleanly to the SPA router.
 */
function spa404FallbackPlugin(): Plugin {
  return {
    name: "karman-spa-404-fallback",
    closeBundle() {
      const distDir = resolve(__dirname, "dist");
      const indexHtml = resolve(distDir, "index.html");
      const notFoundHtml = resolve(distDir, "404.html");
      if (existsSync(indexHtml)) {
        copyFileSync(indexHtml, notFoundHtml);
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), spa404FallbackPlugin()],
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: false,
  },
});
