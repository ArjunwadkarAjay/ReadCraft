import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./", // relative paths so dist/ works on GitHub Pages or any static host
  // The sarvamai SDK peeks at process.env for a default key; give the browser an
  // empty object. Keys are entered by the user at runtime, never bundled.
  define: { "process.env": "{}" },
  build: {
    target: "es2022",
    rollupOptions: {
      // index.html is the intro page; the reader app lives at app/.
      input: {
        intro: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app/index.html"),
      },
    },
  },
});
