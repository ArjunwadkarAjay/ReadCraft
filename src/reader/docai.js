// Pages without usable text: which ones need reading, reading them with the
// provider chosen in Settings → Features (Sarvam Document AI, or any model that
// sees), and keeping what was read. The calls themselves are in src/providers;
// reading on this device is in ocr.js.
//
// Only pages that need it are sent. A page qualifies when:
//   scan     it has a picture but (almost) no text: a scanned page
//   garbled  its text is mostly unreadable (broken font encoding)
//   figure   it has proper text, but a large picture (a chart, a photographed
//            table, a diagram) whose content isn't in that text
// Pages with proper text and no large picture are never sent.
//
// What comes back per page is kept on this device (meta "docai-<id>"):
//   { text, blocks: [{ tag, box: [x1, y1, x2, y2] (0-1), text }] }
// (a model that sees gives no boxes: its page is one block)
// Tables become rows of "a | b | c", pictures a "[Picture: description]" line.
// The page text is used everywhere the book's text is used (Ask, Talk, Explain,
// Translate, search, jobs), and scanned pages get a selectable text layer.
import { local } from "../storage/local.js";
import { DOC_PAGES_PER_JOB } from "../providers/sarvam.js";
import { blobToDataUrl } from "../providers/util.js";
import { pageImage } from "./pageImage.js";
import { pdfOptions } from "./pdfjsAssets.js";

// Bumped when the page check changes, so books checked before are checked again.
export const CHECK_VERSION = 2;

// ---------- what was read ----------
export async function saved(bookId) {
  const r = await local.getMeta(`docai-${bookId}`).catch(() => null);
  return r && r.v === 1 ? r : { v: 1, check: null, pages: {}, dismissed: false };
}
export async function save(bookId, patch) {
  const next = { ...(await saved(bookId)), ...patch };
  await local.putMeta(`docai-${bookId}`, next, { quiet: true });
  return next;
}
export const forget = (bookId) => local.putMeta(`docai-${bookId}`, null, { quiet: true }).catch(() => {});

// Page texts with the read pages put in (pages: array, page 1 at index 0).
export async function overlay(bookId, pages) {
  const r = await saved(bookId);
  const out = pages.slice();
  for (const [n, p] of Object.entries(r.pages || {})) if (p?.text && Number(n) <= out.length) out[n - 1] = p.text;
  return out;
}

