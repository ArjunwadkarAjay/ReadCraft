// One search for the whole app: the library page, Ask, Talk, notes, jobs and
// browser agents all use it.
//
// What is searched: each book's text, split into passages of a few hundred
// words (with page numbers), and the reader's notes (highlights, explanations,
// summaries, answers, rewrites, translations).
//
// How:
//   words    BM25 keyword ranking. Always on, needs no AI; the text is read from
//            the book file once and kept on this device (meta "text-<id>").
//   meaning  embeddings (see embed.js), opt-in per book. Vectors are kept on this
//            device (meta "vec-<id>"), tagged with the model that made them.
// Both rankings are merged (reciprocal rank fusion), so a passage that matches
// the words and the meaning comes first.
import { local } from "../storage/local.js";
import { pdfOptions } from "../reader/pdfjsAssets.js";
import { detectFormat } from "../formats/index.js";
import { embedder } from "./embed.js";
import { normalize } from "../providers/util.js";
import { overlay } from "../reader/docai.js";

const PASSAGE = 900; // characters, about 150 words; passages overlap a little
const OVERLAP = 150;

let source = { books: () => local.listBooks(), live: () => null };
// books(): every book (with notes). live(id): { numPages, getPageText } when that
// book is open, so its text needn't be read twice.
export function configure(next) {
  source = { ...source, ...next };
}

// ---------- page text ----------
const texts = new Map(); // id -> string[] (pages)
const reading = new Map(); // id -> Promise
let chain = Promise.resolve();

export async function pageTexts(book, { onProgress } = {}) {
  if (texts.has(book.id)) return texts.get(book.id);
  if (reading.has(book.id)) return reading.get(book.id);
  const job = (async () => {
    const kept = await local.getMeta(`text-${book.id}`).catch(() => null);
    // Pages read with Document AI (scans, pictures, tables) replace the PDF's own text.
    if (kept?.pages) return overlay(book.id, kept.pages);
    const live = source.live(book.id);
    let pages;
    if (live) {
      pages = [];
      for (let p = 1; p <= live.numPages; p++) {
        pages.push(await live.getPageText(p).catch(() => ""));
        onProgress?.(p, live.numPages);
      }
    } else {
      const run = chain.then(async () => {
        const bytes = await local.getFile(book.id).catch(() => null);
        if (!bytes) return null; // only in connected storage so far
        return extract(bytes, book, onProgress);
      });
      chain = run.catch(() => {});
      pages = await run;
      if (!pages) return null;
    }
    await local.putMeta(`text-${book.id}`, { v: 1, pages }, { quiet: true }).catch(() => {});
    return overlay(book.id, pages);
  })().then(
    (pages) => {
      reading.delete(book.id);
      if (pages) texts.set(book.id, pages);
      return pages;
    },
    (e) => {
      reading.delete(book.id);
      console.warn("search: could not read", book.title, e);
      return null;
    },
  );
  reading.set(book.id, job);
  return job;
}

async function extract(bytes, book, onProgress) {
  const format = book.format || detectFormat(bytes, book.title);
  if (format !== "pdf") {
    const { openFlowBook } = await import("../formats/index.js");
    const flow = await openFlowBook(bytes, format);
    return flow.pages.map((p) => p.text || "");
  }
  const pdfjsLib = await import("pdfjs-dist");
  const task = pdfjsLib.getDocument(pdfOptions(bytes));
  try {
    const pdf = await task.promise;
    const out = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const tc = await (await pdf.getPage(n)).getTextContent();
      out.push(tc.items.map((i) => i.str + (i.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim());
      onProgress?.(n, pdf.numPages);
    }
    return out;
  } finally {
    task.destroy();
  }
}

// ---------- documents ----------
export function passagesOf(pages) {
  const out = [];
  pages.forEach((text, i) => {
    const t = (text || "").replace(/\s+/g, " ").trim();
    if (!t) return;
    let start = 0;
    let n = 0;
    while (start < t.length) {
      let end = Math.min(t.length, start + PASSAGE);
      if (end < t.length) {
        const cut = t.lastIndexOf(". ", end);
        if (cut > start + PASSAGE * 0.5) end = cut + 1;
      }
      out.push({ key: `p:${i + 1}:${n++}`, type: "page", page: i + 1, text: t.slice(start, end).trim() });
      if (end >= t.length) break;
      // Overlap a little with the previous passage, starting at a word.
      const back = t.indexOf(" ", end - OVERLAP);
      start = back > start && back < end ? back + 1 : end;
    }
  });
  return out;
}

const noteText = (n) => [n.quote, n.note].filter(Boolean).join("\n").trim();
const notesOf = (book) => (book.notes || []).filter((n) => noteText(n)).map((n) => ({ key: `n:${n.id}`, type: "note", page: n.page, kind: n.kind, noteId: n.id, text: noteText(n) }));

// ---------- words (BM25) ----------
const STOP = new Set("the a an and or of to in on for is are was were be been it its this that these those with as at by from what which who whom how why when where does do did can could should would will about into than then there their they them you your i me my we our he she his her not no".split(" "));
export function tokenize(text) {
  return (text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}\p{M}]+/gu) || []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
}
// A light English stem so "plants" finds "plant"; other scripts are left as they are.
function stem(w) {
  if (!/^[a-z]+$/.test(w) || w.length < 5) return w;
  return w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") || w;
}

