// App logic. Components call these; WebMCP tools call the same functions, so an
// agent drives exactly what a person can do in the UI.
import { DEVICE, DEVICE_ENGINES, LANGUAGES, getSettings, saveSettings, settingsWithoutSecrets } from "../config.js";
import { ai, isConfigured, isReady, playback } from "../providers/index.js";
import { PdfViewer } from "../reader/pdfViewer.js";
import { detectFormat, isBookFile, bookName, BOOK_RE } from "../formats/index.js";
import { local, newBook, hashBytes } from "../storage/local.js";
import { isProtected } from "../storage/vault.js";
import { forgetThumb } from "../features/thumbs.js";
import { connected, fetchBookFile, initSync, syncNow } from "../storage/sync.js";
import { Library } from "../features/library.js";
import { askMessages, libraryMessages, talkMessages, explainMessages, rewriteMessages, summaryMessages } from "../features/prompts.js";
import { detectLanguage } from "../features/language.js";
import { writeStory } from "../features/story.js";
import { offerModel } from "./models.js";
import { findCopy, findSame, makeNote, putNote, withoutCopies, download } from "../features/knowledge.js";
import * as search from "../search/index.js";
import { matches, pattern } from "../search/find.js";
import { DOC_PRICE_PER_PAGE } from "../providers/sarvam.js";
import * as docai from "../reader/docai.js";
import { ocrLangName, ocrLanguages, ocrLangFor } from "../reader/ocr.js";
import { paddleModelFor } from "../reader/paddleModels.js";
import { doclingReads } from "../reader/docling.js";
import { embedder } from "../search/embed.js";
import { t } from "../i18n/index.js";
import { resolvedMode } from "../ui/theme.js";
import { app, ask, confirmAsk, dismissToast, openMenu, toast } from "./store.js";
import { LANDSCAPE_PHONE, PHONE } from "./hooks.js";

export const STORY_STYLES = [
  ["🧩", "story.style.comic", "comic strip with friendly characters"],
  ["🦚", "story.style.fable", "Panchatantra-style fable with animals"],
  ["🎨", "story.style.folk", "Indian folk tale with warm watercolour art"],
  ["🚀", "story.style.scifi", "sci-fi adventure"],
  ["🌸", "story.style.manga", "manga"],
  ["📚", "story.style.kids", "children's picture book"],
];

export const library = new Library();
export let viewer = null;
export const audio = { onAudio: null };
playback.onAudio = (a) => audio.onAudio?.(a);

const S = () => app.get();
const prefs = () => getSettings().reading;
const title = () => S().book?.title || "this document";
const bump = () => app.set((s) => ({ rev: s.rev + 1 }));
const bumpLib = () => app.set((s) => ({ libRev: s.libRev + 1 }));
const phone = () => matchMedia(PHONE).matches;
// The tool panel covers the page (bottom sheet or, sideways, a side sheet).
const panelCovers = () => phone() || matchMedia(LANDSCAPE_PHONE).matches;
// Whether the page shows a note's text over its passage. Rewrites and
// translations of a passage follow Settings → Reading → "On the page", unless
// that one passage was switched from its card (note.show). Text for a whole
// page covers it only when asked to.
export const showsChanged = (n) => (n.show ? n.show === "changed" : Boolean(n.rects?.length) && (n.kind === "rewrite" || Boolean(n.overlay)) && prefs().pageText !== "original");

// Whole-page translations and stories aren't notes, but show on the page like
// them: as notes with ids of their own ("tr:3:hi-IN", "st:<time>").
const asNote = {
  tr: (x) => ({ ...x, id: `tr:${x.page}:${x.lang}`, kind: "translation", note: x.text, quote: "", rects: [] }),
  st: (x) => ({ id: `st:${x.createdAt}`, page: x.from || 1, kind: "story", note: x.title, quote: "", rects: [], createdAt: x.createdAt }),
};
export const pageTranslations = (book) => (book?.translations || []).map(asNote.tr);
const findTranslation = (id) => S().book?.translations.find((x) => asNote.tr(x).id === id);
export function findNote(id) {
  const tr = String(id).startsWith("tr:") && findTranslation(id);
  return tr ? asNote.tr(tr) : S().book?.notes.find((x) => x.id === id);
}

// Everything made from the book, for the pages: beside its passage, or in the
// page's corner when it is about the whole page.
export const highlights = () => {
  const b = S().book;
  const all = [...(b?.notes || []), ...pageTranslations(b), ...(b?.stories || []).map(asNote.st), ...S().pendingNotes];
  return all.map((n) => ({ ...n, overlayOn: n.pending || showsChanged(n) }));
};

// One passage or page: show its changed text or the original.
export function showOnPage(id, changed) {
  const n = findNote(id);
  if (!n) return;
  if (changed && !S().annotsOn) setAnnotationsOn(true);
  updateNote(id, { show: changed ? "changed" : "original", ...(changed && n.kind === "translation" ? { overlay: true } : {}) });
}

// Go to where a result is on the page and open its card.
export function openOnPage(id) {
  const n = findNote(id);
  if (!n) return;
  if (!S().annotsOn) setAnnotationsOn(true);
  if (panelCovers()) setPanel(false);
  if (n.page !== viewer.currentPage) goTo(n.page);
  let tries = 0;
  const open = () => {
    const pin = document.querySelector(`.annot-pin[data-id="${CSS.escape(id)}"]`);
    if (!pin) return ++tries < 25 && setTimeout(open, 120); // the page is still being drawn
    if (n.rects?.length) pin.scrollIntoView({ block: "center" });
    // Scrolling closes an open card: open it once the page has come to rest.
    setTimeout(() => app.set({ annot: { id, at: pin.getBoundingClientRect() }, toolbar: null }), 280);
  };
  setTimeout(open, 80);
}

// The app-wide choice; clears per-passage choices in the open book so all follow it.
export function setPageText(mode) {
  const s = structuredClone(getSettings());
  s.reading.pageText = mode;
  saveSettings(s);
  const b = S().book;
  if (b) {
    for (const n of b.notes) if (n.rects?.length) delete n.show;
    persistSoon();
    viewer?.setHighlights(highlights());
    bump();
  }
}

export function attachViewer(el) {
  viewer = new PdfViewer(el, {
    peekHint: () => t("annot.peekHint"),
    // a drawing or text box was added, changed or removed (or undone)
    onMarks: ({ all }) => {
      const b = S().book;
      if (!b) return;
      b.marks = all.slice();
      persistSoon();
      bump();
    },
    onAnnotation: (id, button) => {
      if (id.startsWith("st:")) {
        app.set({ story: S().book.stories.find((x) => asNote.st(x).id === id) || null, storyStatus: null });
        return showTab("story");
      }
      app.set({ annot: { id, at: button.getBoundingClientRect() }, toolbar: null });
    },
    onReadChip: (n, button) => readPageMenu(n, button),
    onScaleChange: (zoom, fit) => {
      app.set({ zoom, zoomFit: fit });
      viewer?.setHighlights(highlights());
    },
    onPageChange: (page, numPages) => {
      app.set({ page, numPages });
      const b = S().book;
      if (b) {
        b.lastPage = page;
        persistSoon();
      }
    },
  });
  viewer.setAnnotationsVisible(S().annotsOn);
  // Search reads the open book's text from the viewer instead of the file again.
  search.configure({ live: (id) => (S().book?.id === id && viewer?.numPages ? viewer : null) });
  // Moving by hand while listening: stop following the voice (see followVoice).
  const moved = () => leaveVoice();
  for (const type of ["wheel", "touchmove"]) el.addEventListener(type, moved, { passive: true });
  el.addEventListener("pointerdown", (e) => e.target === el && moved()); // its scrollbar
  el.addEventListener("keydown", (e) => ["ArrowUp", "ArrowDown", " ", "Home", "End"].includes(e.key) && moved());
  // A card opened from an icon belongs to that spot on the page: close it on scroll.
  el.addEventListener("scroll", () => S().annot && app.set({ annot: null }), { passive: true });
  return viewer;
}

// ---------- persistence ----------
let persistTimer;
export function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 400);
}
export function persistNow() {
  clearTimeout(persistTimer);
  const b = S().book;
  return b ? local.putBook(b) : Promise.resolve();
}

const withViewTransition = (fn) => (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches ? document.startViewTransition(fn) : fn());

export function showView(view) {
  if (view === "reader" && !S().book) return;
  withViewTransition(() => app.set({ view }));
  if (view === "library") persistNow().then(reloadLibrary);
}

// The logo: back to the top of the library, from anywhere in the app.
export function goHome() {
  app.set({ settingsOpen: false, libFolder: "library" });
  showView("library");
  document.querySelector(".library-view, .views")?.scrollTo?.({ top: 0 });
}

export async function reloadLibrary() {
  await library.load();
  bumpLib();
}

// ---------- adding and opening ----------
export async function addBook(bytes, { title: name, source, id, folder }) {
  id ??= `${source.type}-${await hashBytes(bytes)}`;
  let book = await local.getBook(id);
  const isNew = !book;
  book ??= newBook({ id, title: name, source });
  const format = detectFormat(bytes, name);
  if (format !== "pdf") book.format = format;
  await local.putFile(id, bytes);
  await local.putBook(book);
  if (isNew && folder && folder !== "library" && library.rootOf(folder) === "library") {
    library.placements[`book:${id}`] = folder;
    await library.save();
  }
  await reloadLibrary();
  if (isNew) setTimeout(() => offerProtect("book"), 900);
  if (isNew) readInBackground(book).catch((e) => console.warn("page reading", e));
  return book;
}

