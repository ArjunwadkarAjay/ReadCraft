// Jobs: run Explain, Translate, Rewrite, Summarise or Story over many pages,
// a range or the whole book, in the background. One job runs at a time; the
// rest wait in line. Results go where the one-page features put them (notes,
// translations, stories), tagged with the job, so they sync and export the
// same way. Jobs themselves are kept on this device only.
import { saved as savedReading } from "../reader/docai.js";
import { ai, isConfigured } from "../providers/index.js";
import { local } from "../storage/local.js";
import { connected, fetchBookFile } from "../storage/sync.js";
import { loadBookText } from "../reader/pdfViewer.js";
import { detectFormat } from "../formats/index.js";
import { explainMessages, parseJson, rewriteMessages, storyMessages, summaryMessages } from "../features/prompts.js";
import { makeNote } from "../features/knowledge.js";
import { t } from "../i18n/index.js";
import { app, toast } from "./store.js";
import { STORY_STYLES, bookChanged, currentReader, readJob, reloadLibrary } from "./actions.js";

export const JOB_KINDS = [
  ["explain", "sparkles"],
  ["translate", "languages"],
  ["rewrite", "wand"],
  ["summary", "bookmark"],
  ["story", "film"],
];

// "Read pages" (OCR or Document AI, see actions.js) starts when a PDF is added
// or from the reader, not from the new-job form.
export const KIND_ICON = { ...Object.fromEntries(JOB_KINDS), read: "scan" };
const PER_PAGE = new Set(["explain", "translate", "rewrite"]);

const S = () => app.get();
const META = "jobs";
const save = () => local.putMeta(META, S().jobs);
const patch = (id, p) => {
  app.set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }));
  save();
};
export const getJob = (id) => S().jobs.find((j) => j.id === id);

// The work units of a job: single pages, or page ranges of `chunk` pages,
// plus one summary of the whole range for multi-part summaries.
export function unitsOf({ kind, from, to, opts }) {
  if (kind === "read") return Array.from({ length: opts.pages?.length || to - from + 1 }, (_, i) => ({ from: i + 1, to: i + 1 }));
  if (PER_PAGE.has(kind)) return Array.from({ length: to - from + 1 }, (_, i) => ({ from: from + i, to: from + i }));
  const size = opts.chunk > 0 ? opts.chunk : to - from + 1;
  const units = [];
  for (let a = from; a <= to; a += size) units.push({ from: a, to: Math.min(to, a + size - 1) });
  if (kind === "summary" && units.length > 1) units.push({ from, to, overall: true });
  return units;
}
// AI requests a job will make (pictures counted for stories that ask for them).
export const estimate = (job) => unitsOf(job).length * (job.kind === "story" && job.opts.pictures ? 1 + job.opts.panels : 1);

export async function loadJobs() {
  // Reading pages is free and local: it simply carries on. Other jobs wait to be resumed.
  const jobs = ((await local.getMeta(META)) || []).map((j) => (j.status === "running" ? (j.kind === "read" ? { ...j, status: "queued" } : { ...j, status: "paused", interrupted: true }) : j));
  app.set({ jobs });
  if (jobs.some((j) => j.status === "queued")) setTimeout(pump, 1500);
}

export function createJob({ bookId, bookTitle, kind, from, to, opts }) {
  const job = { id: crypto.randomUUID(), bookId, bookTitle, kind, from, to, opts, next: 0, done: 0, skipped: 0, kept: 0, status: "queued", createdAt: Date.now() };
  job.total = unitsOf(job).length;
  app.set((s) => ({ jobs: [job, ...s.jobs] }));
  save();
  pump();
  return job;
}

let current = null; // { id, halt: null | "pause" | "cancel" }
const halt = (how) => {
  current.halt = how;
  current.onHalt?.();
};
export const pauseJob = (id) => (current?.id === id ? halt("pause") : patch(id, { status: "paused" }));
export const cancelJob = (id) => (current?.id === id ? halt("cancel") : patch(id, { status: "cancelled" }));
// Take a job's notice off the page. The job carries on and stays in Jobs.
export const hideJob = (id) => patch(id, { hidden: true });
export function resumeJob(id) {
  const job = getJob(id);
  // Reading pages with whoever is chosen in Settings → Features: after an error
  // that may have been changed, so try again with the current choice.
  const opts = job?.kind === "read" && job.status === "error" && job.opts.byDefault ? { ...job.opts, ...currentReader() } : job?.opts;
  patch(id, { status: "queued", error: null, interrupted: false, opts });
  pump();
}
export function removeJob(id) {
  if (current?.id === id) halt("cancel");
  app.set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
  save();
}