const indexes = new Map(); // id -> { sig, docs: [{...doc, tf: Map, len}], df: Map }
function bookIndex(book, pages) {
  const sig = `${pages ? pages.length : 0}:${hash((book.notes || []).map((n) => n.id + noteText(n)).join("|"))}`;
  const hit = indexes.get(book.id);
  if (hit?.sig === sig) return hit;
  const docs = [...(pages ? passagesOf(pages) : []), ...notesOf(book)].map((d) => {
    const toks = tokenize(d.text);
    const tf = new Map();
    for (const w of toks) tf.set(w, (tf.get(w) || 0) + 1);
    return { ...d, bookId: book.id, title: book.title, tf, len: toks.length };
  });
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  const ix = { sig, docs, df };
  indexes.set(book.id, ix);
  return ix;
}

function bm25(qTokens, ixs) {
  const N = ixs.reduce((s, ix) => s + ix.docs.length, 0);
  if (!N || !qTokens.length) return [];
  const avg = ixs.reduce((s, ix) => s + ix.docs.reduce((a, d) => a + d.len, 0), 0) / N || 1;
  const idf = new Map();
  for (const w of new Set(qTokens)) {
    const df = ixs.reduce((s, ix) => s + (ix.df.get(w) || 0), 0);
    if (df) idf.set(w, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
  }
  if (!idf.size) return [];
  const k1 = 1.2;
  const b = 0.75;
  const out = [];
  for (const ix of ixs)
    for (const d of ix.docs) {
      let s = 0;
      let matched = 0;
      for (const [w, i] of idf) {
        const f = d.tf.get(w);
        if (!f) continue;
        matched++;
        s += (i * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg));
      }
      // Passages that hold more of the question's words rank higher.
      if (s) out.push({ d, s: s * (1 + matched / idf.size) });
    }
  return out.sort((x, y) => y.s - x.s);
}

