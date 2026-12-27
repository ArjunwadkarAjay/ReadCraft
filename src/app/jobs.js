// Jobs: run Explain, Translate, Rewrite, Summarise or Story over many pages,
// a range or the whole book, in the background. Two run at a time: one that
// reads pages (OCR) and one that uses the AI, so reading a long scan never holds
// up a translation. More of the same sort wait in line. A page that fails is
// left for later and the job goes on; it stops only when several fail in a row.
//
// status: queued → running → done, or paused (by the reader), or error (it
// needs something: another model, a key). Paused and stopped jobs carry on where
// they were. Results go where the one-page features put them (notes,
// translations, stories), tagged with the job, so they sync and export the
// same way. Jobs themselves are kept on this device only.
import { DEVICE_ENGINES } from "../config.js";
import { saved as savedReading } from "../reader/docai.js";
import { ai, isConfigured } from "../providers/index.js";
import { local } from "../storage/local.js";
import { connected, fetchBookFile } from "../storage/sync.js";
import { loadBookText } from "../reader/pdfViewer.js";
import { detectFormat } from "../formats/index.js";
import { explainMessages, rewriteMessages, summaryMessages } from "../features/prompts.js";
import { detectLanguage } from "../features/language.js";
import { panelCount, storyRequests, writeStory } from "../features/story.js";
import { modelCanFix, pickModel } from "./models.js";
import { makeNote, putNote } from "../features/knowledge.js";
import { t } from "../i18n/index.js";
import { app, toast } from "./store.js";
import { STORY_STYLES, changeBook, currentReader, readJob } from "./actions.js";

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
export const estimate = (job) => unitsOf(job).length * (job.kind === "story" ? storyRequests(job.opts.panels) + (job.opts.pictures ? panelCount(job.opts.panels) : 0) : 1);

const capabilityOf = (job) => (job.kind === "translate" ? "translate" : job.kind === "read" ? "ocr" : "chat");

export async function loadJobs() {
  // Jobs that were going when the app was closed carry on by themselves.
  const jobs = ((await local.getMeta(META)) || []).map((j) =>
    j.status === "running" ? { ...j, status: "queued" } : j.status === "cancelled" ? { ...j, status: "paused" } : j,
  );
  app.set({ jobs });
  if (jobs.some((j) => j.status === "queued")) setTimeout(pump, 1500);
}

// The same work already under way isn't started twice: gives that job instead.
const sameWork = (a, b) => a.kind === b.kind && a.bookId === b.bookId && a.from === b.from && a.to === b.to && a.opts.lang === b.opts.lang && a.opts.style === b.opts.style && a.opts.instruction === b.opts.instruction;
export function createJob({ bookId, bookTitle, kind, from, to, opts }) {
  const twin = kind !== "read" && S().jobs.find((j) => ["queued", "running", "paused", "error"].includes(j.status) && sameWork(j, { kind, bookId, from, to, opts }));
  if (twin) {
    if (twin.status === "paused" || twin.status === "error") resumeJob(twin.id);
    return twin;
  }
  const job = { id: crypto.randomUUID(), bookId, bookTitle, kind, from, to, opts, next: 0, done: 0, skipped: 0, kept: 0, failed: [], status: "queued", createdAt: Date.now() };
  job.total = unitsOf(job).length;
  app.set((s) => ({ jobs: [job, ...s.jobs] }));
  save();
  pump();
  return job;
}

// What is running, by lane: { id, halt: null | "pause", onHalt? }
const lanes = { read: null, ai: null };
const laneOf = (job) => (job.kind === "read" ? "read" : "ai");
const runningAs = (id) => Object.values(lanes).find((c) => c?.id === id);
function halt(c) {
  c.halt = "pause";
  c.onHalt?.();
}
export function pauseJob(id) {
  const c = runningAs(id);
  if (c) halt(c); // the page being worked on is finished first
  patch(id, { status: "paused" });
}
// Take a job's notice off the page. The job carries on and stays in the list.
export const hideJob = (id) => patch(id, { hidden: true });
// Another model for a job that one couldn't do, then the job carries on.
export function chooseModelFor(id) {
  const j = getJob(id);
  if (j) pickModel(capabilityOf(j), { error: j.error, retry: () => resumeJob(id, { chosen: true }) });
}
export function resumeJob(id, { chosen = false } = {}) {
  const job = getJob(id);
  if (!job) return;
  // Reading pages with whoever is chosen in Settings → Features: after an error
  // that may have been changed, so try again with the current choice.
  const opts = job.kind === "read" && job.status === "error" && (chosen || job.opts.byDefault) ? { ...job.opts, ...currentReader() } : job.opts;
  patch(id, { status: "queued", error: null, needsModel: false, opts });
  pump();
}
// The pages of a finished job that didn't work, once more.
export function retryFailed(id) {
  const job = getJob(id);
  if (!job?.failed?.length) return;
  patch(id, { status: "queued", error: null, redo: job.failed, failed: [], finishedAt: null });
  pump();
}
export function removeJob(id) {
  const c = runningAs(id);
  if (c) halt(c);
  app.set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
  save();
}

