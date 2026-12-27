// Pages without usable text, read with Sarvam Document AI (Parse, on Sarvam Vision).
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
// Tables become rows of "a | b | c", pictures a "[Picture: description]" line.
// The page text is used everywhere the book's text is used (Ask, Talk, Explain,
// Translate, search, jobs), and scanned pages get a selectable text layer.
import { local } from "../storage/local.js";
import { pdfOptions } from "./pdfjsAssets.js";

// Bumped when the page check changes, so books checked before are checked again.
export const CHECK_VERSION = 2;
export const PRICE_PER_PAGE = 0.5; // rupees, pay as you go (docs.sarvam.ai/doc-ai/resources/pricing)
const PAGES_PER_JOB = 20; // Parse's limit per request
const POLL_MS = 3000;
const DONE = new Set(["completed", "partially_completed", "failed", "rejected"]);
// Languages Parse reads (BCP-47).
const LANGS = new Set("hi-IN en-IN bn-IN gu-IN kn-IN ml-IN mr-IN od-IN pa-IN ta-IN te-IN ur-IN as-IN brx-IN doi-IN ks-IN kok-IN mai-IN mni-IN ne-IN sa-IN sat-IN sd-IN".split(" "));
export const parseLanguage = (code) => (code === "or-IN" ? "od-IN" : LANGS.has(code) ? code : null);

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

// ---------- Sarvam Document AI ----------
// Read the given pages (1-based) of a PDF. Returns { pages: { n: {...} }, failed: [n] }.
// onProgress(done, total) counts pages.
export async function readPages(bytes, pageNums, { conn, language, signal, onProgress, onPages, toFile } = {}) {
  const base = (conn.baseUrl || "https://api.sarvam.ai").replace(/\/$/, "");
  const call = async (path, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(`${base}${path}`, { ...init, signal, headers: { "api-subscription-key": conn.apiKey, ...(init.headers || {}) } });
      } catch (e) {
        // The browser gives no detail for a request that never got a response: usually CORS or a network block.
        if (e?.name === "AbortError") throw e;
        throw new Error(`Couldn't reach Sarvam Document AI from this browser (${new URL(base).host}). It may be blocked by CORS or the network. Settings → AI providers → baseUrl can point to your own proxy.`);
      }
      if (res.status === 429 && attempt < 4) {
        await wait(Math.min(60, Number(res.headers.get("Retry-After")) || 5 * (attempt + 1)) * 1000, signal);
        continue;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorText(res.status, body));
      return body;
    }
  };
  const result = { pages: {}, failed: [] };
  let done = 0;
  for (let i = 0; i < pageNums.length; i += PAGES_PER_JOB) {
    const chunk = pageNums.slice(i, i + PAGES_PER_JOB);
    const file = await (toFile || pagesFile)(bytes, chunk);
    const form = new FormData();
    form.append("file", file);
    form.append("output_format", "md");
    if (language) form.append("language", language);
    const job = await call("/doc-ai/v1/job/parse", { method: "POST", body: form });
    let status = job.status;
    while (!DONE.has(status)) {
      await wait(POLL_MS, signal);
      status = (await call(`/doc-ai/v1/job/${encodeURIComponent(job.job_id)}/status`)).status;
    }
    if (status === "failed" || status === "rejected") {
      const r = await call(`/doc-ai/v1/job/${encodeURIComponent(job.job_id)}/results`).catch(() => null);
      const why = r?.documents?.[0]?.error?.message || r?.documents?.[0]?.error || status;
      if (pageNums.length === chunk.length) throw new Error(`Sarvam Document AI: ${typeof why === "string" ? why : status}`);
      result.failed.push(...chunk);
    } else {
      const r = await call(`/doc-ai/v1/job/${encodeURIComponent(job.job_id)}/results`);
      const got = {};
      for (const p of r.documents?.[0]?.pages || []) {
        const n = chunk[(p.page_num || 0) - 1];
        if (!n || (p.status && !/^(completed|succeeded|success|ok)$/i.test(p.status))) continue;
        got[n] = pageResult(p);
      }
      Object.assign(result.pages, got);
      result.failed.push(...chunk.filter((n) => !got[n]));
      // Kept as each part finishes, so stopping halfway loses nothing already paid for.
      await onPages?.(got);
    }
    done += chunk.length;
    onProgress?.(done, pageNums.length);
  }
  return result;
}

function errorText(status, body) {
  const msg = body?.error?.message || body?.message || body?.detail || body?.title || "";
  if (status === 401 || status === 403) return "Sarvam refused the API key. Check it in Settings → AI providers.";
  if (status === 402) return "Your Sarvam account has no credits left. Add credits at indus.sarvam.ai.";
  if (status === 429) return "Sarvam is busy (rate limit). Try again in a minute.";
  return `Sarvam Document AI: ${typeof msg === "string" && msg ? msg : `HTTP ${status}`}`;
}

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Stopped", "AbortError"));
    const tm = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(tm), reject(new DOMException("Stopped", "AbortError"))), { once: true });
  });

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
      const page = await pdf.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 2000 / Math.max(vp1.width, vp1.height)) });
      const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas, viewport }).promise;
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
      files[`page_${String(i + 1).padStart(3, "0")}.jpg`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      page.cleanup();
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
