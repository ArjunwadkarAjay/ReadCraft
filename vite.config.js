import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // relative paths so dist/ works on GitHub Pages or any static host
  // The sarvamai SDK peeks at process.env for a default key; give the browser an
  // empty object. Keys are entered by the user at runtime, never bundled.
  define: { "process.env": "{}" },
  build: { target: "es2022" },
});