function pump() {
  for (const lane of Object.keys(lanes)) if (!lanes[lane]) runNext(lane);
}
async function runNext(lane) {
  // Oldest first. A job paused a moment ago may still be finishing its page.
  const job = [...S().jobs].reverse().find((j) => j.status === "queued" && laneOf(j) === lane && !runningAs(j.id));
  if (!job) return;
  const ctl = (lanes[lane] = { id: job.id, halt: null });
  patch(job.id, { status: "running", error: null, since: Date.now(), sinceNext: job.next || 0 });
  // Paused, removed or resumed meanwhile: what the reader did stands.
  const settle = (id, p) => patch(id, ctl.halt && p.status ? (({ status, ...rest }) => rest)(p) : p);
  let pages;
  try {
    if (job.kind === "read") await readJob(getJob(job.id), ctl, settle);
    else {
      pages = await openPages(job.bookId);
      await run(getJob(job.id), pages, ctl, settle);
    }
  } catch (e) {
    if (!ctl.halt) {
      patch(job.id, { status: "error", error: e.message, needsModel: modelCanFix(e), capability: capabilityOf(job) });
      toast(t("job.failed", { what: label(job), error: e.message }), "error", modelCanFix(e) ? { action: { label: t("mdl.pick"), run: () => chooseModelFor(job.id) } } : {});
    }
  } finally {
    Promise.resolve()
      .then(() => pages?.destroy?.())
      .catch(() => {});
    lanes[lane] = null;
    pump();
  }
}

// Seconds left, from how fast the running job has gone so far; null until known.
export function secondsLeft(job) {
  const did = (job.next || 0) - (job.sinceNext || 0);
  if (job.status !== "running" || did < 1) return null;
  return Math.round((((Date.now() - job.since) / did) * (job.total - job.next)) / 1000);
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

async function retry(fn, ctl) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      // Trying again helps when the service was busy or the network dropped, not
      // when it refused.
      const refused = [400, 401, 402, 403, 404, 422].includes(e.status || e.statusCode);
      if (attempt >= 2 || ctl.halt || refused) throw e;
      await new Promise((r) => setTimeout(r, attempt ? 8000 : 2500));
    }
  }
}

const GIVE_UP_AFTER = 3; // failures in a row

async function run(job, pages, ctl, patch) {
  const all = unitsOf(job);
  const o = job.opts;
  const book = await local.getBook(job.bookId);
  const bookTitle = book?.title || job.bookTitle;
  const sameLang = (x) => !o.lang || x.lang === o.lang;
  const already = (b, p) =>
    o.skipDone && (job.kind === "translate" ? b.translations.some((x) => x.page === p && x.lang === o.lang) : job.kind === "explain" && b.notes.some((n) => n.kind === "explanation" && !n.quote && n.page === p && sameLang(n)));
  let { next, done, skipped, kept } = job;
  let failed = [...(job.failed || [])];
  let inARow = 0;

  // One part of the job. A failure is kept for later, unless nothing works.
  const attempt = async (i) => {
    const u = all[i];
    const current = S().book?.id === job.bookId ? S().book : await local.getBook(job.bookId);
    if (!current) throw new Error(t("job.bookGone"));
    if (PER_PAGE.has(job.kind) && already(current, u.from)) return void kept++;
    const text = u.overall ? "" : u.from === u.to ? await pages.pageText(u.from) : await pages.range(u.from, u.to);
    if (!u.overall && text.replace(/\s/g, "").length < 20) return void skipped++;
    try {
      await retry(() => doUnit(job, u, text, bookTitle, ctl), ctl);
      done++;
      inARow = 0;
    } catch (e) {
      if (ctl.halt) throw e;
      failed.push(i);
      // Refused outright (key, credits, unknown model), or failing again and
      // again: stop here, with these parts still to do.
      if (++inARow >= GIVE_UP_AFTER || [401, 402, 403, 404].includes(e.status || e.statusCode)) throw e;
    }
  };

  try {
    // Parts that failed in a finished job, asked for again.
    for (let redo = job.redo || []; redo.length; ) {
      if (ctl.halt) return;
      await attempt(redo[0]);
      redo = redo.slice(1);
      patch(job.id, { redo, done, skipped, kept, failed });
    }
    for (; next < all.length; next++) {
      if (ctl.halt) return;
      await attempt(next);
      patch(job.id, { next: next + 1, done, skipped, kept, failed });
    }
  } catch (e) {
    if (!ctl.halt) {
      // Go back to the first of the failures in a row, so resuming does them.
      const back = failed.slice(-inARow).filter((i) => i <= next && !(job.redo || []).includes(i));
      if (back.length) patch(job.id, { next: Math.min(...back), failed: failed.filter((i) => !back.includes(i)), done, skipped, kept });
    }
    throw e;
  }
  patch(job.id, { status: "done", finishedAt: Date.now() });
  toast(t(failed.length ? "job.finishedPartly" : "job.finished", { what: label(job), n: failed.length }), failed.length ? "info" : "success");
}