// ---------- meaning (vectors) ----------
const vecs = new Map(); // id -> { model, items: Map key -> { h, v: Float32Array } }
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};
const enc = (v) => {
  const b = new Uint8Array(new Float32Array(v).buffer);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const dec = (s) => {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new Float32Array(b.buffer);
};

async function loadVecs(id) {
  if (vecs.has(id)) return vecs.get(id);
  const kept = await local.getMeta(`vec-${id}`).catch(() => null);
  const v = kept?.model ? { model: kept.model, items: new Map(Object.entries(kept.items).map(([k, x]) => [k, { h: x.h, v: dec(x.v) }])) } : null;
  vecs.set(id, v);
  return v;
}
async function saveVecs(id) {
  const v = vecs.get(id);
  if (!v) return local.putMeta(`vec-${id}`, null, { quiet: true });
  const items = {};
  for (const [k, x] of v.items) items[k] = { h: x.h, v: enc(x.v) };
  await local.putMeta(`vec-${id}`, { model: v.model, items }, { quiet: true });
}

// What meaning search needs for a book: how much text, how many requests.
export async function estimate(book) {
  const pages = await pageTexts(book);
  const docs = [...(pages ? passagesOf(pages) : []), ...notesOf(book)];
  const emb = embedder();
  const chars = docs.reduce((s, d) => s + d.text.length, 0);
  return { passages: docs.length, pages: pages?.length || 0, chars, tokens: Math.round(chars / 4), requests: emb ? Math.ceil(docs.length / emb.batch) : 0, embedder: emb, missingFile: !pages };
}

// Is this book searchable by meaning with the current model? { done, total } or null.
export async function meaningStatus(book) {
  const emb = embedder();
  const v = await loadVecs(book.id);
  if (!emb || !v || v.model !== emb.id) return null;
  return { done: v.items.size, model: v.model };
}

// Embed what's missing for a book (all passages and notes). Resumable: saved as
// it goes. onProgress(done, total).
export async function indexMeaning(book, { onProgress, signal } = {}) {
  const emb = embedder();
  if (!emb) throw new Error("Meaning search is off. Turn it on in Settings → Search.");
  const pages = await pageTexts(book);
  if (!pages) throw new Error("This book's file isn't on this device yet. Open it once, then try again.");
  let v = await loadVecs(book.id);
  if (!v || v.model !== emb.id) vecs.set(book.id, (v = { model: emb.id, items: new Map() }));
  const docs = [...passagesOf(pages), ...notesOf(book)];
  const todo = docs.filter((d) => v.items.get(d.key)?.h !== hash(d.text));
  const live = new Set(docs.map((d) => d.key));
  for (const k of [...v.items.keys()]) if (!live.has(k)) v.items.delete(k);
  let done = docs.length - todo.length;
  onProgress?.(done, docs.length);
  let unsaved = 0;
  for (let i = 0; i < todo.length; i += emb.batch) {
    if (signal?.aborted) break;
    const part = todo.slice(i, i + emb.batch);
    const out = await emb.embed(part.map((d) => d.text.slice(0, 2000)), "passage");
    part.forEach((d, j) => v.items.set(d.key, { h: hash(d.text), v: Float32Array.from(normalize(out[j])) }));
    done += part.length;
    onProgress?.(done, docs.length);
    if ((unsaved += part.length) >= 128) await saveVecs(book.id), (unsaved = 0);
  }
  await saveVecs(book.id);
  return { done, total: docs.length };
}

export async function forgetMeaning(id) {
  vecs.set(id, null);
  await local.putMeta(`vec-${id}`, null, { quiet: true }).catch(() => {});
}

// A deleted book: drop its text and vectors.
// The book's page text changed (pages read with Document AI): read it again.
export function forgetText(id) {
  texts.delete(id);
  indexes.delete(id);
}

export async function forgetBook(id) {
  texts.delete(id);
  indexes.delete(id);
  vecs.delete(id);
  await local.putMeta(`text-${id}`, null, { quiet: true }).catch(() => {});
  await local.putMeta(`vec-${id}`, null, { quiet: true }).catch(() => {});
}

// Notes added since a book was indexed are embedded on the next search (few, quick).
async function freshNotes(book, v, emb) {
  const todo = notesOf(book).filter((d) => v.items.get(d.key)?.h !== hash(d.text)).slice(0, 64);
  if (!todo.length) return;
  const out = await emb.embed(todo.map((d) => d.text.slice(0, 2000)), "passage");
  todo.forEach((d, j) => v.items.set(d.key, { h: hash(d.text), v: Float32Array.from(normalize(out[j])) }));
  saveVecs(book.id).catch(() => {});
}

// ---------- search ----------
/**
 * query: what to look for. books: ids to search (default: all). types: "page"
 * (book text) and/or "note". Returns hits, best first:
 * { key, bookId, title, page, type, kind?, noteId?, text, snippet, score, by: ["words"|"meaning"] }
 * and info: { books, unread (files not on this device), meaningBooks }.
 */
export async function search(query, { books: ids = null, types = ["page", "note"], limit = 20, onProgress } = {}) {
  const q = query.trim();
  const all = await source.books();
  const books = ids ? all.filter((b) => ids.includes(b.id)) : all;
  const wantPages = types.includes("page");
  const ixs = [];
  let unread = 0;
  for (let i = 0; i < books.length; i++) {
    const pages = wantPages ? await pageTexts(books[i]) : null;
    if (wantPages && !pages) unread++;
    ixs.push(bookIndex(books[i], pages));
    onProgress?.(i + 1, books.length);
  }
  const info = { books: books.length, unread, meaningBooks: 0 };
  if (!q) return { hits: [], info };
  const allowed = (d) => types.includes(d.type);
  const qTokens = tokenize(q);
  const words = bm25(qTokens, ixs).filter((x) => allowed(x.d)).slice(0, 60);

  // Meaning: books that have vectors from the current model.
  let meaning = [];
  const emb = embedder();
  if (emb) {
    const ready = [];
    for (const b of books) {
      const v = await loadVecs(b.id);
      if (v?.model === emb.id) ready.push([b, v]);
    }
    info.meaningBooks = ready.length;
    if (ready.length) {
      try {
        for (const [b, v] of ready) await freshNotes(b, v, emb);
        const [qv] = await emb.embed([q], "query");
        const qn = Float32Array.from(normalize(qv));
        const byKey = new Map();
        for (const ix of ixs) for (const d of ix.docs) byKey.set(`${d.bookId}|${d.key}`, d);
        for (const [b, v] of ready)
          for (const [k, x] of v.items) {
            const d = byKey.get(`${b.id}|${k}`);
            if (!d || !allowed(d)) continue;
            let s = 0;
            for (let i = 0; i < qn.length; i++) s += qn[i] * x.v[i];
            meaning.push({ d, s });
          }
        meaning.sort((a, b) => b.s - a.s);
        const top = meaning[0]?.s ?? 0;
        meaning = meaning.filter((m) => m.s >= top - 0.12).slice(0, 40);
      } catch (e) {
        console.warn("meaning search", e);
        info.meaningError = e.message;
        meaning = [];
      }
    }
  }

  // Reciprocal rank fusion.
  const fused = new Map();
  const add = (list, by) =>
    list.forEach(({ d }, rank) => {
      const id = `${d.bookId}|${d.key}`;
      const f = fused.get(id) || { d, score: 0, by: [] };
      f.score += 1 / (60 + rank);
      f.by.push(by);
      fused.set(id, f);
    });
  add(words, "words");
  add(meaning, "meaning");
  const hits = [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ d, score, by }) => ({ key: d.key, bookId: d.bookId, title: d.title, page: d.page, type: d.type, kind: d.kind, noteId: d.noteId, text: d.text, snippet: snippet(d.text, qTokens), score, by }));
  return { hits, info };
}

