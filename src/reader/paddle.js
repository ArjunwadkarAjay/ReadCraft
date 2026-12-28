// PaddleOCR in the browser (@paddleocr/paddleocr-js): the default way to read
// pages on this device. ocr.js calls this, and hands the languages PaddleOCR
// has no model for (Kannada, Bengali, Gujarati, ...) to Tesseract.
//
// The engine runs in a worker. Its models (one to find lines, 10 MB, and one
// per writing system to read them, 8 to 21 MB) come from Hugging Face the first
// time and are kept by the browser (Cache Storage); its WebAssembly comes from
// jsDelivr. Nothing about the book leaves the device.
import { PADDLE_DETECT, PADDLE_MODELS } from "./paddleModels.js";

const HOST = "https://huggingface.co/PaddlePaddle";
const CACHE = "readcraft-paddleocr";
// The version the package's worker was built with (see its dist/index.mjs).
const WASM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/";

// A file dropped on the way, or a busy server, shouldn't cost the book its
// better reader: try again, twice, before ocr.js turns to Tesseract.
export async function again(fn, signal, waits = [1500, 4000]) {
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (e) {
      if (i >= waits.length || signal?.aborted || e.name === "AbortError" || e.final) throw e;
      console.info("PaddleOCR: trying again after", e?.message || e);
      await new Promise((r) => setTimeout(r, waits[i]));
      signal?.throwIfAborted();
    }
  }
}

// size: what the whole file must be. A copy cut short is never kept or used.
async function download(url, { size, onBytes, signal }) {
  const store = await globalThis.caches?.open(CACHE).catch(() => null);
  const hit = await store?.match(url);
  if (hit) {
    const kept = new Uint8Array(await hit.arrayBuffer());
    if (!size || kept.length === size) return kept;
    await store.delete(url);
  }
  return again(async () => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw Object.assign(new Error(`PaddleOCR model: HTTP ${res.status}`), { final: res.status < 500 && res.status !== 429 });
    const chunks = [];
    let got = 0;
    try {
      const reader = res.body.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        chunks.push(r.value);
        got += r.value.length;
        onBytes?.(r.value.length);
      }
      if (size && got !== size) throw new Error(`PaddleOCR model: ${got} of ${size} bytes`);
    } catch (e) {
      onBytes?.(-got); // starts over
      throw e;
    }
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    await store?.put(url, new Response(bytes)).catch(() => {}); // no room: downloaded again next time
    return bytes;
  }, signal);
}

