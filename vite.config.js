import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve, join, relative } from "node:path";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";

// pdf.js's own files (image decoders, character maps, standard fonts, colour
// profile), served and built to pdfjs/ (see src/reader/pdfjsAssets.js).
const PDFJS = resolve(import.meta.dirname, "node_modules/pdfjs-dist");
const PDFJS_DIRS = ["wasm", "cmaps", "standard_fonts", "iccs"];
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
function pdfjsAssets() {
  return {
    name: "pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/pdfjs\/((?:wasm|cmaps|standard_fonts|iccs)\/[\w.-]+)$/.exec((req.url || "").split("?")[0]);
        const file = m && join(PDFJS, m[1]);
        if (!file || !existsSync(file)) return next();
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const d of PDFJS_DIRS)
        for (const file of walk(join(PDFJS, d))) this.emitFile({ type: "asset", fileName: `pdfjs/${relative(PDFJS, file)}`, source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  base: "./", // relative paths so dist/ works on GitHub Pages, any static host, or inside the desktop app
  plugins: [react(), pdfjsAssets()],
  // The sarvamai SDK peeks at process.env for a default key; give the browser an
  // empty object. Keys are entered by the user at runtime, never bundled.
  define: { "process.env": "{}" },
  // PaddleOCR runs in its own worker (see src/reader/paddle.js and paddleStub.js).
  // It finds the worker beside its own file, which pre-bundling would move.
  resolve: {
    // Exact names only: IBM Docling (Transformers.js) needs the real
    // onnxruntime-web/webgpu, which it carries in its own node_modules.
    alias: [
      { find: /^@techstark\/opencv-js$/, replacement: resolve(import.meta.dirname, "src/reader/paddleStub.js") },
      { find: /^onnxruntime-web$/, replacement: resolve(import.meta.dirname, "src/reader/paddleStub.js") },
    ],
  },
  optimizeDeps: { exclude: ["@paddleocr/paddleocr-js"], include: ["@paddleocr/paddleocr-js > js-yaml", "@paddleocr/paddleocr-js > clipper-lib"] },
  build: {
    target: "es2022",
    rollupOptions: {
      // index.html is the intro page; the reader app lives at app/.
      input: {
        intro: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app/index.html"),
        privacy: resolve(import.meta.dirname, "privacy/index.html"),
        terms: resolve(import.meta.dirname, "terms/index.html"),
      },
    },
  },
});