async function pump() {
  if (current) return;
  const job = [...S().jobs].reverse().find((j) => j.status === "queued"); // oldest first
  if (!job) return;
  current = { id: job.id, halt: null };
  patch(job.id, { status: "running", error: null });
  let pages;
  try {
    if (job.kind === "read") await readJob(getJob(job.id), current, patch);
    else {
      pages = await openPages(job.bookId);
      await run(getJob(job.id), pages, current);
    }
  } catch (e) {
    patch(job.id, { status: "error", error: e.message });
    toast(t("job.failed", { what: label(job), error: e.message }), "error");
  } finally {
    Promise.resolve()
      .then(() => pages?.destroy?.())
      .catch(() => {});
    current = null;
    pump();
  }
}

// Page text for the job's book, from its own copy of the PDF (the reader may
// switch books while the job runs).
async function openPages(bookId) {
  let bytes = await local.getFile(bookId);
  if (!bytes && connected()) bytes = await fetchBookFile(await local.getBook(bookId));
  if (!bytes) throw new Error(t("err.missingFile"));
  const book = await local.getBook(bookId);
  const doc = await loadBookText(bytes, book?.format || detectFormat(bytes, book?.title));
  // Pages read with Document AI (scans, pictures, tables) use that text.
  const read = (await savedReading(bookId)).pages || {};
  const pageText = (n) => (read[n]?.text ? Promise.resolve(read[n].text) : doc.pageText(n));
  return {
    ...doc,
    pageText,
    async range(a, b) {
      const out = [];
      for (let n = a; n <= b; n++) out.push(await pageText(n));
      return out.join("\n\n");
    },
  };
}

// Change a book wherever it lives: the open one in the reader, or the stored copy.
let libTimer = 0;
async function withBook(id, fn) {
  if (S().book?.id === id) {
    const r = fn(S().book);
    await bookChanged();
    return r;
  }
  const b = await local.getBook(id);
  if (!b) throw new Error(t("job.bookGone"));
  const r = fn(b);
  await local.putBook(b);
  clearTimeout(libTimer);
  libTimer = setTimeout(reloadLibrary, 1500);
  return r;
}

async function retry(fn, ctl) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= 2 || ctl.halt) throw e;
      await new Promise((r) => setTimeout(r, attempt ? 8000 : 2500));
    }
  }
}

async function run(job, pages, ctl) {
  const units = unitsOf(job);
  const o = job.opts;
  const book = await local.getBook(job.bookId);
  const bookTitle = book?.title || job.bookTitle;
  const already = (b, p) =>
    o.skipDone &&
    (job.kind === "translate" ? b.translations.some((x) => x.page === p && x.lang === o.lang) : job.kind === "explain" && b.notes.some((n) => n.kind === "explanation" && !n.quote && n.page === p && n.lang === o.lang));
  let { next, done, skipped, kept } = job;
  for (; next < units.length; next++) {
    if (ctl.halt) return patch(job.id, { status: ctl.halt === "pause" ? "paused" : "cancelled" });
    const u = units[next];
    const current = S().book?.id === job.bookId ? S().book : await local.getBook(job.bookId);
    if (PER_PAGE.has(job.kind) && current && already(current, u.from)) {
      kept++;
    } else {
      const text = u.overall ? "" : u.from === u.to ? await pages.pageText(u.from) : await pages.range(u.from, u.to);
      if (!u.overall && text.replace(/\s/g, "").length < 20) skipped++;
      else {
        await retry(() => doUnit(job, u, text, bookTitle, ctl), ctl);
        done++;
      }
    }
    patch(job.id, { next: next + 1, done, skipped, kept });
  }
  patch(job.id, { status: "done", finishedAt: Date.now() });
  toast(t("job.finished", { what: label(job) }), "success");
}