// ---------- which pages need reading ----------
const letters = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;
const bad = (s) => (s.match(/[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;

// Text from an old non-Unicode font (Kruti Dev, Chanakya, Walkman, ...): the
// PDF draws Devanagari (or another script) shapes, but the characters underneath
// are the Latin ones those fonts put the shapes on, so it reads as "ÒU, ¡Ò,Ê" or
// "Hkkjr ljdkj". Every reader shows such a page fine and copies it as nonsense;
// the only general fix is reading the page as a picture (OCR).
export function looksLegacy(text) {
  if (/[\u0900-\u0DFF\u0600-\u06FF]/.test(text)) return false; // real Indian-language or Arabic-script text
  const ns = text.replace(/\s/g, "");
  if (ns.length < 40) return false;
  // Accented Latin, Greek and symbols far beyond what any European language uses.
  const odd = (ns.match(/[\u00A0-\u024F\u0370-\u03FF\u2000-\u22FF]/g) || []).length;
  if (odd / ns.length > 0.2) return true;
  // ASCII-mapped fonts: "words" without vowels, or with ; [ ] ^ & inside them.
  const words = text.split(/\s+/).filter((w) => w.length >= 3 && /^[A-Za-z;[\]^&*~`|\\{}:'"<>=+@#%$!-]+$/.test(w) && /[A-Za-z]{2}/.test(w));
  if (words.length < 8) return false;
  const noVowel = words.filter((w) => !/[aeiouyAEIOUY]/.test(w)).length;
  const inner = words.filter((w) => /[A-Za-z][;[\]^&*~`|\\{}][A-Za-z]/.test(w)).length;
  return noVowel / words.length > 0.3 || inner / words.length > 0.15;
}

// Classify one pdf.js page. Uses its operator list (the same one drawing the
// page builds) to find pictures and how much of the page they cover.
export async function classifyPage(page, OPS) {
  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(" ");
  const nonSpace = text.replace(/\s/g, "").length;
  const L = letters(text);
  const [x0, y0, x1, y1] = page.view;
  const pageArea = Math.abs((x1 - x0) * (y1 - y0)) || 1;
  const cover = imageCover(await page.getOperatorList(), OPS) / pageArea;
  if (L < 30) return cover > 0.15 ? "scan" : null; // a blank page or a drawing made of lines: nothing to read
  if (nonSpace > 40 && (bad(text) / nonSpace > 0.25 || L / nonSpace < 0.45 || looksLegacy(text))) return "garbled";
  // An already-OCR'd scan has a full-page picture under plenty of text: fine as it is.
  if (cover >= 0.25 && !(cover > 0.85 && L >= 200)) return "figure";
  return null;
}

// Largest share of the page one picture covers (in page units squared).
function imageCover({ fnArray, argsArray }, OPS) {
  const PAINT = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup, OPS.paintJpegXObject].filter((x) => x != null));
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let best = 0;
  const mul = (m, a) => [m[0] * a[0] + m[2] * a[1], m[1] * a[0] + m[3] * a[1], m[0] * a[2] + m[2] * a[3], m[1] * a[2] + m[3] * a[3], m[0] * a[4] + m[2] * a[5] + m[4], m[1] * a[4] + m[3] * a[5] + m[5]];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (args?.[0]?.length === 6) ctm = mul(ctm, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (PAINT.has(fn)) best = Math.max(best, Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
  }
  return best;
}

// Check every page of an open pdf.js document. onProgress(done, total).
export async function checkPages(pdf, { OPS, signal, onProgress, pause, keep } = {}) {
  const out = { v: CHECK_VERSION, scan: [], garbled: [], figure: [], pages: pdf.numPages };
  for (let n = 1; n <= pdf.numPages; n++) {
    if (signal?.aborted) return null;
    const page = await pdf.getPage(n);
    const kind = await classifyPage(page, OPS).catch(() => null);
    if (kind) out[kind].push(n);
    if (!keep?.(n)) page.cleanup();
    onProgress?.(n, pdf.numPages);
    if (pause) await pause();
  }
  return out;
}

export const candidates = (check, read = {}) => (check ? [...check.scan, ...check.garbled, ...check.figure].filter((n) => !read[n]).sort((a, b) => a - b) : []);

// ---------- reading with a provider ----------
// Read the given pages (1-based) of a PDF with a page reader (ai.pageReader()).
// Returns { failed: [n] }; onPages({ n: result }) gets pages as they come back,
// so stopping halfway loses nothing already paid for. onProgress(done, total).
export function readPages(reader, { bytes, pdf, pages, language, signal, onProgress, onPages }) {
  const opts = { provider: reader.provider(), model: reader.model || undefined, pages, language: language === "auto" ? null : language, signal, onProgress, onPages };
  return reader.engine === "sarvam" ? readAsDocument({ ...opts, bytes }) : readAsImages({ ...opts, pdf });
}

// Document AI: files of up to 20 pages at a time.
async function readAsDocument({ provider, model, bytes, pages, language, signal, onProgress, onPages }) {
  const failed = [];
  for (let i = 0; i < pages.length; i += DOC_PAGES_PER_JOB) {
    const chunk = pages.slice(i, i + DOC_PAGES_PER_JOB);
    const r = await provider.readDocument({ file: await pagesFile(bytes, chunk), language, model, signal });
    if (r.error && pages.length === chunk.length) throw new Error(r.error);
    const got = {};
    for (const p of r.pages || []) {
      const n = chunk[(p.page_num || 0) - 1];
      if (!n || (p.status && !/^(completed|succeeded|success|ok)$/i.test(p.status))) continue;
      got[n] = pageResult(p);
    }
    failed.push(...chunk.filter((n) => !got[n]));
    if (Object.keys(got).length) await onPages?.(got);
    onProgress?.(Math.min(pages.length, i + chunk.length), pages.length);
  }
  return { failed };
}

// A model that sees: one page picture per request.
async function readAsImages({ provider, model, pdf, pages, language, signal, onProgress, onPages }) {
  const failed = [];
  for (const [i, n] of pages.entries()) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    try {
      const { blob } = await pageImage(pdf, n, { longSide: 2000, type: "image/jpeg", quality: 0.9 });
      const text = await provider.readImage({ image: await blobToDataUrl(blob), language, model, signal });
      if (text) await onPages?.({ [n]: textResult(text) });
      else failed.push(n);
    } catch (e) {
      // One bad page is left out; a refused key, a missing model, no credits or
      // nothing read so far would fail on every page: stop and say why.
      if (signal?.aborted || failed.length === i || [401, 402, 403, 404, 429].includes(e.status)) throw e;
      failed.push(n);
    }
    onProgress?.(i + 1, pages.length);
  }
  return { failed };
}

// A page read as plain text, without places on the page: one block over most of it.
export function textResult(text) {
  const words = text.replace(/^\[Picture: .*\]$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return { text, blocks: words ? [{ tag: "page", box: [0.06, 0.05, 0.94, 0.95], text: words }] : [] };
}

// A PDF holding just these pages (pdf-lib); if the file won't copy, the pages
// drawn as pictures in a ZIP, which Parse also takes.
async function pagesFile(bytes, pageNums) {
  try {
    const { PDFDocument } = await import("pdf-lib");
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const out = await PDFDocument.create();
    for (const p of await out.copyPages(src, pageNums.map((n) => n - 1))) out.addPage(p);
    return new File([await out.save()], "pages.pdf", { type: "application/pdf" });
  } catch {
    return pagesZip(bytes, pageNums);
  }
}

async function pagesZip(bytes, pageNums) {
  const pdfjsLib = await import("pdfjs-dist");
  const { zipSync } = await import("fflate");
  const task = pdfjsLib.getDocument(pdfOptions(bytes));
  try {
    const pdf = await task.promise;
    const files = {};
    for (const [i, n] of pageNums.entries()) {
      const { blob } = await pageImage(pdf, n, { longSide: 2000, maxScale: 3, type: "image/jpeg", quality: 0.9 });
      files[`page_${String(i + 1).padStart(3, "0")}.jpg`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    }
    return new File([zipSync(files)], "pages.zip", { type: "application/zip" });
  } finally {
    task.destroy();
  }
}

// ---------- turning blocks into text ----------
const PICTURE = { image: "Picture", photograph: "Photo", chart: "Chart", diagram: "Diagram", advertisement: "Advert", signature: "Signature" };
const SKIP = new Set(["page-number", "folio"]);

export function pageResult(p) {
  const blocks = (p.blocks || [])
    .slice()
    .sort((a, b) => (a.reading_order ?? 0) - (b.reading_order ?? 0))
    .filter((b) => !SKIP.has(b.layout_tag) && (b.text || "").trim())
    .map((b) => {
      const tag = b.layout_tag || "paragraph";
      const text = /<table/i.test(b.text) ? tableText(b.text) : plain(b.text);
      return { tag, box: b.bbox_norm, text: PICTURE[tag] ? `[${PICTURE[tag]}: ${text}]` : text };
    });
  return { text: blocks.map((b) => b.text).join("\n\n"), blocks };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unent = (s) => s.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
const plain = (s) =>
  unent(String(s).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// An HTML table as rows of "cell | cell".
export function tableText(html) {
  const rows = [...String(html).matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => plain(c[1]).replace(/\s*\n\s*/g, " ")));
  return rows.length ? rows.map((r) => r.join(" | ")).join("\n") : plain(html);
}