export async function openBook(book, bytes) {
  if (S().book && S().book.id !== book.id) await persistNow();
  // A job may have added to this book since the library list was read.
  if (S().book?.id !== book.id) book = (await local.getBook(book.id)) || book;
  book.notes = withoutCopies(book.notes);
  stopListening();
  book.openedAt = Date.now();
  closeFind();
  app.set({ book, chat: book.chat || [], talk: book.talk || [], talkOpen: false, annot: null, pendingNotes: [], explain: null, translation: null, story: null, storyStatus: null, selection: null, toolbar: null });
  document.title = `${book.title} · ReadCraft`;
  showView("reader");
  setDraw(null);
  try {
    await viewer.open(bytes, { rotation: book.rotation || 0, format: book.format || detectFormat(bytes, book.title) });
  } catch (e) {
    showView("library");
    throw new Error(t(e.message === "drm" ? "add.drm" : e.message === "unsupported" ? "add.unsupported" : /^bad-/.test(e.message) ? "add.badFile" : "err.openFailed", { title: book.title }));
  }
  viewer.marks.set(book.marks || []);
  book.pages = viewer.numPages;
  app.set({ numPages: viewer.numPages });
  persistSoon();
  viewer.setHighlights(highlights());
  if (book.lastPage > 1) setTimeout(() => viewer.goTo(book.lastPage), 60);
  if (panelCovers()) setPanel(false);
  bump();
  prepareScanned(book).catch((e) => console.warn("docai: page check failed", e));
}

export async function addAndOpen(bytes, meta) {
  const book = await addBook(bytes, meta);
  app.set({ addOpen: false });
  await openBook(book, bytes);
  return book;
}

// Books that aren't PDFs are read once before they're added: a copy-protected
// or broken file is refused with a reason instead of becoming a card that
// won't open. Gives the book's own title (EPUB, Kindle, FB2) when it has one.
async function checkBook(bytes, name) {
  const format = detectFormat(bytes, name);
  if (format === "pdf") return { title: name };
  const { openFlowBook, extOf } = await import("../formats/index.js");
  try {
    const book = await openFlowBook(bytes, format);
    const own = book.title?.trim();
    return { title: own && own.length < 140 ? `${own.replace(/[\\/:*?"<>|]+/g, " ")}.${BOOK_RE.exec(name)?.[1] || extOf(format)}` : name };
  } catch (e) {
    throw new Error(t(e.message === "drm" ? "add.drm" : "add.badFile", { title: name }));
  }
}

export async function addFiles(files, folder) {
  const pdfs = [...files].filter((f) => isBookFile(f.name, f.type));
  if (!pdfs.length) return toast(t("add.unsupported"), "error");
  if (pdfs.length === 1) {
    const bytes = new Uint8Array(await pdfs[0].arrayBuffer());
    const { title } = await checkBook(bytes, pdfs[0].name);
    return addAndOpen(bytes, { title, source: { type: "local", ref: pdfs[0].name }, folder });
  }
  let added = 0;
  for (const f of pdfs) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const { title } = await checkBook(bytes, f.name);
      await addBook(bytes, { title, source: { type: "local", ref: f.name }, folder });
      added++;
    } catch (e) {
      toast(e.message, "error");
    }
  }
  app.set({ addOpen: false });
  if (added) toast(t("add.added", { n: added }), "success");
  showView("library");
}

// A link to a book file (PDF, EPUB, ...) or to a web page. A web page is kept
// as a clean copy of its article (see formats/webpage.js).
export async function addFromUrl(url, folder) {
  const { directLink, fetchLink, snapshotPage } = await import("../formats/webpage.js");
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  let res;
  try {
    res = await fetchLink(directLink(url));
  } catch (e) {
    throw new Error(e.blocked ? t("add.linkBlocked") : e.message);
  }
  if (!res.ok) throw new Error(t("err.download", { status: res.status }));
  let { bytes } = res;
  const type = res.type.split(";")[0].trim().toLowerCase();
  let name = decodeURIComponent(new URL(res.url).pathname.split("/").pop() || "");
  const format = detectFormat(bytes, isBookFile(name) ? name : "");
  if (format === "html" && !/\.(md|markdown|txt)$/i.test(name)) {
    const html = new TextDecoder().decode(bytes);
    const snap = await snapshotPage(html, url);
    bytes = snap.bytes;
    name = `${snap.title.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120) || "Web page"}.html`;
  } else if (!isBookFile(name)) {
    if (format === "txt" && /^text\/markdown/.test(type)) name = `${name || "document"}.md`;
    else name = `${name || "document"}.${format === "mobi" ? "mobi" : format}`;
  }
  const { title } = await checkBook(bytes, name);
  return addAndOpen(bytes, { title, source: { type: "url", ref: url }, folder });
}

export function openAdd(folder = "library") {
  app.set({ addOpen: true, addFolder: library.rootOf(folder) === "library" ? folder : "library" });
}

export async function openBookById(id) {
  if (S().book?.id === id) return showView("reader");
  const book = await local.getBook(id);
  let bytes = await local.getFile(id);
  // A book that so far is only in connected storage: download it once.
  if (book && !bytes && connected()) {
    const tid = toast(t("sync.downloading", { title: book.title }), "info", { sticky: true });
    try {
      bytes = await fetchBookFile(book);
    } finally {
      dismissToast(tid);
    }
  }
  if (!bytes || !book) throw new Error(t("err.missingFile"));
  await openBook(book, bytes);
}

export async function openItem(item) {
  await openBookById(item.book.id);
  if (item.kind === "knowledge") showTab("knowledge");
  if (item.kind === "translation") {
    setTimeout(() => viewer.goTo(item.data.page), 120);
    showTab("translate");
    app.set({ translation: { ...item.data, id: asNote.tr(item.data).id, quote: "", cached: true, n: Date.now() } });
  }
  if (item.kind === "story") {
    showTab("story");
    app.set({ story: S().book.stories.find((s) => s.createdAt === item.data.createdAt) || item.data });
  }
}

export async function deleteItem(item) {
  const id = item.book.id;
  if (item.kind === "book") {
    await local.deleteBook(id);
    forgetThumb(id);
    search.forgetBook(id);
    docai.forget(id);
    delete library.placements[`book:${id}`];
    await library.save();
    if (S().book?.id === id) closeBook();
  } else {
    const b = S().book?.id === id ? S().book : await local.getBook(id);
    if (item.kind === "knowledge") b.notes = [];
    if (item.kind === "translation") b.translations = b.translations.filter((x) => !(x.page === item.data.page && x.lang === item.data.lang));
    if (item.kind === "story") b.stories = b.stories.filter((s) => s.createdAt !== item.data.createdAt);
    await local.putBook(b);
    if (S().book?.id === id) viewer.setHighlights(highlights()), bump();
  }
  await reloadLibrary();
  toast(t("lib.deleted"), "success");
}

export function closeBook() {
  stopListening();
  closeFind();
  viewer?.close();
  app.set({ book: null, view: "library", story: null });
  document.title = "ReadCraft";
}

// ---------- reader chrome ----------
// The reader may have only just been asked to show; scroll once it has rendered.
export function goTo(n) {
  if (!viewer) return;
  leaveVoice(n);
  viewer.goTo(n);
  requestAnimationFrame(() => requestAnimationFrame(() => viewer.goTo(n)));
}
// Next or previous page, counted from the page the reader is on now (not the
// last rendered number, so quick presses each move a page).
export function stepPage(d) {
  if (viewer) goTo(viewer.currentPage + d);
}
// A number, or "fit" to fit the page width to the reader.
export function setZoom(z) {
  viewer?.setScale(z);
}

export function showTab(tab) {
  app.set({ tab });
  setPanel(true);
}
export function setPanel(open) {
  app.set(open ? { panelOpen: true } : { panelOpen: false, panelFull: false });
}

export function setPref(key, value) {
  const s = getSettings();
  saveSettings({ ...s, reading: { ...s.reading, [key]: value } });
}

export function toggleTheme() {
  const s = getSettings();
  saveSettings({ ...s, appearance: { ...s.appearance, mode: resolvedMode(s.appearance) === "dark" ? "light" : "dark" } });
}

export const openSettings = (section) => app.set({ settingsOpen: true, ...(section ? { settingsSection: section } : {}) });

// ---------- AI not connected ----------
// An AI action used before any AI is connected opens the "Connect AI" dialog
// (ConnectAi.jsx) and runs once a provider is ready.
// Returns true when the action can go ahead now.
export function needAi(capabilities, retry) {
  const missing = [].concat(capabilities).filter((c) => !isReady(c));
  if (!missing.length) return true;
  app.set({ connectAi: { capability: missing[0], retry } });
  return false;
}
export const connectAi = () => app.set({ connectAi: { capability: "chat" } });

// Change a book wherever it lives: the open one in the reader, or the stored
// copy. What an AI action makes goes to the book it was asked in, even when
// another book has been opened by the time the answer arrives.
// One change at a time: two at once on a stored copy would lose the first.
let libTimer = 0;
let changing = Promise.resolve();
export function changeBook(id, fn) {
  const next = changing.then(async () => {
    if (S().book?.id === id) {
      const r = fn(S().book);
      await bookChanged();
      return r;
    }
    const b = await local.getBook(id);
    if (!b) throw new Error(t("job.bookGone"));
    // Opened while it was being fetched: change the open one instead.
    const open = S().book?.id === id;
    const r = fn(open ? S().book : b);
    if (open) await bookChanged();
    else await local.putBook(b);
    clearTimeout(libTimer);
    libTimer = setTimeout(reloadLibrary, 1500);
    return r;
  });
  changing = next.catch(() => {});
  return next;
}

// Keep a result as a note. Asking again for the same thing replaces the last one.
const keepResult = (bookId, fields) =>
  changeBook(bookId, (b) => {
    return putNote(b, makeNote(fields));
  });

// What was asked for is already there: say so, with a way to see it.
function alreadyThere(note, message = t(`dup.${note.kind}`, { page: note.page })) {
  toast(message, "info", note.kind === "highlight" ? {} : { action: { label: t("dup.show"), run: () => openOnPage(note.id) } });
  return note;
}

// ---------- Explain ----------
// again: make a new one even if this passage or page was already explained.
export async function runExplain(quote, page = viewer.currentPage, rects = [], { again = false } = {}) {
  const book = S().book;
  quote = quote || "";
  const { level, targetLang } = prefs();
  const old = !again && findSame(book.notes, { kind: "explanation", page, quote, rects, lang: targetLang, level });
  if (old) {
    app.set({ explain: { quote, page, rects, n: Date.now(), text: old.note, lang: old.lang, id: old.id } });
    alreadyThere(old);
    return old.note;
  }
  const retry = () => runExplain(quote, page, rects, { again });
  if (!needAi("chat", retry)) return;
  const n = Date.now();
  const show = (x) => S().book?.id === book.id && S().explain?.n === n && app.set({ explain: { quote, page, rects, n, ...x } });
  app.set({ explain: { quote, loading: true, page, rects, n } });
  try {
    const pageText = await viewer.getPageText(page);
    if (!quote && !pageText.trim()) throw new Error(t("listen.noText"));
    const text = await ai.chat(explainMessages({ text: quote || pageText, context: quote ? pageText : "", level, lang: targetLang, bookTitle: book.title }));
    const lang = targetLang || detectLanguage(text) || "";
    const note = await keepResult(book.id, { page, quote, note: text, kind: "explanation", lang, level, rects });
    show({ text, lang, id: note.id });
    return text;
  } catch (e) {
    if (S().book?.id === book.id) show({ error: e.message, ...offerModel("chat", e, retry) });
    throw e;
  }
}