async function doUnit(job, u, text, bookTitle, ctl) {
  const o = job.opts;
  const tag = { job: job.id };
  switch (job.kind) {
    case "explain": {
      const out = await ai.chat(explainMessages({ text, context: "", level: o.level, lang: o.lang, bookTitle }));
      return changeBook(job.bookId, (b) => putNote(b, makeNote({ page: u.from, note: out, kind: "explanation", lang: o.lang || detectLanguage(out) || "", level: o.level, ...tag })));
    }
    case "translate": {
      const out = await ai.translate(text, { source: o.source, target: o.lang });
      return changeBook(job.bookId, (b) => {
        b.translations = b.translations.filter((x) => !(x.page === u.from && x.lang === o.lang));
        b.translations.push({ page: u.from, lang: o.lang, text: out, createdAt: new Date().toISOString(), ...tag });
      });
    }
    case "rewrite": {
      const out = (await ai.chat(rewriteMessages({ text, style: o.style, instruction: o.instruction, context: "", bookTitle }))).trim();
      return changeBook(job.bookId, (b) => putNote(b, makeNote({ page: u.from, note: out, kind: "rewrite", style: o.instruction || o.style, ...tag })));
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
      return changeBook(job.bookId, (b) => putNote(b, makeNote({ page: u.from, note: out, kind: "summary", lang: o.lang, quote, overall: u.overall, ...tag })));
    }
    case "story": {
      const style = STORY_STYLES[o.storyStyle]?.[2] || STORY_STYLES[0][2];
      const made = await writeStory((m, opts) => ai.chat(m, opts), { text, lang: o.lang, style, panels: o.panels, bookTitle, stopped: () => ctl.halt });
      if (ctl.halt) throw new DOMException("Stopped", "AbortError");
      const story = { ...made, from: u.from, to: u.to, style, lang: o.lang || detectLanguage(made.panels.map((p) => p.narration).join(" ")) || "", createdAt: new Date().toISOString(), ...tag };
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
      return changeBook(job.bookId, (b) => b.stories.push(story));
    }
  }
}

export function label(job) {
  if (job.kind === "read") return `${t("job.kind.read")} · ${job.opts.engine === "vision" ? job.opts.name : job.opts.engine === "sarvam" ? t("read.sarvam") : t("read.deviceWith", { name: DEVICE_ENGINES[job.opts.model] || DEVICE_ENGINES[""] })}`;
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
    .filter((n) => n.kind === kind && (n.job === job.id || (job.kind === "explain" && job.opts.skipDone && !n.quote && (!job.opts.lang || n.lang === job.opts.lang) && inRange(n.page))))
    .sort((a, c) => (a.overall ? 1 : 0) - (c.overall ? 1 : 0) || a.page - c.page)
    .map((n) => ({ page: n.page, text: n.note, quote: n.quote, overall: n.overall, heading: n.kind === "summary" && n.quote ? n.quote : "" }));
}

export function resultsMarkdown(job, items) {
  const head = `# ${job.bookTitle.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")}\n\n_${label(job)}_\n\n`;
  return head + items.map((r) => `## ${r.heading || (r.to && r.to !== r.page ? t("job.pages", { from: r.page, to: r.to }) : t("job.page", { n: r.page }))}\n\n${r.text}`).join("\n\n");
}