// A short piece of the text around the first matching word.
export function snippet(text, qTokens, size = 220) {
  const low = text.toLowerCase();
  let at = -1;
  for (const w of qTokens) {
    const i = low.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0 || text.length <= size) return text.slice(0, size) + (text.length > size ? "…" : "");
  const from = at > 60 ? text.lastIndexOf(" ", at - 60) + 1 : 0;
  return (from ? "…" : "") + text.slice(from, from + size).trim() + (from + size < text.length ? "…" : "");
}

// Passages for an AI answer, numbered so the answer can cite them: [S1], [S2]…
// keep: hits that must be included (e.g. the page the reader is on).
export async function retrieve(query, { books, types, limit = 8, budget = 7000, keep = [] } = {}) {
  const { hits, info } = await search(query, { books, types, limit: limit * 2 });
  const chosen = [];
  const seen = new Set();
  let used = 0;
  for (const h of [...keep, ...hits]) {
    const id = `${h.bookId}|${h.key || `p:${h.page}`}`;
    if (seen.has(id) || chosen.length >= limit + keep.length) continue;
    const text = h.text.slice(0, Math.min(2500, budget - used));
    if (text.length < 80 && chosen.length) continue;
    seen.add(id);
    used += text.length;
    chosen.push({ ...h, text });
    if (used >= budget) break;
  }
  const sources = chosen.map((h, i) => ({ n: i + 1, bookId: h.bookId, title: h.title, page: h.page, type: h.type, kind: h.kind, noteId: h.noteId, text: h.text }));
  const context = sources.map((s) => `[S${s.n}] ${s.title} — page ${s.page}${s.type === "note" ? ` (reader's ${s.kind || "note"})` : ""}\n${s.text}`).join("\n\n");
  return { context, sources, info };
}

// The page as a source, for "the reader is on this page".
export async function pageSource(book, page) {
  const pages = (await pageTexts(book)) || [];
  const text = pages[page - 1] || "";
  return text ? { key: `p:${page}:0`, bookId: book.id, title: book.title, page, type: "page", text: text.replace(/\s+/g, " ") } : null;
}