// ---------- Translate ----------
// Translate needs a language. Until one is chosen it asks, once, for every book.
export async function chooseLanguage() {
  if (prefs().targetLang) return prefs().targetLang;
  const own = [currentLocale(), ...(navigator.languages || [])].map((l) => LANGUAGES.find(([c]) => c.split("-")[0] === l.split("-")[0])?.[0]).filter(Boolean);
  const answer = await ask({
    title: t("lang.askTitle"),
    message: t("lang.askHint"),
    select: { label: t("reading.target"), options: LANGUAGES.map(([c]) => [c, displayLang(c)]), value: own.find((c) => c !== "en-IN") || own[0] || "hi-IN" },
    ok: t("sel.translate"),
  });
  if (!answer) return null;
  setPref("targetLang", answer.select);
  return answer.select;
}

export async function runTranslate(text, page = viewer.currentPage, rects = [], { again = false } = {}) {
  const book = S().book;
  const target = await chooseLanguage();
  if (!target || S().book?.id !== book.id) return;
  const quote = text || "";
  if (!text && !again) {
    const cached = book.translations.find((x) => x.page === page && x.lang === target);
    if (cached) {
      app.set({ translation: { ...cached, id: asNote.tr(cached).id, quote: "", cached: true, n: Date.now() } });
      alreadyThere(asNote.tr(cached));
      return cached.text;
    }
  }
  const old = text && !again && findSame(book.notes, { kind: "translation", page, quote, rects, lang: target });
  if (old) {
    app.set({ translation: { quote, page, rects, lang: target, text: old.note, id: old.id, n: Date.now() } });
    alreadyThere(old);
    return old.note;
  }
  const retry = () => runTranslate(text, page, rects, { again });
  if (!needAi("translate", retry)) return;
  const n = Date.now();
  const show = (x) => S().book?.id === book.id && S().translation?.n === n && app.set({ translation: { quote, page, lang: target, rects, n, ...x } });
  app.set({ translation: { quote, loading: true, page, lang: target, rects, n } });
  try {
    const input = text || (await viewer.getPageText(page));
    if (!input.trim()) throw new Error(t("listen.noText"));
    if (detectLanguage(input) === target) throw new Error(t("translate.same", { lang: displayLang(target) }));
    const out = await ai.translate(input, { source: prefs().sourceLang, target });
    const createdAt = new Date().toISOString();
    let id;
    if (text) {
      // Shown over the passage: it was just asked for, whatever the setting says.
      const note = await keepResult(book.id, { page, quote, note: out, kind: "translation", lang: target, rects, overlay: true, show: rects.length && prefs().pageText === "original" ? "changed" : undefined });
      id = note.id;
    } else {
      const tr = { page, lang: target, text: out, createdAt };
      await changeBook(book.id, (b) => (b.translations = [...b.translations.filter((x) => !(x.page === page && x.lang === target)), tr]));
      id = asNote.tr(tr).id;
    }
    show({ text: out, createdAt, id });
    return out;
  } catch (e) {
    if (S().book?.id === book.id) show({ error: e.message, ...offerModel("translate", e, retry) });
    throw e;
  }
}

// ---------- Listen ----------
let speaking = null;
let listenRun = 0;

// The book follows the voice: down the page as it is read, and on to the next
// one. It stops when the reader moves by hand, and follows again once the words
// being read are back in view, or from "Back to it" (NowReading in Reader.jsx).
let followTimer;
function followVoice() {
  clearInterval(followTimer);
  const tick = () => {
    const { listening, listenPage: page, listenAway: away, annot, toolbar, draw, palette } = S();
    if (!listening || !page) return clearInterval(followTimer);
    if (annot || toolbar || draw || palette) return; // busy on the page: don't move it
    const sheet = phone() && S().panelOpen ? document.querySelector("#panel")?.getBoundingClientRect() : null;
    const covered = sheet ? Math.max(0, viewer.container.getBoundingClientRect().bottom - sheet.top) : 0;
    const seen = viewer.followText(page, speaking?.at() || 0, { covered, move: !away });
    if (away && seen) app.set({ listenAway: false });
  };
  followTimer = setInterval(tick, 700);
  tick();
}
function leaveVoice(page) {
  const s = S();
  if (s.listening && s.listenPage) app.set({ listenAway: page !== s.listenPage });
}
export function backToVoice() {
  app.set({ listenAway: false });
  viewer.goTo(S().listenPage);
  followVoice();
}

export function stopListening() {
  const p = speaking;
  speaking = null;
  listenRun++;
  p?.stop();
  if (S().listening) app.set({ listenStatus: t("listen.stopped") });
  app.set({ listening: false, listenPage: null, listenAway: false });
}

// text: something to say as it is (in `lang`, or found from it). Without it, the
// page is read: in its own language, or translated first when another is chosen.
// continuePages: go on to the next pages (left out: as the switch says when the
// page ends). turned: this page follows the one just read.
export async function runListen(text, { continuePages, lang, page = viewer.currentPage, turned = false } = {}) {
  const retry = () => runListen(text, { continuePages, lang, page });
  if (!needAi("tts", retry)) return;
  // Someone reading another page than the one that just ended is left there.
  const away = turned && S().listenAway && ![page - 1, page].includes(viewer.currentPage);
  stopListening();
  const run = listenRun;
  const on = () => run === listenRun;
  // Not again for each page: on a phone the panel would come back over the book.
  if (!turned) showTab("listen");
  app.set({ listening: true, listenPage: text == null ? page : null, listenAway: away, listenError: "", listenFix: null, listenParts: [], listenIndex: -1 });
  if (text == null) followVoice();
  const next = () => {
    if (text == null && page < viewer.numPages && (continuePages ?? prefs().autoContinue)) return runListen(null, { continuePages, page: page + 1, turned: true });
    app.set({ listening: false, listenPage: null, listenAway: false, listenStatus: t("listen.done") });
  };
  let capability = "tts";
  try {
    let speakText = text ?? (await viewer.getPageText(page));
    if (!on()) return;
    if (!speakText.trim()) {
      if (!turned) throw new Error(t("listen.noText"));
      // A picture or blank page on the way: show it for a moment and go on.
      app.set({ listenStatus: t("listen.skipPage", { page }) });
      await new Promise((r) => setTimeout(r, 1800));
      return on() ? next() : undefined;
    }
    const own = detectLanguage(speakText);
    let say = lang || own;
    if (text == null) {
      const source = prefs().sourceLang === "auto" ? own : prefs().sourceLang;
      const target = prefs().targetLang;
      say = target || source;
      if (target && target !== source) {
        const cached = S().book.translations.find((x) => x.page === page && x.lang === target);
        if (!cached && !needAi("translate", retry)) return app.set({ listening: false, listenPage: null, listenStatus: "" });
        app.set({ listenStatus: t("listen.translating", { page, lang: displayLang(target) }) });
        capability = "translate";
        speakText = cached?.text || (await ai.translate(speakText, { source, target }));
        capability = "tts";
        if (!on()) return;
      }
    }
    say ||= "en-IN";
    app.set({ listenStatus: t("listen.preparing", { lang: displayLang(say) }) });
    const p = ai.speak(speakText, {
      lang: say,
      onProgress: (i, n) =>
        on() && app.set({ listenIndex: i - 1, listenStatus: text == null ? t("listen.readingPage", { page, i, n }) : t("listen.readingSel", { i, n }) }),
    });
    speaking = p;
    app.set({ listenParts: p.parts });
    await p.done;
    if (speaking !== p) return;
    speaking = null;
    next();
  } catch (e) {
    if (on()) app.set({ listening: false, listenPage: null, listenError: e.message, listenFix: offerModel(capability, e, retry).fix || null });
  }
}

// ---------- Ask ----------
// Ask and Talk conversations are kept with the book (finished messages only).
function keepChats() {
  const b = S().book;
  if (!b) return;
  b.chat = S().chat.filter((m) => !m.pending && !m.error).map(({ role, content, question, page }) => ({ role, content, ...(question ? { question, page } : {}) }));
  b.talk = S().talk.filter((m) => !m.pending && !m.error && m.text).map(({ pending, ...m }) => m);
  persistSoon();
}
export function clearChat(which) {
  app.set(which === "talk" ? { talk: [] } : { chat: [] });
  keepChats();
}

// ---------- Talk to the book ----------
// Passages from anywhere in the book that match what the reader said (words
// and, when the book is indexed, meaning), plus the page they're on.
async function bookSources(message, page, opts = {}) {
  const book = S().book;
  const here = await search.pageSource(book, page).catch(() => null);
  return search.retrieve(message, { books: [book.id], keep: here ? [here] : [], ...opts });
}