// The engine takes a model as one .tar holding these files.
function tar(files) {
  const enc = new TextEncoder();
  const parts = [];
  for (const [name, bytes] of files) {
    const head = new Uint8Array(512);
    const put = (s, at) => head.set(enc.encode(s), at);
    put(name, 0);
    put("0000644\0", 100);
    put(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124);
    put("        ", 148); // the checksum counts its own field as spaces
    put("0", 156);
    put("ustar\0", 257);
    put("00", 263);
    put(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
    parts.push(head, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
  }
  return new Blob([...parts, new Uint8Array(1024)]);
}

// Start the engine with one of PADDLE_MODELS. onDownload(pct) while files arrive.
export async function startPaddle(key, { onDownload, signal } = {}) {
  const models = [PADDLE_DETECT, PADDLE_MODELS[key]];
  const total = models.reduce((a, m) => a + m.bytes, 0);
  let got = 0;
  const onBytes = (n) => onDownload?.(Math.min(100, Math.round(((got += n) / total) * 100)));
  const [{ PaddleOCR }, ...tars] = await Promise.all([
    import("@paddleocr/paddleocr-js"),
    ...models.map(async (m) => {
      const base = `${HOST}/${m.name}_onnx/resolve/${m.rev}`;
      const [onnx, yml] = await Promise.all([download(`${base}/inference.onnx`, { size: m.bytes, onBytes, signal }), download(`${base}/inference.yml`, { signal })]);
      return tar([["inference.onnx", onnx], ["inference.yml", yml]]);
    }),
  ]);
  const start = async (backend) => {
    const [det, rec] = tars.map((b) => URL.createObjectURL(b));
    try {
      return await PaddleOCR.create({
        worker: true,
        textDetectionModelName: models[0].name,
        textDetectionModelAsset: { url: det },
        textRecognitionModelName: models[1].name,
        textRecognitionModelAsset: { url: rec },
        textRecognitionBatchSize: 6,
        ortOptions: { backend, wasmPaths: WASM },
      });
    } finally {
      URL.revokeObjectURL(det);
      URL.revokeObjectURL(rec);
    }
  };
  // "auto" is the graphics card (WebGPU) when there is one, else the processor.
  // Its own files come from jsDelivr as it starts, so that is tried again too.
  let ocr = await again((i) => start(i < 2 ? "auto" : "wasm"), signal);
  let onCpu = false;
  const predict = async (blob) => (await ocr.predict(blob, { textDetLimitSideLen: 1600, textDetLimitType: "max" }))[0];
  return {
    // The lines on a picture: { items: [{ poly, text, score }], image: { width, height } }.
    async read(blob) {
      try {
        return await predict(blob);
      } catch (e) {
        if (onCpu || signal?.aborted) throw e;
        // Some graphics drivers fail while running: carry on with the processor.
        onCpu = true;
        ocr.dispose().catch(() => {});
        ocr = await start("wasm");
        return predict(blob);
      }
    },
    stop: () => ocr.dispose().catch(() => {}),
  };
}

// ---------- from lines to a page ----------

// Arabic-script models give a line in the order it is seen, left to right. Put
// it in reading order, keeping numbers and Latin words as they are.
const LTR_RUN = /[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9]+(?:[ .,:/%+*@_-]*[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9]+)*|[\s\S]/gu;
const MIRROR = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "«": "»", "»": "«", "<": ">", ">": "<" };
export const toReadingOrder = (s) => (/[\u0590-\u08FF]/.test(s) ? (s.match(LTR_RUN) || []).reverse().map((c) => MIRROR[c] || c).join("") : s);

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] || 0;

// Pieces of one printed line that were found apart (a wide space) make one line again.
function joinPieces(lines, rtl) {
  const out = [];
  for (const l of [...lines].sort((a, b) => a.x0 - b.x0)) {
    const h = l.y1 - l.y0;
    const mate = out.find((m) => {
      const overlap = Math.min(m.y1, l.y1) - Math.max(m.y0, l.y0);
      const gap = l.x0 - m.x1;
      return overlap > 0.6 * Math.min(h, m.y1 - m.y0) && gap > -0.5 * h && gap < 0.9 * h;
    });
    if (!mate) {
      out.push({ ...l });
      continue;
    }
    const [n, m] = [l.text.length, mate.text.length];
    Object.assign(mate, {
      text: rtl ? `${l.text} ${mate.text}` : `${mate.text} ${l.text}`,
      score: (l.score * n + mate.score * m) / (n + m || 1),
      x1: Math.max(mate.x1, l.x1),
      y0: Math.min(mate.y0, l.y0),
      y1: Math.max(mate.y1, l.y1),
    });
  }
  return out;
}

// The widest empty band across `lines` on one axis: [size, where], or null.
function widestGap(lines, lo, hi) {
  const s = [...lines].sort((a, b) => a[lo] - b[lo]);
  let end = s[0][hi];
  let best = null;
  for (const l of s.slice(1)) {
    if (l[lo] - end > (best?.[0] || 0)) best = [l[lo] - end, (l[lo] + end) / 2];
    end = Math.max(end, l[hi]);
  }
  return best;
}

// Reading order: columns one after the other, with headings that span them kept in place.
function inOrder(lines, h, rtl) {
  if (lines.length < 2) return lines;
  const col = widestGap(lines, "x0", "x1");
  if (col && col[0] > 0.8 * h) {
    const left = lines.filter((l) => l.x1 <= col[1]);
    const right = lines.filter((l) => l.x0 >= col[1]);
    if (left.length > 2 && right.length > 2) return (rtl ? [right, left] : [left, right]).flatMap((part) => inOrder(part, h, rtl));
  }
  const row = widestGap(lines, "y0", "y1");
  if (row) return [lines.filter((l) => l.y1 <= row[1]), lines.filter((l) => l.y0 >= row[1])].flatMap((part) => inOrder(part, h, rtl));
  // Nothing to cut between: rows from top to bottom.
  return [...lines].sort((a, b) => (Math.abs(a.y0 + a.y1 - b.y0 - b.y1) < h ? (rtl ? b.x0 - a.x0 : a.x0 - b.x0) : a.y0 + a.y1 - b.y0 - b.y1));
}

