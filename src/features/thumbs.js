// Library cards show each book's first page (or its cover picture) as a small
// image. Thumbnails are made once, kept on this device next to the book
// (meta "thumb-<id>", encrypted like everything else when a passphrase is set),
// and never synced: any device can remake them from the book.
import { local } from "../storage/local.js";
import { pdfOptions } from "../reader/pdfjsAssets.js";
import { detectFormat } from "../formats/index.js";

const W = 360; // px, enough for a sharp card on a 2x screen
const key = (id) => `thumb-${id}`;
const memo = new Map(); // id -> data URL | null (no thumbnail possible)
const waiting = new Map(); // id -> Promise
const listeners = new Set();
let chain = Promise.resolve(); // one at a time: rendering is heavy

export const onThumb = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export const thumbOf = (id) => memo.get(id);

export async function forgetThumb(id) {
  memo.delete(id);
  await local.putMeta(key(id), null, { quiet: true }).catch(() => {});
}

// The thumbnail for a book: from the cache, or made from its file if that's on
// this device. Resolves to a data URL or null.
export function loadThumb(book, bytes) {
  if (memo.has(book.id)) return Promise.resolve(memo.get(book.id));
  if (waiting.has(book.id)) return waiting.get(book.id);
  const job = (async () => {
    const kept = await local.getMeta(key(book.id)).catch(() => null);
    if (kept) return kept;
    const run = chain.then(async () => {
      const file = bytes || (await local.getFile(book.id).catch(() => null));
      if (!file) return undefined; // not downloaded yet: try again later
      const url = await makeThumb(file, book).catch((e) => (console.warn("thumbnail", e), null));
      await local.putMeta(key(book.id), url || "none", { quiet: true }).catch(() => {});
      return url;
    });
    chain = run.catch(() => {});
    return run;
  })().then((url) => {
    waiting.delete(book.id);
    if (url === undefined) return null;
    const v = url === "none" ? null : url;
    memo.set(book.id, v);
    listeners.forEach((fn) => fn(book.id, v));
    return v;
  });
  waiting.set(book.id, job);
  return job;
}

async function makeThumb(bytes, book) {
  const format = book.format || detectFormat(bytes, book.title);
  if (format === "pdf") return pdfThumb(bytes, book.rotation || 0);
  const { openFlowBook } = await import("../formats/index.js");
  const flow = await openFlowBook(bytes, format);
  const firstImg = flow.cover || flow.pages.slice(0, 2).map((p) => /<img[^>]+src="(data:image\/[^"]+)"/.exec(p.html)?.[1]).find(Boolean);
  if (firstImg) return imageThumb(firstImg);
  return textThumb(flow.title || book.title.replace(/\.[a-z0-9]+$/i, ""), flow.pages[0]?.text || "");
}

async function pdfThumb(bytes, rotation) {
  const pdfjsLib = await import("pdfjs-dist");
  const task = pdfjsLib.getDocument(pdfOptions(bytes));
  const pdf = await task.promise;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const viewport = page.getViewport({ scale: W / base.width, rotation: (page.rotate + rotation) % 360 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    task.destroy();
  }
}

async function imageThumb(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, W / img.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

// A book without pictures: its title and opening lines on a small white page.
function textThumb(title, text) {
  const w = W, h = Math.round(W * 1.3), pad = 30;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  const font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  let y = pad + 6;
  const lines = (str, size, weight, color, max) => {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    let line = "";
    let n = 0;
    for (const word of str.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > w - pad * 2 && line) {
        y += size * 1.35;
        ctx.fillText(line, pad, y);
        line = word;
        if (++n >= max) return;
      } else line = next;
    }
    if (line) (y += size * 1.35), ctx.fillText(line, pad, y);
  };
  lines(title, 26, 700, "#111", 3);
  y += 14;
  lines(text.slice(0, 600), 13, 400, "#666", Math.min(9, Math.floor((h - y - pad) / (13 * 1.5))));
  return canvas.toDataURL("image/jpeg", 0.85);
}