export async function talkToBook(message, { lang = prefs().targetLang } = {}) {
  const m = message.trim();
  const book = S().book;
  if (!m || !book) return;
  const history = S()
    .talk.filter((x) => !x.pending && !x.error && x.text)
    .slice(-8)
    .map((x) => ({ role: x.role === "book" ? "assistant" : "user", content: x.text }));
  app.set((s) => ({ talk: [...s.talk, { role: "user", text: m }, { role: "book", pending: true }] }));
  const replace = (msg) => app.set((s) => ({ talk: [...s.talk.slice(0, -1), msg] }));
  try {
    const page = viewer.currentPage;
    const { sources } = await bookSources(m, page, { limit: 5, budget: 7000 });
    const passages = sources.map((x) => `[${x.type === "note" ? `Reader's ${x.kind || "note"} on page ${x.page}` : `Page ${x.page}`}]\n${x.text}`).join("\n\n");
    const text = stripThinkingTags(await ai.chat(talkMessages({ message: m, passages, knowledge: "", history, lang, bookTitle: title(), page, numPages: viewer.numPages })));
    if (S().book?.id !== book.id) return text;
    replace({ role: "book", text, page, question: m, lang, at: Date.now(), sources: sources.map(({ text, ...x }) => x) });
    keepChats();
    return text;
  } catch (e) {
    if (S().book?.id === book.id) replace({ role: "book", error: e.message, ...offerModel("chat", e, () => (app.set((s) => ({ talk: s.talk.slice(0, -2) })), talkToBook(message, { lang }))) });
    throw e;
  }
}
const stripThinkingTags = (s) => s.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/[*_#`]/g, "").trim();

export const openTalk = () => app.set({ talkOpen: true, toolbar: null });

export async function askQuestion(question) {
  const q = question.trim();
  const book = S().book;
  if (!q || !book) return;
  if (!needAi("chat", () => askQuestion(question))) return;
  const history = S().chat.filter((m) => !m.pending && !m.error).slice(-6).map(({ role, content }) => ({ role, content }));
  app.set((s) => ({ chat: [...s.chat, { role: "user", content: q }, { role: "assistant", pending: true }] }));
  const replace = (msg) => app.set((s) => ({ chat: [...s.chat.slice(0, -1), msg] }));
  try {
    const page = viewer.currentPage;
    const { context, sources } = await bookSources(q, page);
    const answer = await ai.chat(askMessages({ question: q, context, history, lang: prefs().targetLang, level: prefs().level, bookTitle: title(), page }));
    if (S().book?.id !== book.id) return answer; // another book was opened: this one's chat isn't on screen
    replace({ role: "assistant", content: answer, question: q, page, sources: sources.map(({ text, ...x }) => x) });
    keepChats();
    return answer;
  } catch (e) {
    if (S().book?.id === book.id) {
      // Asked again with another model: the question takes the place of this one.
      const retry = () => (app.set((s) => ({ chat: s.chat.slice(0, -2) })), askQuestion(question));
      replace({ role: "assistant", error: e.message, ...offerModel("chat", e, retry) });
    }
    throw e;
  }
}

// ---------- Search and ask across the library ----------
export const searchLibrary = (query, opts) => search.search(query, opts);

// ---------- Find in the open book ----------
// app.find: { q, hits: [{ page, k }], i, loading, n }. Every match is marked on
// the pages; the one at `i` is brought into view.
let findRun = 0;
let findTimer;
export async function openFind(q, { page, exact = false } = {}) {
  const book = S().book;
  if (!book || !viewer) return;
  clearTimeout(findTimer);
  const run = ++findRun;
  q = q.trim();
  if (panelCovers()) setPanel(false);
  app.set({ find: { q, hits: [], i: 0, loading: Boolean(q), n: run }, annot: null, toolbar: null });
  if (!q) return viewer.setFind(null);
  const hits = await matches(book, q).catch(() => []);
  if (run !== findRun || S().book?.id !== book.id) return;
  // From the page asked for on; round to the start when there's nothing after it.
  const i = Math.max(0, hits.findIndex((h) => h.page >= (page || viewer.currentPage)));
  app.set({ find: { q, hits, i, loading: false, n: run } });
  viewer.setFind(pattern(q), hits[i]);
  if (hits.length) leaveVoice(), viewer.revealFind();
  else if (exact) goTo(page);
}
export function typeFind(q) {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => openFind(q), 180);
}
export function stepFind(d) {
  const f = S().find;
  if (!f?.hits.length) return;
  const i = (f.i + d + f.hits.length) % f.hits.length;
  app.set({ find: { ...f, i } });
  leaveVoice();
  viewer.setFind(pattern(f.q), f.hits[i]);
  viewer.revealFind();
}
export function closeFind() {
  clearTimeout(findTimer);
  findRun++;
  if (!S().find) return;
  app.set({ find: null });
  viewer?.setFind(null);
}

// Go to a highlight, which has no card, and flash it.
export function showHighlight(id) {
  const n = findNote(id);
  if (!n) return;
  if (!S().annotsOn) setAnnotationsOn(true);
  if (panelCovers()) setPanel(false);
  if (n.page !== viewer.currentPage) goTo(n.page);
  let tries = 0;
  const look = () => {
    const marks = document.querySelectorAll(`.hl[data-id="${CSS.escape(id)}"]`);
    if (!marks.length) return void (++tries < 25 && setTimeout(look, 120)); // the page is still being drawn
    marks[0].scrollIntoView({ block: "center" });
    for (const m of marks) m.classList.add("flash");
    setTimeout(() => marks.forEach((m) => m.classList.remove("flash")), 1600);
  };
  setTimeout(look, 80);
}

// Open a search hit or a cited source: its book, at its page.
export async function openSource(src) {
  if (S().book?.id !== src.bookId) await openBookById(src.bookId);
  else showView("reader");
  setTimeout(() => goTo(src.page), S().book?.id === src.bookId ? 80 : 0);
  if (src.type === "note") showTab("knowledge");
}

// Conversations with the library: kept on this device, newest first. Each has
// its own answer language and level, which can be changed at any point.
const LIB_CHATS = "library-chats";
let libChatLoaded = null;
export const loadLibraryChats = () =>
  (libChatLoaded ??= (async () => {
    let list = await local.getMeta(LIB_CHATS).catch(() => null);
    if (!Array.isArray(list)) {
      // Before there were several: the one conversation there was.
      const old = await local.getMeta("library-chat").catch(() => null);
      list = Array.isArray(old) && old.length ? [{ id: crypto.randomUUID(), title: chatTitle(old[0].content), lang: prefs().targetLang, at: Date.now(), messages: old }] : [];
    }
    app.set((s) => ({ libChats: [...s.libChats, ...list], libChatId: s.libChatId || list[0]?.id || null }));
  })());
const chatTitle = (text) => (text.length > 60 ? `${text.slice(0, 58).trim()}…` : text);
const keepLibraryChats = () => {
  const list = S().libChats.map((c) => ({ ...c, messages: c.messages.filter((m) => !m.pending && !m.error).slice(-60) })).filter((c) => c.messages.length);
  return local.putMeta(LIB_CHATS, list.slice(0, 100), { quiet: true }).catch(() => {});
};
const patchChat = (id, fn) => app.set((s) => ({ libChats: s.libChats.map((c) => (c.id === id ? { ...c, ...fn(c) } : c)) }));
export const libraryChat = (s = S()) => s.libChats.find((c) => c.id === s.libChatId) || null;
export const libraryChatLang = (s = S()) => libraryChat(s)?.lang ?? s.libChatLang ?? prefs().targetLang;

export const libraryChatLevel = (s = S()) => libraryChat(s)?.level ?? s.libChatLevel ?? prefs().level;

export const newLibraryChat = () => app.set({ libChatId: null, libChatLang: libraryChatLang(), libChatLevel: libraryChatLevel() });
export const openLibraryChat = (id) => app.set({ libChatId: id });
export function setLibraryChatLang(lang) {
  const c = libraryChat();
  if (!c) return app.set({ libChatLang: lang });
  patchChat(c.id, () => ({ lang }));
  keepLibraryChats();
}
export function setLibraryChatLevel(level) {
  const c = libraryChat();
  if (!c) return app.set({ libChatLevel: level });
  patchChat(c.id, () => ({ level }));
  keepLibraryChats();
}
export async function renameLibraryChat(id) {
  const c = S().libChats.find((x) => x.id === id);
  const title = c && (await ask({ title: t("hub.rename"), input: c.title, ok: t("common.ok") }));
  if (!title) return;
  patchChat(id, () => ({ title }));
  keepLibraryChats();
}
export async function deleteLibraryChat(id) {
  const c = S().libChats.find((x) => x.id === id);
  if (!c || !(await confirmAsk({ title: t("hub.deleteQ"), message: c.title, ok: t("common.delete"), danger: true }))) return;
  app.set((s) => {
    const libChats = s.libChats.filter((x) => x.id !== id);
    return { libChats, libChatId: s.libChatId === id ? libChats[0]?.id || null : s.libChatId };
  });
  keepLibraryChats();
}

export async function askLibrary(question) {
  const q = question.trim();
  if (!q) return;
  if (!needAi("chat", () => askLibrary(question))) return;
  await loadLibraryChats();
  let chat = libraryChat();
  if (!chat) {
    chat = { id: crypto.randomUUID(), title: chatTitle(q), lang: libraryChatLang(), level: libraryChatLevel(), at: Date.now(), messages: [] };
    app.set((s) => ({ libChats: [chat, ...s.libChats], libChatId: chat.id, libChatLang: null, libChatLevel: null }));
  }
  const { id, lang, level = prefs().level } = chat;
  const history = chat.messages
    .filter((m) => !m.pending && !m.error)
    .slice(-6)
    .map(({ role, content }) => ({ role, content }));
  // The latest conversation comes first in the list.
  patchChat(id, (c) => ({ at: Date.now(), messages: [...c.messages, { role: "user", content: q }, { role: "assistant", pending: true }] }));
  app.set((s) => ({ libChats: [...s.libChats].sort((a, b) => b.at - a.at) }));
  const replace = (msg) => patchChat(id, (c) => ({ messages: [...c.messages.slice(0, -1), msg] }));
  try {
    await persistNow();
    const { context, sources, info } = await search.retrieve(q, { limit: 10, budget: 9000 });
    const answer = await ai.chat(libraryMessages({ question: q, context, history, lang, level, books: info.books }));
    replace({ role: "assistant", content: answer, question: q, sources: sources.map(({ text, ...x }) => x) });
    keepLibraryChats();
    return answer;
  } catch (e) {
    const retry = () => (patchChat(id, (c) => ({ messages: c.messages.slice(0, -2) })), app.set({ libChatId: id }), askLibrary(question));
    replace({ role: "assistant", error: e.message, ...offerModel("chat", e, retry) });
    throw e;
  }
}

// Meaning search for some books: shows what it takes (requests, tokens, price
// and where the text goes), asks, then embeds them one by one with progress (S().indexing).
export async function indexForMeaning(ids) {
  const emb = embedder();
  if (!emb) {
    openSettings("search");
    return;
  }
  if (S().indexing) return toast(t("srch.busy"), "info");
  const all = await local.listBooks();
  const books = ids ? all.filter((b) => ids.includes(b.id)).map((b) => (S().book?.id === b.id ? S().book : b)) : all;
  const ests = [];
  for (const b of books) ests.push(await search.estimate(b));
  const passages = ests.reduce((s, e) => s + e.passages, 0);
  const missing = ests.filter((e) => e.missingFile).length;
  const tokens = ests.reduce((s, e) => s + e.tokens, 0);
  const message =
    t("srch.costService", { n: passages, books: books.length, requests: ests.reduce((s, e) => s + e.requests, 0), tokens: tokens.toLocaleString(), service: emb.name, model: emb.model }) +
    (emb.price ? ` ${t("srch.price", { price: emb.price })}` : "");
  const ok = await confirmAsk({ title: t("srch.indexTitle"), message: missing ? `${message}\n\n${t("srch.missing", { n: missing })}` : message, ok: t("srch.indexGo") });
  if (!ok) return;
  const ctl = new AbortController();
  let done = 0;
  try {
    for (const [i, b] of books.entries()) {
      if (ctl.signal.aborted || ests[i].missingFile) continue;
      app.set((s) => ({ indexing: { title: b.title, i: i + 1, n: books.length, done: 0, total: ests[i].passages, stop: () => ctl.abort(), hidden: s.indexing?.hidden } }));
      await search.indexMeaning(b, { signal: ctl.signal, onProgress: (d, total) => app.set((s) => ({ indexing: s.indexing && { ...s.indexing, done: d, total } })) });
      done++;
    }
    if (!ctl.signal.aborted) toast(t("srch.indexed", { n: done }), "success");
  } catch (e) {
    toast(e.message, "error");
  } finally {
    app.set({ indexing: null, searchRev: S().searchRev + 1 });
  }
}
export async function stopMeaning(id) {
  await search.forgetMeaning(id);
  app.set({ searchRev: S().searchRev + 1 });
}

// ---------- Pages without text ----------
// Scanned pages, pages whose text is unreadable, and pages whose pictures or
// tables have no text are found when a PDF is opened (once per book, in the
// background). Nothing is sent until the reader agrees; see reader/docai.js.
const readMap = (sc) => Object.fromEntries((sc?.read || []).map((n) => [n, 1]));
const setScan = (bookId, patch) => app.set((s) => ({ scan: s.scan?.bookId === bookId ? { ...s.scan, ...patch } : s.scan }));
let checking = null;

async function prepareScanned(book) {
  checking?.abort();
  checking = null;
  if ((book.format || "pdf") !== "pdf") return app.set({ scan: null });
  const r = await docai.saved(book.id);
  if (S().book?.id !== book.id) return;
  viewer.setReadPages(r.pages);
  app.set({ scan: { bookId: book.id, check: r.check, read: Object.keys(r.pages).map(Number), unclear: Object.keys(r.unclear || {}).map(Number), dismissed: r.dismissed } });
  if (r.check?.v === docai.CHECK_VERSION && r.check.pages === viewer.numPages) return;
  if (S().reading[book.id] || openReadJob(book.id)) return; // a "Read pages" job checks it
  // Not checked yet (added before page reading ran on adding): the job checks and reads it.
  if (readOpts().auto) return readInBackground(book);
  const ctl = new AbortController();
  checking = ctl;
  const check = await viewer.checkPages({ signal: ctl.signal }).catch(() => null); // the book was closed meanwhile
  if (!check || ctl.signal.aborted || S().book?.id !== book.id) return;
  await docai.save(book.id, { check });
  setScan(book.id, { check });
}

export async function dismissScan() {
  const sc = S().scan;
  if (!sc) return;
  setScan(sc.bookId, { dismissed: true });
  await docai.save(sc.bookId, { dismissed: true });
}

// ---------- reading pages that have no usable text ----------
// Settings → Features chooses who reads them (this device by
// default, Sarvam Document AI, or a model that sees); Settings → Reading, whether
// that happens when a PDF is added or only when asked.
const readOpts = () => ({ auto: true, lang: "auto", ...(prefs().pageRead || {}) });
// For pages this device can't read well: the provider chosen, or else Sarvam.
export function betterReader() {
  const chosen = ai.pageReader();
  return chosen.engine === "device" ? ai.pageReader({ engine: "sarvam" }) : chosen;
}
const jobReader = ({ engine, connection, model }) => ({ engine, connection, model });
export const currentReader = () => {
  const r = ai.pageReader();
  return { ...jobReader(r), name: r.name };
};
// Can this reader run? If not, say what's missing and open the settings for it.
function readerReady(reader) {
  if (reader.ready) return true;
  toast(readerMissing(reader), "info");
  openSettings(reader.engine === "vision" && reader.connection ? "features" : "providers");
  return false;
}
const readerMissing = (reader) => (reader.engine === "sarvam" ? t("read.jobNeedsKey") : t("read.jobNeedsSetup", { name: reader.name || "AI" }));
const setReading = (id, v) =>
  app.set((s) => {
    const r = { ...s.reading };
    if (v) r[id] = { ...r[id], ...v };
    else delete r[id];
    return { reading: r };
  });

// The language to read in: the one chosen, or "auto": found from the pages'
// writing system (ocr.js), preferring the book's language when it fits.
const readLang = (check, list, chosen = readOpts().lang) => chosen || "auto";

// Read `list` of a book with an engine; each page is kept as soon as it's back.
// The language to tell a paid page reader. Sarvam takes pages for an Indian
// language unless told, so with "Auto-detect" it is found on this device: from
// the text already known of the book, else from how the pages look.
async function scanLanguage(book, pdf, list, engine) {
  if (prefs().sourceLang !== "auto" || engine !== "sarvam") return prefs().sourceLang;
  const saved = Object.values((await docai.saved(book.id)).pages || {}).slice(0, 3);
  const known = detectLanguage(saved.map((p) => p.text).join("\n"));
  if (known) return known;
  const { detectLang } = await import("../reader/ocr.js");
  const code = await detectLang(pdf, list, "").catch(() => "");
  return (code && LANGUAGES.map(([c]) => c).find((c) => ocrLangFor(c) === code)) || "auto";
}

async function runReading(book, list, { job, reader, lang, check, pdf, ctl, onBusy }) {
  const { engine } = reader;
  let name = reader.name;
  const busy = (done, dl) => {
    setReading(book.id, { phase: "read", done, total: list.length, dl, engine, name, page: list[done] });
    onBusy?.(done);
  };
  const kind = (n) => (check.figure.includes(n) ? "figure" : check.scan.includes(n) || check.garbled.includes(n) ? "scan" : "page");
  busy(0);
  let got = 0;
  const onPages = async (all) => {
    // Pages read too unclearly keep their own text; Document AI is offered for them.
    const part = {};
    const prev = await docai.saved(book.id);
    const unclear = { ...(prev.unclear || {}) };
    for (const [n, p] of Object.entries(all)) {
      if (p.unclear) unclear[n] = p.conf || 0;
      else {
        part[n] = Object.assign(p, { kind: kind(Number(n)), engine, job, ...(engine === "vision" ? { model: reader.model } : {}) });
        delete unclear[n];
      }
    }
    setScan(book.id, { unclear: Object.keys(unclear).map(Number) });
    if (!Object.keys(part).length) return docai.save(book.id, { unclear });
    got += Object.keys(part).length;
    const next = await docai.save(book.id, { unclear, pages: { ...prev.pages, ...part } });
    search.forgetText(book.id);
    if (S().book?.id === book.id) {
      viewer.setReadPages(next.pages);
      fixQuotes(part);
    }
    setScan(book.id, { read: Object.keys(next.pages).map(Number) });
    app.set({ searchRev: S().searchRev + 1 });
  };
  let failed = [];
  try {
    if (engine === "device") {
      const { ocrPages } = await import("../reader/ocr.js");
      await ocrPages(pdf, list, { engine: reader.model || "paddle", lang, hint: ocrLangFor(prefs().sourceLang), signal: ctl.signal, onProgress: busy, onPages, onEngine: (e) => (name = DEVICE_ENGINES[e === "paddle" ? "" : e]) });
    } else {
      const bytes = await local.getFile(book.id);
      if (!bytes) throw new Error(t("err.missingFile"));
      ({ failed } = await docai.readPages(reader, { bytes, pdf, pages: list, language: await scanLanguage(book, pdf, list, engine), signal: ctl.signal, onProgress: (done) => busy(done), onPages }));
    }
  } catch (e) {
    if (!(e.name === "AbortError" || ctl.signal.aborted)) throw e;
  }
  return { got, failed };
}

// When a PDF is added: a "Read pages" job checks its pages and reads the ones
// without usable text in the background (Jobs panel). The book opens meanwhile.
const openReadJob = (bookId) => S().jobs.find((j) => j.kind === "read" && j.bookId === bookId && ["queued", "running", "paused"].includes(j.status));
export async function readInBackground(book, { pages, reader = ai.pageReader(), lang, again } = {}) {
  if ((book.format || "pdf") !== "pdf") return;
  const o = readOpts();
  if (!pages && !o.auto) return;
  const { createJob, resumeJob } = await import("./jobs.js");
  const old = openReadJob(book.id);
  if (old) return old.status === "paused" ? resumeJob(old.id) : old;
  return createJob({ bookId: book.id, bookTitle: book.title, kind: "read", from: 1, to: book.pages || 1, opts: { ...jobReader(reader), name: reader.name, byDefault: JSON.stringify(jobReader(reader)) === JSON.stringify(jobReader(ai.pageReader())), lang: lang || o.lang, pages, ...(again ? { again: true } : {}) } });
}

// Run a "Read pages" job (called by jobs.js). Pages already read are skipped,
// so a paused or interrupted job carries on where it stopped.
export async function readJob(job, ctl, patch) {
  const book = (S().book?.id === job.bookId && S().book) || (await local.getBook(job.bookId));
  if (!book) throw new Error(t("job.bookGone"));
  const abort = new AbortController();
  ctl.onHalt = () => abort.abort();
  setReading(book.id, { phase: "check", done: 0, total: 0, job: job.id });
  let pdf;
  try {
    const bytes = await local.getFile(book.id);
    if (!bytes) throw new Error(t("err.missingFile"));
    const { openPdfDoc, PDF_OPS } = await import("../reader/pdfViewer.js");
    pdf = await openPdfDoc(bytes);
    const saved = await docai.saved(book.id);
    let check = saved.check?.v === docai.CHECK_VERSION && saved.check.pages === pdf.numPages ? saved.check : null;
    if (!check) {
      setReading(book.id, { total: pdf.numPages });
      check = await docai.checkPages(pdf, { OPS: PDF_OPS, signal: abort.signal, onProgress: (done) => setReading(book.id, { done }) });
      if (!check) return; // paused
      await docai.save(book.id, { check });
      setScan(book.id, { check });
    }
    const reader = ai.pageReader(jobReader(job.opts));
    const { engine } = reader;
    if (!reader.ready) throw new Error(readerMissing(reader));
    // Pages with real text and a picture keep their own text on the device; the others also describe the picture.
    const wanted = job.opts.pages || [...check.scan, ...check.garbled, ...(engine === "device" ? [] : check.figure)].sort((x, y) => x - y);
    // Asked to read pages again with another engine: a page counts as read once this job has read it.
    const isRead = (n) => {
      const p = saved.pages[n];
      return Boolean(p) && (!job.opts.again || p.job === job.id);
    };
    // Pages this device couldn't read clearly aren't tried again on it.
    const list = wanted.filter((n) => !isRead(n) && !(engine === "device" && !job.opts.pages && saved.unclear?.[n] != null));
    const before = wanted.length - list.length;
    patch(job.id, { from: 1, to: pdf.numPages, total: Math.max(1, wanted.length), next: before, done: before });
    if (!list.length) return patch(job.id, { status: "done", finishedAt: Date.now(), next: wanted.length });
    const { got, failed } = await runReading(book, list, {
      job: job.id,
      reader,
      lang: readLang(check, list, job.opts.lang),
      check,
      pdf,
      ctl: abort,
      onBusy: (done) => patch(job.id, { next: before + done, done: before + done }),
    });
    if (ctl.halt) return;
    patch(job.id, { status: "done", finishedAt: Date.now(), next: wanted.length, done: wanted.length - failed.length, failed });
    if (got) toast(t(failed.length ? "read.bgPartly" : "read.bgDone", { title: book.title.replace(/\.pdf$/i, ""), n: got, failed: failed.length }), failed.length ? "info" : "success");
    const unclear = Object.keys((await docai.saved(book.id)).unclear || {}).length;
    if (engine === "device" && unclear) toast(t("read.unclearToast", { title: book.title.replace(/\.pdf$/i, ""), n: unclear }), "info");
  } finally {
    pdf?.loadingTask?.destroy().catch?.(() => {});
    setReading(book.id, null);
  }
}

// Read pages now (the reader bar, the zoom menu): the given ones, or every page that needs it.
export async function readWithDocAi(pages) {
  const book = S().book;
  const sc = S().scan;
  if (!book || !sc || sc.bookId !== book.id) return;
  if (S().reading[book.id] || openReadJob(book.id)) return toast(t("docai.busy"), "info");
  const list = pages || docai.candidates(sc.check, readMap(sc));
  if (!list.length) return toast(t("docai.nothing"), "info");
  const check = sc.check || { scan: [], garbled: [], figure: [] };
  const count = (k) => list.filter((n) => check[k].includes(n)).length;
  const o = readOpts();
  const lang = readLang(check, list, o.lang);
  const start = async (reader, language) => {
    if (!readerReady(reader)) return;
    if (pages) await forgetRead(book.id, pages);
    await readInBackground(book, { pages: list, reader, lang: reader.engine === "device" ? language : null });
    toast(t("read.started"), "info");
  };
  // Once the way to read has been chosen (here or in Settings), it isn't asked again.
  const current = ai.pageReader();
  if (o.chosen || current.engine === "vision") return start(current, lang);
  const sarvam = ai.pageReader({ engine: "sarvam" });
  const parts = [count("scan") && t("read.partScan", { n: count("scan") }), count("garbled") && t("read.partGarbled", { n: count("garbled") }), count("figure") && t("read.partFigure", { n: count("figure") })].filter(Boolean);
  const choices = fitReaders(
    [
      ...Object.entries(DEVICE_ENGINES).map(([m, name]) => ({ value: `device:${m}`, label: t("read.deviceWith", { name }), hint: t(`read.hint.${m || "paddle"}`) })),
      { value: "sarvam", label: t("read.sarvam"), hint: sarvam.ready ? t("read.sarvamHint", { cost: readCost(list.length) }) : t("read.sarvamNoKey") },
    ],
    { lang, pages: list.length, figures: count("figure"), sarvamReady: sarvam.ready },
  );
  const answer = await ask({
    title: t("docai.title"),
    message: `${pages ? t("read.onePage", { page: pages.join(", ") }) : t("read.summary", { n: list.length, parts: parts.join(", ") })}\n\n${t("read.remember")}`,
    choices,
    choice: choices.find((c) => c.recommended)?.value || `device:${current.engine === "device" ? current.model : ""}`,
    select: { for: (c) => c.startsWith("device"), label: t("read.lang"), options: [["auto", t("read.langAuto")], ...ocrLanguages(currentLocale())], value: lang },
    ok: t("docai.go", { n: list.length }),
  });
  if (!answer) return;
  const onDevice = answer.choice.startsWith("device");
  // Without a key nothing is remembered: the reader is sent to add one, and asked again.
  if (!onDevice && !readerReady(sarvam)) return;
  // Remember the choice (and a language picked by hand) for next time.
  const s = getSettings();
  saveSettings({
    ...s,
    routing: { ...s.routing, ocr: { connection: onDevice ? DEVICE : sarvam.connection, model: onDevice ? answer.choice.slice(7) : "" } },
    reading: { ...s.reading, pageRead: { ...o, chosen: true, ...(onDevice && answer.select ? { lang: answer.select } : {}) } },
  });
  await start(ai.pageReader(), answer.select || lang);
}
// What this computer can take: memory (GB, where the browser says) and processor cores.
export function deviceInfo() {
  const nav = globalThis.navigator || {};
  return { memory: nav.deviceMemory || null, cores: nav.hardwareConcurrency || null };
}

// Mark the ways to read (choices with values "device:", "device:tesseract",
// "device:docling", "sarvam") for these pages and this computer: the one that
// suits best is "recommended", with why; those that can't be used here are
// disabled, with why. lang: the language to read (a Tesseract code, or "auto":
// then the book's). avoid: the way a page was just read with.
export function fitReaders(choices, { lang, pages = 0, figures = 0, sarvamReady = false, avoid } = {}) {
  const dev = deviceInfo();
  const guess = !lang || lang === "auto" ? ocrLangFor(prefs().sourceLang) : lang;
  const name = guess ? ocrLangName(guess, currentLocale()) : "";
  const weak = (dev.memory && dev.memory < 4) || (dev.cores && dev.cores < 4);
  const strong = dev.cores >= 8 && (!dev.memory || dev.memory >= 8);
  const out = choices.map((c) => ({ ...c }));
  const docling = out.find((c) => c.value === "device:docling");
  if (docling && lang && lang !== "auto" && !doclingReads(lang)) Object.assign(docling, { disabled: true, hint: t("read.noLangHint", { lang: ocrLangName(lang, currentLocale()) }) });
  else if (docling && dev.memory && dev.memory < 8) Object.assign(docling, { disabled: true, hint: t("read.doclingNoMemory") });
  const ok = (v) => v !== avoid && out.find((c) => c.value === v && !c.disabled);
  const tables = pages > 0 && figures > pages / 2;
  const paddleReads = !guess || Boolean(paddleModelFor(guess));
  // PaddleOCR has no model for some languages (Kannada, Bengali, …): it hands them to Tesseract.
  const paddle = out.find((c) => c.value === "device:");
  if (paddle && !paddleReads) paddle.hint = t("read.paddleHandsOn", { lang: name });
  const order = [
    tables && sarvamReady && ["sarvam", t("read.whySarvamTables")],
    tables && strong && guess && doclingReads(guess) && ["device:docling", t("read.whyDocling")],
    weak && ["device:tesseract", t("read.whyLight")],
    paddleReads && guess && ["device:", t("read.whyPaddle", { lang: name })],
    !paddleReads && ["device:tesseract", t("read.whyTesseract", { lang: name })],
    !paddleReads && sarvamReady && ["sarvam", t("read.whySarvamLang", { lang: name })],
    paddleReads && ["device:", t("read.whyPaddleAny")],
    paddleReads && ["device:tesseract", t("read.whySecond")],
    sarvamReady && ["sarvam", t("read.whySecond")],
  ].filter(Boolean);
  const [pick, why] = order.find(([v]) => ok(v)) || [];
  const best = pick && out.find((c) => c.value === pick);
  if (best) Object.assign(best, { recommended: true, why });
  return out;
}

// What Sarvam charges for n pages, in rupees.
export const readCost = (n) => (n * DOC_PRICE_PER_PAGE).toFixed(2);
// "Read with Sarvam · ₹0.50", or "Read with <provider>".
export const readWithLabel = (reader, n) => (reader.engine === "sarvam" ? t("read.useSarvam", { cost: readCost(n) }) : t("read.with", { name: reader.name }));

// Pages the device couldn't read clearly: read them with the better reader
// (asked for from the reader bar, so no dialog; the cost is on the button).
export async function readUnclear() {
  const book = S().book;
  const sc = S().scan;
  if (!book || !sc?.unclear?.length) return;
  if (S().reading[book.id] || openReadJob(book.id)) return toast(t("docai.busy"), "info");
  const reader = betterReader();
  if (!readerReady(reader)) return;
  await readInBackground(book, { pages: [...sc.unclear].sort((a, b) => a - b), reader });
  toast(t("read.started"), "info");
}

// The badge on a page that was read: see its OCR text or the original, and OCR
// it another way. The original's text can be selected and copied in both.
function readPageMenu(n, anchor) {
  if (!S().book || !viewer) return;
  const unclear = S().scan?.unclear?.includes(n) && !S().scan.read.includes(n);
  const shown = viewer.pageViews[n] === "text";
  openMenu(anchor, [
    ...(unclear ? [] : [{ icon: shown ? "file" : "eye", label: t(shown ? "read.showOriginal" : "read.showText"), action: () => viewer.setPageView(n, shown ? "" : "text") }]),
    { icon: "scan", label: t("read.otherWay"), action: () => ocrPage(n) },
  ]);
}

// OCR one page with a method picked now. Nothing about it is remembered.
export async function ocrPage(n) {
  const book = S().book;
  if (!book) return;
  if (S().reading[book.id] || openReadJob(book.id)) return toast(t("docai.busy"), "info");
  const last = (await docai.saved(book.id)).pages[n];
  const used = !last ? null : last.engine === "device" ? `device:${last.by === "paddle" ? "" : last.by === "docling" ? "docling" : "tesseract"}` : last.engine === "vision" ? "vision" : "sarvam";
  const ways = [
    ...Object.entries(DEVICE_ENGINES).map(([model, name]) => [`device:${model}`, ai.pageReader({ engine: "device", model }), t("read.deviceWith", { name }), t(`read.hint.${model || "paddle"}`)]),
    ["sarvam", ai.pageReader({ engine: "sarvam" }), t("read.sarvam"), null],
  ];
  const pageLang = last?.lang || readOpts().lang;
  const chosen = ai.pageReader();
  if (chosen.engine === "vision") ways.push(["vision", chosen, [chosen.name, chosen.model].filter(Boolean).join(" · "), t("feat.ocr.vision", { name: chosen.name })]);
  const sarvamWay = ways.find(([v]) => v === "sarvam");
  sarvamWay[3] = sarvamWay[1].ready ? t("read.sarvamHint", { cost: readCost(1) }) : t("read.sarvamNoKey");
  const fit = fitReaders(
    ways.map(([value, , label, hint]) => ({ value, label: value === used ? `${label} · ${t("read.usedNow")}` : label, hint })),
    { lang: pageLang, pages: 1, figures: S().scan?.check?.figure?.includes(n) ? 1 : 0, sarvamReady: sarvamWay[1].ready, avoid: used },
  );
  const answer = await ask({
    title: t("read.pageTitle", { n }),
    choices: fit,
    choice: fit.find((c) => c.recommended)?.value || ways.map(([v]) => v).find((v) => v !== used),
    select: { for: (c) => c.startsWith("device"), label: t("read.lang"), options: [["auto", t("read.langAuto")], ...ocrLanguages(currentLocale())], value: readOpts().lang },
    ok: t("read.go"),
  });
  if (!answer) return;
  const reader = ways.find(([v]) => v === answer.choice)[1];
  if (!readerReady(reader)) return;
  await readInBackground(book, { pages: [n], reader, lang: reader.engine === "device" ? answer.select : null, again: true });
  toast(t("read.started"), "info");
}

// Pages asked for by number are read even if they were read before.
const forgetRead = async (bookId, pages) => docai.save(bookId, { pages: Object.fromEntries(Object.entries((await docai.saved(bookId)).pages).filter(([n]) => !pages.includes(Number(n)))) });

// Highlights made on a page before it was read hold the old font's nonsense:
// take their words again from the text that was read under the same spot.
function fixQuotes(part) {
  let changed = false;
  for (const note of S().book.notes) {
    const p = part[note.page];
    if (!p || p.kind === "figure" || !note.rects?.length || !note.quote) continue;
    const words = p.blocks.flatMap((b) => b.words || []);
    const inside = (w) => note.rects.some((r) => {
      const cx = (w.box[0] + w.box[2]) / 2;
      const cy = (w.box[1] + w.box[3]) / 2;
      return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
    });
    const hit = words.filter(inside);
    if (hit.length) {
      note.quote = hit.map((w) => w.t).join(" ");
      changed = true;
    }
  }
  if (changed) {
    persistSoon();
    bump();
  }
}

// ---------- Knowledge ----------
// Save a note, unless the same one is already there: then say so and keep that.
export function addNote(fields) {
  const book = S().book;
  // A highlight inside a longer one adds nothing either.
  const inside = (n) => {
    if (fields.kind !== "highlight" || n.kind !== "highlight" || n.page !== fields.page || !n.rects?.length || !fields.rects?.length) return false;
    return fields.rects.every((r) => n.rects.some((q) => r.x >= q.x - 0.006 && r.x + r.w <= q.x + q.w + 0.006 && r.y >= q.y - 0.006 && r.y + r.h <= q.y + q.h + 0.006));
  };
  const old = findCopy(book.notes, fields) || book.notes.find(inside);
  if (old) return alreadyThere(old);
  const note = makeNote(fields);
  book.notes.push(note);
  persistSoon();
  viewer.setHighlights(highlights());
  bump();
  toast(t("kb.saved", { page: note.page }), "success");
  return note;
}
export function updateNote(id, patch) {
  const n = findTranslation(id) || S().book.notes.find((x) => x.id === id);
  if (!n) return;
  Object.assign(n, patch);
  persistSoon();
  viewer.setHighlights(highlights());
  bump();
}

// Show icons and overlays on the PDF, or hide them to see the page as it is.
export function setAnnotationsOn(on) {
  localStorage.setItem("readcraft.annots", on ? "on" : "off");
  app.set({ annotsOn: on, annot: null });
  viewer?.setAnnotationsVisible(on);
}

// ---------- Rewrite ----------
// Rewrites a selected passage and shows the result over it on the page.
export async function runRewrite({ text, page, rects }, style, instruction = "", { again = false } = {}) {
  const book = S().book;
  const old = !again && findSame(book.notes, { kind: "rewrite", page, quote: text, rects, style: instruction || style });
  if (old) return alreadyThere(old);
  const retry = () => runRewrite({ text, page, rects }, style, instruction, { again });
  if (!needAi("chat", retry)) return;
  const pending = { id: `pending-${Date.now()}`, page, rects, kind: "rewrite", overlay: true, pending: true, quote: text };
  if (!S().annotsOn) setAnnotationsOn(true);
  app.set((s) => ({ pendingNotes: [...s.pendingNotes, pending] }));
  viewer.setHighlights(highlights());
  const done = () => {
    app.set((s) => ({ pendingNotes: s.pendingNotes.filter((p) => p !== pending) }));
    viewer.setHighlights(highlights());
  };
  try {
    const pageText = await viewer.getPageText(page).catch(() => "");
    // Without a passage it is the whole page (made by a job).
    const out = (await ai.chat(rewriteMessages({ text: text || pageText, style, instruction, context: text ? pageText : "", bookTitle: book.title }))).trim();
    done();
    const note = makeNote({ page, quote: text, note: out, kind: "rewrite", rects, overlay: true, style: instruction || style });
    // The reader just asked for it: show it, even if pages are set to show the original.
    if (prefs().pageText === "original") note.show = "changed";
    await changeBook(book.id, (b) => putNote(b, note));
    toast(t("rw.done"), "success");
    return note;
  } catch (e) {
    done();
    if (!offerModel("chat", e, retry).fix) toast(e.message, "error");
    throw e;
  }
}

// Something outside the reader (a job) changed the open book.
// Saved at once: a fast job would keep postponing a delayed save.
export function bookChanged() {
  viewer?.setHighlights(highlights());
  bump();
  return persistNow();
}

export function deleteNote(id) {
  const b = S().book;
  const tr = findTranslation(id);
  if (tr) b.translations = b.translations.filter((x) => x !== tr);
  else b.notes = b.notes.filter((n) => n.id !== id);
  if (S().explain?.id === id) app.set({ explain: null });
  if (S().translation?.id === id) app.set({ translation: null });
  persistSoon();
  viewer.setHighlights(highlights());
  bump();
}

export async function summarize(from, to) {
  const book = S().book;
  from = Math.max(1, from);
  to = Math.min(viewer.numPages, Math.max(from, to));
  const quote = from === to ? "" : t("kb.pagesRange", { from, to });
  const old = findSame(book.notes, { kind: "summary", page: from, quote, lang: prefs().targetLang });
  if (old) return alreadyThere(old).note;
  if (!needAi("chat", () => summarize(from, to))) return;
  const text = await viewer.getRangeText(from, to);
  if (!text.trim()) throw new Error(t("listen.noText"));
  try {
    const out = await ai.chat(summaryMessages({ text, lang: prefs().targetLang, bookTitle: book.title, from, to }));
    await keepResult(book.id, { page: from, note: out, kind: "summary", lang: prefs().targetLang || detectLanguage(out) || "", quote });
    toast(t("kb.saved", { page: from }), "success");
    return out;
  } catch (e) {
    if (offerModel("chat", e, () => summarize(from, to).catch(() => {})).fix) return;
    throw e;
  }
}

// ---------- Story ----------
export async function runStory(text, from, to) {
  const retry = () => runStory(text, from, to);
  if (!needAi("chat", retry)) return;
  const book = S().book;
  const here = () => S().book?.id === book.id;
  const panels = S().storyPanels;
  app.set({ storyStatus: "writing", storyProgress: { done: 0, total: panels }, story: null });
  try {
    const source = text || (await viewer.getRangeText(from, to));
    if (!source.trim()) throw new Error(t("listen.noText"));
    const style = STORY_STYLES[S().storyStyle][2];
    const lang = prefs().targetLang;
    const made = await writeStory((m, o) => ai.chat(m, o), { text: source, lang, style, panels, bookTitle: book.title, onProgress: (done, total) => here() && app.set({ storyProgress: { done, total } }), stopped: () => !here() });
    if (!made.panels.length) return;
    const story = { ...made, from, to, style, lang: lang || detectLanguage(made.panels.map((p) => p.narration).join(" ")) || "", createdAt: new Date().toISOString() };
    await changeBook(book.id, (b) => b.stories.push(story));
    if (!here()) return story;
    app.set({ story, storyStatus: null });
    if (isConfigured("image")) illustrate(book.id, story);
    return story;
  } catch (e) {
    if (here()) app.set({ storyStatus: { error: e.message, ...offerModel("chat", e, retry) } });
    throw e;
  }
}

// Draw the pictures a story doesn't have yet.
export async function illustrate(bookId, story) {
  for (const p of story.panels) {
    if (p.image) continue;
    p.loading = true;
    bump();
    try {
      p.image = await ai.image(`${p.image_prompt}. Style: ${story.style}. No text in the image.`);
    } catch (e) {
      delete p.loading;
      bump();
      if (!offerModel("image", e, () => illustrate(bookId, story)).fix) toast(e.message, "error");
      return;
    }
    delete p.loading;
    // The stored story is this same object while its book is open, else a copy.
    await changeBook(bookId, (b) => {
      const kept = b.stories.find((x) => x.createdAt === story.createdAt);
      if (kept && kept !== story) kept.panels = structuredClone(story.panels);
    }).catch(() => {});
  }
}

export function narrate(text, lang) {
  if (!isConfigured("tts")) return null;
  try {
    return ai.speak(text, { lang });
  } catch {
    return null;
  }
}

// ---------- storage, sync, backup ----------
// Connected storage saves on its own; this runs a full sync now (pull + push).
export async function syncTo() {
  await persistNow();
  await syncNow();
  toast(t("sync.done"), "success");
}

// Start syncing once the library is loaded; refresh the UI after a pull.
export function startSync() {
  initSync(library, {
    pulled: async (ids) => {
      await reloadLibrary();
      const open = S().book;
      if (open && ids.includes(open.id)) {
        const fresh = await local.getBook(open.id);
        if (!fresh) closeBook();
        else {
          Object.assign(open, fresh, { lastPage: open.lastPage });
          bump();
          viewer?.setHighlights(highlights());
        }
      }
    },
  });
}

export async function exportBackup() {
  await persistNow();
  const data = await local.exportAll({ settings: settingsWithoutSecrets() });
  download(`readcraft-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), "application/json");
  toast(t("store.exported"), "success");
}

export async function importBackup(file, { replace }) {
  const data = JSON.parse(await file.text());
  if (replace && S().book) closeBook();
  const res = await local.importAll(data, { replace });
  if (replace && data.settings) {
    const cur = getSettings();
    // Restore preferences, keep the secrets that are in this browser.
    saveSettings({ ...cur, appearance: data.settings.appearance ?? cur.appearance, reading: data.settings.reading ?? cur.reading });
  }
  await reloadLibrary();
  toast(t("store.imported", { n: res.books }), "success");
}

export async function clearAll() {
  closeBook();
  await local.clear();
  await reloadLibrary();
  toast(t("store.cleared"), "success");
}

// ---------- language names ----------
import { langName } from "../config.js";
import { currentLocale } from "../i18n/index.js";
export function displayLang(code) {
  if (!code) return t("lang.same");
  if (code === "auto") return t("lang.auto");
  try {
    const base = code.split("-")[0];
    // Chinese needs its script (Simplified / Traditional) to tell the two apart.
    const tag = base === "zh" ? (code === "zh-TW" ? "zh-Hant" : "zh-Hans") : base;
    const name = new Intl.DisplayNames([currentLocale()], { type: "language" }).of(tag);
    if (name && name !== base) return name;
  } catch {}
  return langName(code);
}

// ---------- rotate, draw and type on pages ----------
export function rotateBook(dir = 1) {
  const b = S().book;
  if (!b || !viewer || viewer.flow) return;
  b.rotation = (((b.rotation || 0) + dir * 90) % 360 + 360) % 360;
  viewer.setRotation(b.rotation);
  forgetThumb(b.id); // the card shows the page the way it's turned
  persistSoon();
  bump();
}

export const DRAW_COLORS = ["#111827", "#e11d48", "#2563eb", "#16a34a", "#f59e0b"];
const DRAW_DEFAULT = { tool: "pen", color: DRAW_COLORS[1], width: 2, size: 14 };
// d: null to stop, or { tool, color, width, size } (missing fields keep their value)
export function setDraw(d) {
  if (!viewer) return;
  if (d) {
    const prev = S().draw || JSON.parse(localStorage.getItem("readcraft.draw") || "null") || DRAW_DEFAULT;
    d = { ...DRAW_DEFAULT, ...prev, ...d };
    localStorage.setItem("readcraft.draw", JSON.stringify(d));
    if (panelCovers()) setPanel(false);
  }
  viewer.marks.onHistory ||= (can) => app.set({ canUndo: can });
  viewer.marks.setTool(d);
  app.set({ draw: d || null, toolbar: null, selection: null });
}
export const undoMark = () => viewer?.marks.undo();
export function clearMarksOnPage(page = viewer?.currentPage) {
  for (const m of (S().book?.marks || []).filter((m) => m.page === page)) viewer.marks.remove(m.id);
}

// The PDF with drawings, text boxes, highlights and rotation written into it.
export async function downloadEditedPdf(id = S().book?.id) {
  if (S().book?.id === id) await persistNow();
  const book = await local.getBook(id);
  const bytes = book && (await local.getFile(id));
  if (!bytes) return toast(t("err.missingFile"), "error");
  if (book.format && book.format !== "pdf") return toast(t("draw.pdfOnly"), "error");
  const tid = toast(t("draw.saving"), "info", { sticky: true });
  try {
    const { pdfWithEdits } = await import("../features/pdfEdits.js");
    const out = await pdfWithEdits(bytes, book, noteLabel);
    download(`${bookName(book.title)} (edited).pdf`, out, "application/pdf");
  } catch (e) {
    console.warn(e);
    toast(t("draw.saveFailed"), "error");
  } finally {
    dismissToast(tid);
  }
}

// The label written on each note in an exported PDF: its type, and for a rewrite the mode used.
function noteLabel(n) {
  const kind = t(`kind.${n.kind}`) || n.kind;
  if (n.kind !== "rewrite") return kind;
  const mode = n.style && REWRITE_STYLES[n.style] ? t(`rw.${n.style}`) : n.style;
  return mode ? `${kind} · ${mode}` : kind;
}

// ---------- downloading books and folders ----------
// A PDF has "edits" when it has highlights, notes on the page, drawings, text
// boxes or a rotation: those can be written into the downloaded copy.
const hasEdits = (b) => (b.format || "pdf") === "pdf" && Boolean(b.marks?.length || b.rotation || b.notes?.some((n) => (n.note || "").trim() || (n.quote || "").trim() || n.rects?.length));
const fileName = (title) => title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "book";

async function bookFile(book, withEdits) {
  let bytes = await local.getFile(book.id);
  if (!bytes && connected()) bytes = await fetchBookFile(book);
  if (!bytes) throw new Error(t("err.missingFile"));
  if (!withEdits || !hasEdits(book)) return { name: fileName(book.title), bytes };
  const { pdfWithEdits } = await import("../features/pdfEdits.js");
  const name = fileName(book.title).replace(/\.pdf$/i, "");
  return { name: `${name} (${t("dl.withNotesTag")}).pdf`, bytes: await pdfWithEdits(bytes, book, noteLabel) };
}

// Ask "with my notes and drawings" or "original" when it matters.
async function askEdits(title, count, many = false) {
  if (!count) return false;
  const a = await ask({
    title,
    message: t("dl.which", { n: count }),
    choices: [
      { value: "edits", label: t("dl.withEdits"), hint: t("dl.withEditsHint") },
      { value: "original", label: t(many ? "dl.originals" : "dl.original"), hint: t(many ? "dl.originalsHint" : "dl.originalHint") },
    ],
    choice: "edits",
    ok: t("dl.go"),
  });
  return a ? a.choice === "edits" : null;
}

export async function downloadBook(id) {
  if (S().book?.id === id) await persistNow();
  const book = await local.getBook(id);
  if (!book) return;
  const withEdits = await askEdits(t("dl.bookTitle", { title: bookName(book.title) }), hasEdits(book) ? 1 : 0);
  if (withEdits === null) return;
  const tid = toast(t("dl.preparing"), "info", { sticky: true });
  try {
    const f = await bookFile(book, withEdits);
    download(f.name, f.bytes, (book.format || "pdf") === "pdf" ? "application/pdf" : "application/octet-stream");
  } catch (e) {
    toast(e.message || String(e), "error");
  } finally {
    dismissToast(tid);
  }
}

// Every book in a folder and its sub-folders, as one .zip keeping the folders.
export async function downloadFolder(folderId) {
  if (S().book) await persistNow();
  const folder = library.folders.find((f) => f.id === folderId);
  if (!folder) return;
  const inside = new Set([folderId, ...library.descendants(folderId)]);
  const books = (await local.listBooks()).filter((b) => inside.has(library.placements[`book:${b.id}`]));
  if (!books.length) return toast(t("dl.emptyFolder"), "info");
  const withEdits = await askEdits(t("dl.folderTitle", { name: folder.name }), books.filter(hasEdits).length, true);
  if (withEdits === null) return;
  const tid = toast(t("dl.preparing"), "info", { sticky: true });
  try {
    const { zipSync } = await import("fflate");
    const files = {};
    let missing = 0;
    for (const b of books) {
      const f = await bookFile(b, withEdits).catch(() => null);
      if (!f) {
        missing++;
        continue;
      }
      // the folder path below the downloaded folder
      const path = library.pathOf(library.placements[`book:${b.id}`]);
      const sub = path.slice(path.findIndex((x) => x.id === folderId) + 1).map((x) => fileName(x.name));
      let name = [...sub, f.name].join("/");
      for (let i = 2; files[name]; i++) name = [...sub, f.name.replace(/(\.[^.]+)?$/, ` (${i})$1`)].join("/");
      files[name] = [f.bytes, { level: 0 }]; // books are already compressed
    }
    download(`${fileName(folder.name)}.zip`, zipSync(files), "application/zip");
    if (missing) toast(t("dl.missing", { n: missing }), "info");
  } catch (e) {
    toast(e.message || String(e), "error");
  } finally {
    dismissToast(tid);
  }
}

// ---------- passphrase protection (screens in Vault.jsx) ----------
const OFFER = "readcraft.vault.offer"; // "never" once the reader says so
let offeredThisVisit = false;
// Offer protection after a key or a book is added: once a visit, and never
// again after "Don't ask again". Setup has its own step, so not during it.
export function offerProtect(reason) {
  if (isProtected() || offeredThisVisit || S().onboarding || localStorage.getItem(OFFER) === "never") return;
  offeredThisVisit = true;
  app.set({ vault: { mode: "setup", reason } });
}
export const neverOfferProtect = () => localStorage.setItem(OFFER, "never");
export const openVault = (mode) => app.set({ vault: { mode } });