async function doUnit(job, u, text, bookTitle, ctl) {
  const o = job.opts;
  const tag = { job: job.id };
  switch (job.kind) {
    case "explain": {
      const out = await ai.chat(explainMessages({ text, context: "", level: o.level, lang: o.lang, bookTitle }));
      return withBook(job.bookId, (b) => b.notes.push(makeNote({ page: u.from, note: out, kind: "explanation", lang: o.lang, ...tag })));
    }
    case "translate": {
      const out = await ai.translate(text, { source: o.source, target: o.lang });
      return withBook(job.bookId, (b) => {
        b.translations = b.translations.filter((x) => !(x.page === u.from && x.lang === o.lang));
        b.translations.push({ page: u.from, lang: o.lang, text: out, createdAt: new Date().toISOString(), ...tag });
      });
    }
    case "rewrite": {
      const out = (await ai.chat(rewriteMessages({ text, style: o.style, instruction: o.instruction, context: "", bookTitle }))).trim();
      return withBook(job.bookId, (b) => b.notes.push(makeNote({ page: u.from, note: out, kind: "rewrite", style: o.instruction || o.style, ...tag })));
    }
    case "summary": {
      let input = text;
      if (u.overall) {
        const b = S().book?.id === job.bookId ? S().book : await local.getBook(job.bookId);
        input = b.notes
          .filter((n) => n.job === job.id && n.kind === "summary" && !n.overall)
          .sort((a, c) => a.page - c.page)
          .map((n) => n.note)
          .join("\n\n");
      }
      const out = await ai.chat(summaryMessages({ text: input, lang: o.lang, bookTitle, from: u.from, to: u.to }));
      const quote = u.overall ? t("job.wholeRange", { from: u.from, to: u.to }) : u.from === u.to ? "" : t("kb.pagesRange", { from: u.from, to: u.to });
      return withBook(job.bookId, (b) => b.notes.push(makeNote({ page: u.from, note: out, kind: "summary", lang: o.lang, quote, overall: u.overall, ...tag })));
    }
    case "story": {
      const style = STORY_STYLES[o.storyStyle]?.[2] || STORY_STYLES[0][2];
      const raw = await ai.chat(storyMessages({ text, lang: o.lang, style, panels: o.panels, bookTitle }), { json: true, maxTokens: 6000 });
      const story = { ...parseJson(raw), from: u.from, to: u.to, style, lang: o.lang, createdAt: new Date().toISOString(), ...tag };
      if (!Array.isArray(story.panels) || !story.panels.length) throw new Error(t("story.badJson"));
      if (o.pictures && isConfigured("image")) {
        for (const p of story.panels) {
          if (ctl.halt) break;
          try {
            p.image = await ai.image(`${p.image_prompt}. Style: ${style}. No text in the image.`);
          } catch {
            break; // keep the story without the rest of its pictures
          }
        }
      }
      return withBook(job.bookId, (b) => b.stories.push(story));
    }
  }
}

export function label(job) {
  if (job.kind === "read") return `${t("job.kind.read")} · ${job.opts.engine === "vision" ? job.opts.name : t(job.opts.engine === "sarvam" ? "read.sarvam" : "read.device")}`;
  return `${t(`job.kind.${job.kind}`)} · ${job.from === job.to ? t("job.page", { n: job.from }) : t("job.pages", { from: job.from, to: job.to })}`;
}

// What a job made, in page order, for the results view and the download.
export async function jobResults(job) {
  if (job.kind === "read") {
    const pages = (await savedReading(job.bookId)).pages || {};
    return Object.entries(pages)
      .filter(([, p]) => p.engine === job.opts.engine || (!p.engine && job.opts.engine === "sarvam"))
      .map(([n, p]) => ({ page: Number(n), text: p.text }))
      .sort((a, c) => a.page - c.page);
  }
  const b = S().book?.id === job.bookId ? S().book : await local.getBook(job.bookId);
  if (!b) return [];
  const inRange = (p) => p >= job.from && p <= job.to;
  if (job.kind === "translate") return b.translations.filter((x) => x.lang === job.opts.lang && inRange(x.page)).sort((a, c) => a.page - c.page).map((x) => ({ page: x.page, text: x.text }));
  if (job.kind === "story") return b.stories.filter((s) => s.job === job.id).map((s) => ({ page: s.from, to: s.to, story: s, text: s.panels.map((p) => `${p.caption}\n\n${p.narration}`).join("\n\n") }));
  const kind = { explain: "explanation", rewrite: "rewrite", summary: "summary" }[job.kind];
  return b.notes
    .filter((n) => n.kind === kind && (n.job === job.id || (job.kind === "explain" && job.opts.skipDone && !n.quote && n.lang === job.opts.lang && inRange(n.page))))
    .sort((a, c) => (a.overall ? 1 : 0) - (c.overall ? 1 : 0) || a.page - c.page)
    .map((n) => ({ page: n.page, text: n.note, quote: n.quote, overall: n.overall, heading: n.kind === "summary" && n.quote ? n.quote : "" }));
}

export function resultsMarkdown(job, items) {
  const head = `# ${job.bookTitle.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")}\n\n_${label(job)}_\n\n`;
  return head + items.map((r) => `## ${r.heading || (r.to && r.to !== r.page ? t("job.pages", { from: r.page, to: r.to }) : t("job.page", { n: r.page }))}\n\n${r.text}`).join("\n\n");
}