// Where each word is within its line: PaddleOCR boxes whole lines, so share the
// line's width between its words as a font would.
let ctx;
function wordBoxes({ text, x0, y0, x1, y1 }, w, h, rtl) {
  ctx ??= new OffscreenCanvas(8, 8).getContext("2d");
  ctx.font = "32px serif";
  const words = text.split(/\s+/).filter(Boolean);
  const sizes = words.map((t) => ctx.measureText(t).width || 1);
  const space = ctx.measureText(" ").width || 8;
  const unit = (x1 - x0) / (sizes.reduce((a, b) => a + b, 0) + space * (words.length - 1));
  let at = 0;
  return words.map((t, i) => {
    const from = at * unit;
    const to = (at + sizes[i]) * unit;
    at += sizes[i] + space;
    const [a, b] = rtl ? [x1 - to, x1 - from] : [x0 + from, x0 + to];
    return { t, box: [a / w, y0 / h, b / w, y1 / h] };
  });
}

// A page read this badly keeps its own text and is offered to a better reader.
const CLEAR_ENOUGH = 60;

// The engine's lines → { text, blocks, conf }, the shape ocr.js and docai.js share.
export function paddleResult({ items, image: { width: w, height: h } }, { rtl = false } = {}) {
  const found = items
    .filter((i) => i.text.trim() && i.score > 0.3)
    .map((i) => {
      const xs = i.poly.map((p) => p[0]);
      const ys = i.poly.map((p) => p[1]);
      const clamp = (v, max) => Math.min(max, Math.max(0, v));
      return { text: (rtl ? toReadingOrder(i.text) : i.text).trim(), score: i.score, x0: clamp(Math.min(...xs), w), x1: clamp(Math.max(...xs), w), y0: clamp(Math.min(...ys), h), y1: clamp(Math.max(...ys), h) };
    });
  const chars = found.reduce((a, l) => a + l.text.length, 0);
  const conf = Math.round((100 * found.reduce((a, l) => a + l.score * l.text.length, 0)) / (chars || 1));
  if (chars < 8 || conf < CLEAR_ENOUGH) return { unclear: true, conf: chars ? conf : 0, text: "", blocks: [] };

  const size = median(found.map((l) => l.y1 - l.y0));
  const lines = inOrder(joinPieces(found, rtl), size, rtl);
  const blocks = lines.map((l) => ({ tag: "line", box: [l.x0 / w, l.y0 / h, l.x1 / w, l.y1 / h], text: l.text, words: wordBoxes(l, w, h, rtl) }));

  // Lines of a paragraph wrap: join them. A new one starts after a bigger gap,
  // in a new column, or after a line that ends early with a full stop.
  const step = median(lines.slice(1).map((l, i) => l.y0 - lines[i].y0).filter((d) => d > 0)) || size * 1.5;
  const paras = [];
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    const width = prev && Math.max(prev.x1, l.x1) - Math.min(prev.x0, l.x0);
    const early = prev && (rtl ? prev.x0 - Math.min(prev.x0, l.x0) : Math.max(prev.x1, l.x1) - prev.x1) > 0.12 * width && /[.!?।॥۔؟:]["'”’)]*$/.test(prev.text);
    if (!prev || l.y0 - prev.y0 > 1.45 * step || l.y0 < prev.y0 - size * 0.5 || early) paras.push([l.text]);
    else paras.at(-1).push(l.text);
  });
  const text = paras.map((p) => p.join(" ").replace(/(\p{Ll})- (\p{Ll})/gu, "$1$2")).join("\n\n");
  return { text, blocks, conf };
}
