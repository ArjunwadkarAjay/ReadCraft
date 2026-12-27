import "./style.css";
import { LANGUAGES, getSettings, langName, onSettingsChange, saveSettings, settingsWithoutSecrets } from "./config.js";
import { ai, isConfigured, playback } from "./providers/index.js";
import { PdfViewer } from "./reader/pdfViewer.js";
import { local, newBook, hashBytes, storageKind } from "./storage/local.js";
import { createGitHubStore } from "./storage/github.js";
import { createDriveStore } from "./storage/gdrive.js";
import { Library } from "./features/library.js";
import { LEVELS, askMessages, explainMessages, parseJson, storyMessages, summaryMessages } from "./features/prompts.js";
import { download, knowledgeAsText, makeNote, slugify, toJson, toMarkdown } from "./features/knowledge.js";
import { applyI18n, currentLocale, generateLocale, onLocaleChange, setLocale, t } from "./i18n/index.js";
import { isDesktop } from "./platform.js";
import { applyTheme, resolvedMode } from "./ui/theme.js";
import { hydrateIcons, icon } from "./ui/icons.js";
import { initSettings, openSettings } from "./ui/settings.js";
import { createLibraryView } from "./ui/libraryView.js";
import { createStoryPlayer } from "./ui/storyPlayer.js";
import { Visualizer } from "./ui/visualizer.js";
import { ask, confirmAsk, openMenu } from "./ui/dialogs.js";
import { $, $$, busy, esc, formatBytes, md, skeleton, stripMd, toast } from "./ui/dom.js";

// ================= state =================
const state = {
  view: "library",
  book: null,
  tab: "explain",
  panelOpen: true,
  selection: null,
  explain: null,
  translation: null,
  chat: [],
  player: null,
  listening: false,
  kbFilter: "all",
  storyPanels: 4,
  storyStyle: 0,
  addFolder: "library",
};

const STORY_STYLES = [
  ["🧩", "story.style.comic", "comic strip with friendly characters"],
  ["🦚", "story.style.fable", "Panchatantra-style fable with animals"],
  ["🎨", "story.style.folk", "Indian folk tale with warm watercolour art"],
  ["🚀", "story.style.scifi", "sci-fi adventure"],
  ["🌸", "story.style.manga", "manga"],
  ["📚", "story.style.kids", "children's picture book"],
];

const library = new Library();
let libView;
const viewer = new PdfViewer($("#viewer"), { onPageChange });
const viz = new Visualizer($("#viz"));
playback.onAudio = (audio) => viz.connect(audio);
const player = createStoryPlayer($("#story-out"), {
  narrate: (text, lang) => {
    if (!isConfigured("tts")) return null;
    try {
      return ai.speak(text, { lang });
    } catch {
      return null;
    }
  },
  onClose: () => ($("#story-setup").hidden = false),
});

// ================= helpers =================
const prefs = () => getSettings().reading;
const setPref = (key, value) => saveSettings({ ...getSettings(), reading: { ...getSettings().reading, [key]: value } });
const title = () => state.book?.title || "this document";

let persistTimer;
function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 400);
}
function persistNow() {
  clearTimeout(persistTimer);
  return state.book ? local.putBook(state.book) : Promise.resolve();
}

// Localised language names, falling back to the English list.
function displayLang(code) {
  if (code === "auto") return t("lang.auto");
  try {
    const base = code.split("-")[0];
    const name = new Intl.DisplayNames([currentLocale()], { type: "language" }).of(base);
    if (name && name !== base) return name;
  } catch {}
  return langName(code);
}
const langSelect = (sel, list, value) => (sel.innerHTML = list.map((c) => `<option value="${c}" ${c === value ? "selected" : ""}>${esc(displayLang(c))}</option>`).join(""));

const withViewTransition = (fn) => (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches ? document.startViewTransition(fn) : fn());

// ================= views =================
function showView(name) {
  if (name === "reader" && !state.book) return;
  withViewTransition(() => {
    state.view = name;
    $("#view-library").hidden = name !== "library";
    $("#view-reader").hidden = name !== "reader";
    $$(".viewswitch button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    moveGlider();
  });
  if (name === "library") persistNow().then(() => libView.reload());
}
$$(".viewswitch button").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));

function moveGlider() {
  const active = $(".viewswitch button.active");
  const g = $(".viewswitch-glider");
  if (!active || !g) return;
  g.style.width = `${active.offsetWidth}px`;
  g.style.transform = `translateX(${active.offsetLeft - 4}px)`;
}
window.addEventListener("resize", moveGlider);

// ================= opening documents =================
async function addBook(bytes, { title: name, source, id, folder }) {
  id ??= `${source.type}-${await hashBytes(bytes)}`;
  let book = await local.getBook(id);
  const isNew = !book;
  book ??= newBook({ id, title: name, source });
  await local.putFile(id, bytes);
  await local.putBook(book);
  if (isNew && folder && folder !== "library" && library.rootOf(folder) === "library") {
    library.placements[`book:${id}`] = folder;
    await library.save();
  }
  return book;
}

async function openBook(book, bytes) {
  if (state.book && state.book.id !== book.id) await persistNow();
  stopListening();
  player.stop();
  state.book = book;
  state.chat = [];
  state.explain = state.translation = null;
  book.openedAt = Date.now();
  $("#nav-book").textContent = book.title.replace(/\.pdf$/i, "");
  $('.viewswitch [data-view="reader"]').disabled = false;
  document.title = `${book.title} · ReadCraft`;
  showView("reader");
  await viewer.open(bytes, { fit: true });
  $("#zoom-label").textContent = `${Math.round(viewer.scale * 100)}%`;
  book.pages = viewer.numPages;
  persistSoon();
  viewer.setHighlights(book.notes.filter((n) => n.rects?.length));
  if (book.lastPage > 1) setTimeout(() => viewer.goTo(book.lastPage), 60);
  resetPanels();
  renderKnowledge();
  renderSavedStories();
  $("#story-out").innerHTML = "";
  $("#story-setup").hidden = false;
  if (phone.matches) setPanel(false); // phones open on the page; tools come up from the tab bar
}

async function addAndOpen(bytes, meta) {
  const book = await addBook(bytes, meta);
  $("#add-dialog").close();
  await openBook(book, bytes);
}

async function addFiles(files, folder) {
  const pdfs = [...files].filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
  if (!pdfs.length) return toast(t("add.onlyPdf"), "error");
  if (pdfs.length === 1) {
    const bytes = new Uint8Array(await pdfs[0].arrayBuffer());
    return addAndOpen(bytes, { title: pdfs[0].name, source: { type: "local", ref: pdfs[0].name }, folder });
  }
  for (const f of pdfs) await addBook(new Uint8Array(await f.arrayBuffer()), { title: f.name, source: { type: "local", ref: f.name }, folder });
  $("#add-dialog").close();
  toast(t("add.added", { n: pdfs.length }), "success");
  showView("library");
}

// ----- add dialog -----
function openAdd(folder = "library") {
  state.addFolder = library.rootOf(folder) === "library" ? folder : "library";
  $("#add-target").textContent = ["readcraft", t("lib.root.library"), ...library.pathOf(state.addFolder).map((f) => f.name)].join(" / ");
  const g = getSettings().storage.github;
  $("#gh-repo").value ||= g.repo;
  $("#gh-branch").value ||= g.branch;
  $("#drive-link").value ||= getSettings().storage.gdrive.folderId;
  $("#add-dialog").showModal();
}
function showPane(name) {
  $$("#add-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.pane === name));
  $$(".add-pane").forEach((p) => (p.hidden = p.dataset.pane !== name));
}
$$("#add-tabs button").forEach((b) => b.addEventListener("click", () => showPane(b.dataset.pane)));
$("#add-dialog [data-close]").addEventListener("click", () => $("#add-dialog").close());
$("#btn-add").addEventListener("click", () => openAdd(state.view === "library" ? libView.folder : "library"));
$("#file-input").addEventListener("change", async (e) => {
  await busy(null, () => addFiles(e.target.files, state.addFolder));
  e.target.value = "";
});

$("#link-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const url = $("#link-url").value.trim();
  busy(e.submitter, async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(t("err.download", { status: res.status }));
    const bytes = new Uint8Array(await res.arrayBuffer());
    await addAndOpen(bytes, { title: decodeURIComponent(url.split("/").pop() || "document.pdf").replace(/(\.pdf)?$/i, ".pdf"), source: { type: "url", ref: url }, folder: state.addFolder });
  });
});

function fileRows(list, items) {
  list.innerHTML = items.length
    ? items.map((it, i) => `<li style="--i:${i}"><button data-i="${i}">${icon("file", 18)}<span>${esc(it.label)}</span><small>${esc(it.meta || "")}</small>${icon("arrowRight", 16)}</button></li>`).join("")
    : `<li class="field-hint">${esc(t("add.noPdfs"))}</li>`;
  $$("button[data-i]", list).forEach((b) => b.addEventListener("click", () => busy(b, items[b.dataset.i].open)));
}

$("#gh-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const repo = $("#gh-repo").value.trim();
  const branch = $("#gh-branch").value.trim() || "main";
  const s = getSettings();
  saveSettings({ ...s, storage: { ...s.storage, github: { ...s.storage.github, repo, branch } } });
  busy(e.submitter, async () => {
    const store = createGitHubStore(getSettings().storage.github);
    const docs = await store.listDocuments();
    fileRows($("#gh-list"), docs.map((d) => ({
      label: d.path,
      meta: formatBytes(d.size || 0),
      open: async () => addAndOpen(await store.readFile(d.path), { title: d.path.split("/").pop(), source: { type: "github", ref: `${store.label}:${d.path}` }, id: `github-${store.label}:${d.path}`, folder: state.addFolder }),
    })));
  });
});

$("#drive-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const link = $("#drive-link").value.trim();
  busy(e.submitter, async () => {
    const store = createDriveStore(getSettings().storage.gdrive);
    if (/folders\//.test(link)) {
      const files = await store.listDocuments(link);
      fileRows($("#drive-list"), files.map((f) => ({
        label: f.name,
        meta: f.size ? formatBytes(Number(f.size)) : "",
        open: async () => addAndOpen((await store.readFile(f.id)).bytes, { title: f.name, source: { type: "gdrive", ref: f.id }, id: `gdrive-${f.id}`, folder: state.addFolder }),
      })));
    } else {
      const { name, bytes } = await store.readFile(link);
      await addAndOpen(bytes, { title: name, source: { type: "gdrive", ref: link }, id: `gdrive-${link}`, folder: state.addFolder });
    }
  });
});

// ----- drag files anywhere -----
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer.types.includes("Files")) return;
  dragDepth++;
  document.body.classList.add("file-drag");
});
window.addEventListener("dragleave", () => --dragDepth <= 0 && ((dragDepth = 0), document.body.classList.remove("file-drag")));
window.addEventListener("dragover", (e) => e.dataTransfer.types.includes("Files") && e.preventDefault());
window.addEventListener("drop", (e) => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("file-drag");
  busy(null, () => addFiles(e.dataTransfer.files, state.view === "library" ? libView.folder : "library"));
});

// ================= library items =================
async function openItem(item) {
  const b = item.book;
  if (state.book?.id !== b.id) {
    const bytes = await local.getFile(b.id);
    if (!bytes) return toast(t("err.missingFile"), "error");
    await openBook(await local.getBook(b.id), bytes);
  } else showView("reader");
  if (item.kind === "knowledge") showTab("knowledge");
  if (item.kind === "translation") {
    setTimeout(() => viewer.goTo(item.data.page), 120);
    showTab("translate");
    showTranslation({ ...item.data, quote: "" }, { cached: true });
  }
  if (item.kind === "story") {
    showTab("story");
    $("#story-setup").hidden = true;
    player.render(state.book.stories.find((s) => s.createdAt === item.data.createdAt) || item.data);
  }
}

async function deleteItem(item) {
  const id = item.book.id;
  if (item.kind === "book") {
    await local.deleteBook(id);
    delete library.placements[`book:${id}`];
    await library.save();
    if (state.book?.id === id) closeBook();
  } else {
    const b = state.book?.id === id ? state.book : await local.getBook(id);
    if (item.kind === "knowledge") b.notes = [];
    if (item.kind === "translation") b.translations = b.translations.filter((x) => !(x.page === item.data.page && x.lang === item.data.lang));
    if (item.kind === "story") b.stories = b.stories.filter((s) => s.createdAt !== item.data.createdAt);
    await local.putBook(b);
    if (state.book?.id === id) {
      viewer.setHighlights(b.notes.filter((n) => n.rects?.length));
      renderKnowledge();
      renderSavedStories();
    }
  }
  await library.load();
  toast(t("lib.deleted"), "success");
}

function closeBook() {
  stopListening();
  viewer.close();
  state.book = null;
  $('.viewswitch [data-view="reader"]').disabled = true;
  $("#nav-book").textContent = t("nav.reader");
  document.title = "ReadCraft";
}

// ================= reader chrome =================
function onPageChange(n, total) {
  $("#page-input").value = n;
  $("#page-input").max = total;
  $("#page-count").textContent = `/ ${total}`;
  $("#read-progress").style.width = `${total ? (n / total) * 100 : 0}%`;
  if (state.book) {
    state.book.lastPage = n;
    persistSoon();
    renderPagemap();
  }
}
$("#prev").addEventListener("click", () => viewer.goTo(viewer.currentPage - 1));
$("#next").addEventListener("click", () => viewer.goTo(viewer.currentPage + 1));
$("#page-input").addEventListener("change", (e) => viewer.goTo(Number(e.target.value)));
const setZoom = async (z) => {
  await viewer.setScale(z);
  $("#zoom-label").textContent = `${Math.round(viewer.scale * 100)}%`;
  viewer.setHighlights(state.book.notes.filter((n) => n.rects?.length));
};
$("#zoom-in").addEventListener("click", () => setZoom(viewer.scale + 0.25));
$("#zoom-out").addEventListener("click", () => setZoom(viewer.scale - 0.25));
document.addEventListener("keydown", (e) => {
  if (state.view !== "reader" || e.target.closest("input, textarea, select, [contenteditable], dialog, .storyboard")) return;
  if (e.key === "ArrowRight" || e.key === "PageDown") viewer.goTo(viewer.currentPage + 1);
  if (e.key === "ArrowLeft" || e.key === "PageUp") viewer.goTo(viewer.currentPage - 1);
  if (e.key === "Escape") $("#sel-toolbar").hidden = true;
});

// ================= panel & rail =================
function showTab(name) {
  state.tab = name;
  $("#panel").dataset.tab = name;
  $$("#rail [data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab").forEach((s) => (s.hidden = s.dataset.tab !== name));
  $("#panel-title").textContent = t(`tab.${name}`);
  setPanel(true);
  syncRanges();
  if (name === "knowledge") renderKnowledge();
}
function setPanel(open) {
  state.panelOpen = open;
  if (!open) $("#panel").classList.remove("full");
  $("#view-reader").classList.toggle("panel-closed", !open);
  const rail = $("#rail");
  rail.style.setProperty("--ti", $$("#rail [data-tab]").findIndex((b) => b.dataset.tab === state.tab));
  rail.classList.toggle("collapsed", !open);
}
$$("#rail [data-tab]").forEach((b) => b.addEventListener("click", () => (state.tab === b.dataset.tab && state.panelOpen ? setPanel(false) : showTab(b.dataset.tab))));

// ----- phone bottom sheet: drag down to close, up to expand, tap handle to toggle -----
// Same query as the compact reader in style.css.
const phone = matchMedia("(max-width: 760px), (max-width: 1100px) and (orientation: portrait)");
(() => {
  const panel = $("#panel");
  let start = null;
  const begin = (e) => {
    if (!phone.matches || e.target.closest("select, input, button:not(#sheet-handle)")) return;
    start = { y: e.clientY, t: performance.now(), moved: false };
    panel.classList.add("dragging");
    e.target.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 4) start.moved = true;
    panel.style.setProperty("--drag", `${Math.max(dy, -120)}px`);
  };
  const end = (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    const fast = Math.abs(dy) / (performance.now() - start.t) > 0.5;
    panel.classList.remove("dragging");
    panel.style.removeProperty("--drag");
    if (!start.moved) panel.classList.toggle("full");
    else if (dy > 80 || (fast && dy > 20)) panel.classList.contains("full") && dy < 260 ? panel.classList.remove("full") : setPanel(false);
    else if (dy < -50) panel.classList.add("full");
    start = null;
  };
  for (const h of [$("#sheet-handle"), $(".panel-head")]) {
    h.addEventListener("pointerdown", begin);
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", end);
    h.addEventListener("pointercancel", end);
  }
})();
$("#panel-close").addEventListener("click", () => setPanel(false));

function renderPrefs() {
  const p = prefs();
  langSelect($("#pref-lang"), LANGUAGES.map(([c]) => c), p.targetLang);
  langSelect($("#source-lang"), ["auto", ...LANGUAGES.map(([c]) => c)], p.sourceLang);
  $("#pref-level").innerHTML = Object.keys(LEVELS).map((l) => `<option value="${l}" ${l === p.level ? "selected" : ""}>${esc(t(`level.${l}`))}</option>`).join("");
  $("#target-chip").textContent = displayLang(p.targetLang);
  $("#listen-continue").checked = p.autoContinue;
  $("#story-hint").textContent = isConfigured("image") ? "" : t("story.noImages");
}
$("#pref-lang").addEventListener("change", (e) => setPref("targetLang", e.target.value));
$("#source-lang").addEventListener("change", (e) => setPref("sourceLang", e.target.value));
$("#pref-level").addEventListener("change", (e) => setPref("level", e.target.value));
$("#listen-continue").addEventListener("change", (e) => setPref("autoContinue", e.target.checked));

// Story range defaults to the whole book.
function syncRanges() {
  if (!state.book) return;
  for (const id of ["story-from", "story-to"]) $(`#${id}`).max = viewer.numPages;
  $("#story-from").value = 1;
  $("#story-to").value = viewer.numPages || 1;
  clampPanels();
}

function resetPanels() {
  for (const p of ["explain", "translate"]) {
    $(`#${p}-empty`).hidden = false;
    $(`#${p}-result`).hidden = true;
  }
  $("#chat-log").querySelectorAll(".msg").forEach((m) => m.remove());
  $("#chat-empty").hidden = false;
  $("#listen-text").innerHTML = "";
  $("#listen-status").textContent = t("listen.idle");
}

// Shared result card renderer for Explain / Translate.
function showResult(prefix, { quote = "", loading = false, html = "", error = "", note = "" }) {
  $(`#${prefix}-empty`).hidden = true;
  const card = $(`#${prefix}-result`);
  card.hidden = false;
  card.classList.toggle("is-loading", loading);
  const src = $(`#${prefix}-source`);
  src.hidden = !quote;
  src.textContent = quote.length > 320 ? `${quote.slice(0, 320)}…` : quote;
  const noteEl = $(`#${prefix}-note`);
  if (noteEl) {
    noteEl.hidden = !note;
    noteEl.innerHTML = note;
  }
  $(`#${prefix}-out`).innerHTML = loading ? skeleton(5) : error ? errorBox(error) : html;
  $(".result-actions", card).hidden = loading || Boolean(error);
  card.classList.remove("enter");
  void card.offsetWidth;
  card.classList.add("enter");
  $("[data-fix]", card)?.addEventListener("click", () => openSettings("providers"));
}
function errorBox(message) {
  const fixable = /Settings|key|token/i.test(message);
  return `<div class="error-box">${icon("alert", 18)}<div><p>${esc(message)}</p>${fixable ? `<button class="btn sm" data-fix>${icon("key", 14)}<span>${esc(t("err.openSettings"))}</span></button>` : ""}</div></div>`;
}

// ================= selection toolbar =================
const toolbar = $("#sel-toolbar");
const coarse = matchMedia("(pointer: coarse)");
let selTimer;
function placeToolbar() {
  const sel = viewer.getSelection();
  if (!sel?.text) return (toolbar.hidden = true);
  state.selection = sel;
  const stage = $("#stage").getBoundingClientRect();
  toolbar.hidden = false;
  if (phone.matches) {
    // Phones: CSS centres the bar; sit it just above the sheet (or the dock),
    // clear of the native selection menu, unless the selection is down there.
    const limit = state.panelOpen ? $("#panel").getBoundingClientRect().top : stage.bottom - 72;
    let top = limit - stage.top - toolbar.offsetHeight - 12;
    if (sel.bounds.bottom > stage.top + top - 8) top = 10;
    toolbar.style.top = `${Math.max(10, top)}px`;
    return;
  }
  const w = toolbar.offsetWidth;
  const x = Math.min(stage.width - w - 12, Math.max(12, sel.bounds.left + sel.bounds.width / 2 - stage.left - w / 2));
  const above = sel.bounds.top - stage.top - 56;
  toolbar.style.left = `${x}px`;
  toolbar.style.top = `${above > 8 ? above : sel.bounds.bottom - stage.top + 10}px`;
}
document.addEventListener("selectionchange", () => {
  clearTimeout(selTimer);
  const has = Boolean(window.getSelection()?.toString().trim());
  if (!has) return (selTimer = setTimeout(() => (toolbar.hidden = true), 120));
  // Touch selection has no mouseup: wait for the handles to settle.
  if (coarse.matches && $("#viewer").contains(window.getSelection().anchorNode)) selTimer = setTimeout(placeToolbar, 400);
});
$("#viewer").addEventListener("mouseup", () => setTimeout(placeToolbar));
toolbar.addEventListener("pointerdown", (e) => e.preventDefault());
toolbar.addEventListener("mousedown", (e) => e.preventDefault());
toolbar.addEventListener("click", async (e) => {
  const act = e.target.closest("button")?.dataset.act;
  const sel = state.selection;
  if (!act || !sel) return;
  toolbar.hidden = true;
  window.getSelection().removeAllRanges();
  if (act === "explain") showTab("explain"), runExplain(sel.text, sel.page);
  if (act === "translate") showTab("translate"), runTranslate(sel.text, sel.page);
  if (act === "listen") runListen(sel.text, { continuePages: false });
  if (act === "highlight") addNote({ page: sel.page, quote: sel.text, kind: "highlight", rects: sel.rects });
  if (act === "note") {
    const note = await ask({ title: t("note.title"), quote: sel.text, textarea: "", ok: t("note.save") });
    if (note !== null) addNote({ page: sel.page, quote: sel.text, note, kind: "note", rects: sel.rects });
  }
  if (act === "story") showTab("story"), runStory(sel.text, sel.page, sel.page);
});

// ================= Page text for AI, with OCR fallback =================
const OCR_FIX_PROMPT =
  "You fix OCR mistakes in text from a scanned book or paper. Keep every word and the meaning. Repair broken words and line breaks, and fix obvious character errors. Do not add, translate or summarise. Output only the corrected text.";
const wordCount = (s = "") => (s.match(/[\p{L}\p{M}\p{N}]+/gu) || []).length;

// Text for the AI features. Uses the PDF's own text layer first.
// If that is empty (a scan), it runs OCR. If OCR finds nothing, it throws a clear error
// instead of an empty result. If OCR finds text, the user chooses between the OCR text
// as it is and a Sarvam clean-up. The choice is kept for that page while the book is open.
async function pageTextForAI(page) {
  const layer = await viewer.getPageText(page);
  if (wordCount(layer) >= 3) return layer;

  if (viewer.ocrCleaned?.has(page)) return viewer.ocrCleaned.get(page);

  const ocr = await viewer.getOcrText(page);
  if (wordCount(ocr) === 0) throw new Error(t("ocr.none"));

  const useSarvam = await confirmAsk({ title: t("ocr.title"), message: t("ocr.ask"), ok: t("ocr.useSarvam") });
  const text = useSarvam ? await ai.chat([{ role: "system", content: OCR_FIX_PROMPT }, { role: "user", content: ocr }], { maxTokens: 4000 }) : ocr;
  viewer.ocrCleaned ??= new Map();
  viewer.ocrCleaned.set(page, text);
  return text;
}

// ================= Explain =================
async function runExplain(quote, page, button) {
  showResult("explain", { quote: quote || "", loading: true });
  try {
    // A selection only exists where there is a text layer, so OCR is needed only for whole-page requests.
    const pageText = quote ? await viewer.getPageText(page) : await pageTextForAI(page);
    const out = await busy(button, () =>
      ai.chat(explainMessages({ text: quote || pageText, context: quote ? pageText : "", level: prefs().level, lang: prefs().targetLang, bookTitle: title() })),
    );
    state.explain = { text: out, page, quote: quote || "" };
    addNote({ page, quote: quote || "", note: out, kind: "explanation", lang: prefs().targetLang }, { silent: true });
    showResult("explain", { quote: quote || "", html: md(out) });
  } catch (e) {
    showResult("explain", { quote: quote || "", error: e.message });
  }
}
$("#explain-page").addEventListener("click", (e) => runExplain(null, viewer.currentPage, e.currentTarget));
$("#summarize-page").addEventListener("click", (e) => summarize(viewer.currentPage, viewer.currentPage, e.currentTarget));
$("#explain-result .result-actions").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  const x = state.explain;
  if (!act || !x) return;
  if (act === "save") addNote({ page: x.page, quote: x.quote, note: x.text, kind: "explanation", lang: prefs().targetLang });
  if (act === "listen") runListen(stripMd(x.text), { continuePages: false, lang: prefs().targetLang });
  if (act === "copy") await navigator.clipboard.writeText(x.text), toast(t("common.copied"), "success");
  if (act === "redo") runExplain(x.quote || null, x.page);
});

// ================= Translate =================
function showTranslation(tr, { cached = false } = {}) {
  state.translation = tr;
  showResult("translate", {
    quote: tr.quote || "",
    html: tr.text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join(""),
    note: cached ? `${icon("check", 14)}<span>${esc(t("translate.saved", { page: tr.page, lang: displayLang(tr.lang) }))}</span>` : "",
  });
}
async function runTranslate(text, page, button) {
  const { sourceLang: source, targetLang: target } = prefs();
  showResult("translate", { quote: text || "", loading: true });
  try {
    const input = text || (await viewer.getPageText(page));
    const out = await busy(button, () => ai.translate(input, { source, target }));
    const tr = { text: out, page, quote: text || "", lang: target, createdAt: new Date().toISOString() };
    showTranslation(tr);
    if (!text) {
      state.book.translations = state.book.translations.filter((x) => !(x.page === page && x.lang === target));
      state.book.translations.push({ page, lang: target, text: out, createdAt: tr.createdAt });
      // Keep one translation note per page and language, so it shows on the page's notes.
      state.book.notes = state.book.notes.filter((n) => !(n.kind === "translation" && n.page === page && n.lang === target));
      addNote({ page, note: out, kind: "translation", lang: target }, { silent: true });
      persistSoon();
    }
  } catch (e) {
    showResult("translate", { quote: text || "", error: e.message });
  }
}
$("#translate-page").addEventListener("click", (e) => {
  const page = viewer.currentPage;
  const cached = state.book.translations.find((x) => x.page === page && x.lang === prefs().targetLang);
  if (cached) return showTranslation({ ...cached, quote: "" }, { cached: true });
  runTranslate(null, page, e.currentTarget);
});
$("#translate-result .result-actions").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  const x = state.translation;
  if (!act || !x) return;
  if (act === "save") addNote({ page: x.page, quote: x.quote, note: x.text, kind: "translation", lang: x.lang });
  if (act === "listen") runListen(x.text, { continuePages: false, lang: x.lang });
  if (act === "copy") await navigator.clipboard.writeText(x.text), toast(t("common.copied"), "success");
  if (act === "redo") runTranslate(x.quote || null, x.page);
});

// ================= Listen =================
function setListening(on) {
  state.listening = on;
  viz.playing = on;
  $(".player").classList.toggle("playing", on);
  const b = $("#listen-toggle");
  b.dataset.tip = t(on ? "listen.stop" : "listen.play");
  b.setAttribute("aria-label", b.dataset.tip);
}
function stopListening() {
  const p = state.player;
  state.player = null;
  p?.stop();
  if (state.listening) $("#listen-status").textContent = t("listen.stopped");
  setListening(false);
}

async function runListen(text, { continuePages = prefs().autoContinue, lang = prefs().targetLang, page = viewer.currentPage } = {}) {
  stopListening();
  showTab("listen");
  const status = $("#listen-status");
  setListening(true);
  try {
    let speakText = text ?? (await pageTextForAI(page));
    const source = prefs().sourceLang === "auto" ? "en-IN" : prefs().sourceLang;
    if (text == null && lang !== source) {
      const cached = state.book.translations.find((x) => x.page === page && x.lang === lang);
      status.textContent = t("listen.translating", { page, lang: displayLang(lang) });
      speakText = cached?.text || (await ai.translate(speakText, { source: prefs().sourceLang, target: lang }));
    }
    if (!speakText.trim()) throw new Error(t("listen.noText"));
    status.textContent = t("listen.preparing", { lang: displayLang(lang) });
    const p = ai.speak(speakText, {
      lang,
      onProgress: (i, n) => {
        status.textContent = text == null ? t("listen.readingPage", { page, i, n }) : t("listen.readingSel", { i, n });
        $$("#listen-text span").forEach((s, j) => s.classList.toggle("active", j === i - 1));
        $(`#listen-text span[data-i="${i - 1}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      },
    });
    state.player = p;
    $("#listen-text").innerHTML = p.parts.map((part, i) => `<span data-i="${i}">${esc(part)} </span>`).join("");
    await p.done;
    if (state.player !== p) return;
    state.player = null;
    setListening(false);
    status.textContent = t("listen.done");
    if (continuePages && text == null && page < viewer.numPages) {
      viewer.goTo(page + 1);
      // Use the language selected now, so a change made while reading applies to the next page.
      runListen(null, { continuePages, lang: prefs().targetLang, page: page + 1 });
    }
  } catch (e) {
    setListening(false);
    status.innerHTML = errorBox(e.message);
    $("[data-fix]", status)?.addEventListener("click", () => openSettings("providers"));
  }
}
$("#listen-toggle").addEventListener("click", () => (state.listening ? stopListening() : runListen(null)));

// ================= Ask =================
$("#chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#chat-input").value.trim();
  if (!q || !state.book) return;
  $("#chat-input").value = "";
  $("#chat-empty").hidden = true;
  const log = $("#chat-log");
  log.insertAdjacentHTML("beforeend", `<div class="msg user">${esc(q)}</div><div class="msg bot pending"><span class="typing"><i></i><i></i><i></i></span></div>`);
  log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
  const pending = log.lastElementChild;
  try {
    const answer = await ai.chat(
      askMessages({ question: q, pageText: await pageTextForAI(viewer.currentPage), knowledge: knowledgeAsText(state.book, { max: 3000 }), history: state.chat.slice(-6), lang: prefs().targetLang, bookTitle: title(), page: viewer.currentPage }),
    );
    state.chat.push({ role: "user", content: q }, { role: "assistant", content: answer });
    addNote({ page: viewer.currentPage, quote: q, note: answer, kind: "qa", lang: prefs().targetLang }, { silent: true });
    pending.classList.remove("pending");
    pending.innerHTML = `${md(answer)}<div class="msg-actions"><button class="icon-btn xs" data-save data-tip="${esc(t("act.save"))}" aria-label="${esc(t("act.save"))}">${icon("bookmarkPlus", 16)}</button><button class="icon-btn xs" data-copy data-tip="${esc(t("common.copy"))}" aria-label="${esc(t("common.copy"))}">${icon("copy", 16)}</button></div>`;
    $("[data-save]", pending).addEventListener("click", () => addNote({ page: viewer.currentPage, quote: q, note: answer, kind: "qa", lang: prefs().targetLang }));
    $("[data-copy]", pending).addEventListener("click", () => navigator.clipboard.writeText(answer).then(() => toast(t("common.copied"), "success")));
  } catch (err) {
    pending.classList.remove("pending");
    pending.innerHTML = errorBox(err.message);
    $("[data-fix]", pending)?.addEventListener("click", () => openSettings("providers"));
  }
  log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
});
$$("[data-q]").forEach((b) =>
  b.addEventListener("click", () => {
    $("#chat-input").value = t(b.dataset.q);
    $("#chat-form").requestSubmit();
  }),
);

// ================= Knowledge =================
// Same page, kind, language and text is saved once. Generated results pass { silent: true }.
function addNote(fields, { silent = false } = {}) {
  const note = makeNote(fields);
  const dup = state.book.notes.some((n) => n.page === note.page && n.kind === note.kind && n.lang === note.lang && n.quote === note.quote && n.note === note.note);
  if (dup) {
    if (!silent) toast(t("note.already"), "info");
    return;
  }
  state.book.notes.push(note);
  persistSoon();
  viewer.setHighlights(state.book.notes.filter((n) => n.rects?.length));
  renderKnowledge();
  toast(t("kb.saved", { page: note.page }), "success");
}

function renderPagemap() {
  const el = $("#pagemap");
  const b = state.book;
  if (!b || !viewer.numPages) return (el.innerHTML = "");
  const pages = viewer.numPages;
  const bucket = Math.ceil(pages / 90);
  const n = Math.ceil(pages / bucket);
  const counts = new Array(n).fill(0);
  const translated = new Array(n).fill(false);
  b.notes.forEach((x) => counts[Math.floor((x.page - 1) / bucket)]++);
  b.translations.forEach((x) => (translated[Math.floor((x.page - 1) / bucket)] = true));
  const max = Math.max(1, ...counts);
  const cur = Math.floor((viewer.currentPage - 1) / bucket);
  el.setAttribute("aria-label", t("kb.mapLabel"));
  el.innerHTML = `<div class="pm-bars">${counts
    .map((c, i) => {
      const from = i * bucket + 1;
      const label = bucket > 1 ? `${from}–${Math.min(pages, from + bucket - 1)}` : `${from}`;
      return `<button class="pm-bar ${i === cur ? "current" : ""} ${translated[i] ? "translated" : ""}" style="--v:${c ? 0.18 + (c / max) * 0.82 : 0.06};--i:${i}" data-page="${from}" data-tip="${esc(t("kb.mapTip", { page: label, n: c }))}"></button>`;
    })
    .join("")}</div><div class="pm-legend"><span>1</span><span class="pm-key"><i class="k-notes"></i>${esc(t("kb.legendNotes"))}<i class="k-tr"></i>${esc(t("kb.legendTr"))}</span><span>${pages}</span></div>`;
  $$(".pm-bar", el).forEach((bar) => bar.addEventListener("click", () => viewer.goTo(Number(bar.dataset.page))));
}

function renderKnowledge() {
  const b = state.book;
  if (!b) return;
  const notes = b.notes.slice().sort((x, y) => x.page - y.page || x.createdAt.localeCompare(y.createdAt));
  const badge = $("#kb-badge");
  badge.hidden = !notes.length;
  badge.textContent = notes.length > 99 ? "99+" : notes.length;
  $("#kb-stats").innerHTML = `<strong>${notes.length}</strong> ${esc(t("kb.notes"))} · <strong>${new Set(notes.map((n) => n.page)).size}</strong> ${esc(t("kb.pages"))}`;
  renderPagemap();

  const kinds = [...new Set(notes.map((n) => n.kind))];
  if (state.kbFilter !== "all" && !kinds.includes(state.kbFilter)) state.kbFilter = "all";
  $("#kb-filters").innerHTML = ["all", ...kinds]
    .map((k) => `<button class="chip ${state.kbFilter === k ? "active" : ""}" data-k="${k}">${esc(t(`kind.${k}`))}<small>${k === "all" ? notes.length : notes.filter((n) => n.kind === k).length}</small></button>`)
    .join("");
  $$("#kb-filters [data-k]").forEach((c) => c.addEventListener("click", () => ((state.kbFilter = c.dataset.k), renderKnowledge())));

  const shown = state.kbFilter === "all" ? notes : notes.filter((n) => n.kind === state.kbFilter);
  $("#kb-list").innerHTML = shown.length
    ? shown
        .map(
          (n, i) => `<li class="kb-card kind-${n.kind}" data-id="${n.id}" style="--i:${Math.min(i, 12)}">
        <div class="kb-head">
          <button class="page-link" data-goto="${n.page}">p.${n.page}</button>
          <span class="tag">${esc(t(`kind.${n.kind}`))}</span>
          ${n.lang ? `<span class="field-hint">${esc(displayLang(n.lang))}</span>` : ""}
          <button class="icon-btn xs" data-del="${n.id}" data-tip="${esc(t("common.delete"))}" aria-label="${esc(t("common.delete"))}">${icon("trash", 15)}</button>
        </div>
        ${n.quote ? `<blockquote>${esc(n.quote.slice(0, 280))}</blockquote>` : ""}
        ${n.note ? `<div class="kb-note clamp">${md(n.note)}</div>` : ""}
      </li>`,
        )
        .join("")
    : `<li class="empty"><div class="empty-orb">${icon("bookmark", 26)}</div><p>${esc(t("kb.empty"))}</p></li>`;
  $$("#kb-list [data-goto]").forEach((x) => x.addEventListener("click", () => viewer.goTo(Number(x.dataset.goto))));
  $$("#kb-list .kb-note").forEach((x) => x.addEventListener("click", () => x.classList.toggle("clamp")));
  $$("#kb-list [data-del]").forEach((x) =>
    x.addEventListener("click", () => {
      const card = x.closest(".kb-card");
      card.classList.add("leaving");
      card.addEventListener(
        "animationend",
        () => {
          state.book.notes = state.book.notes.filter((n) => n.id !== x.dataset.del);
          persistSoon();
          viewer.setHighlights(state.book.notes.filter((n) => n.rects?.length));
          renderKnowledge();
        },
        { once: true },
      );
    }),
  );
}

async function summarize(from, to, button) {
  from = Math.max(1, from);
  to = Math.min(viewer.numPages, Math.max(from, to));
  await busy(button, async () => {
    const text = await viewer.getRangeText(from, to);
    const out = await ai.chat(summaryMessages({ text, lang: prefs().targetLang, bookTitle: title(), from, to }));
    addNote({ page: from, note: out, kind: "summary", lang: prefs().targetLang, quote: from === to ? "" : t("kb.pagesRange", { from, to }) });
  }).catch(() => {});
}

$("#kb-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(toMarkdown(state.book));
  toast(t("kb.copied"), "success");
});
$("#kb-more").addEventListener("click", (e) => {
  const st = getSettings().storage;
  openMenu(e.currentTarget, [
    { icon: "bookmarkPlus", label: t("kb.summarizeRange"), action: async () => {
      const v = await ask({ title: t("kb.summarizeRange"), message: t("kb.rangeHint"), input: `${viewer.currentPage}-${Math.min(viewer.numPages, viewer.currentPage + 2)}`, ok: t("kb.summarize") });
      const [a, b] = (v || "").split(/[-–,\s]+/).map(Number);
      if (a) summarize(a, b || a, null);
    } },
    { sep: true },
    { icon: "download", label: t("kb.exportMd"), action: () => download(`${slugify(state.book.title)}.knowledge.md`, toMarkdown(state.book), "text/markdown") },
    { icon: "download", label: t("kb.exportJson"), action: () => download(`${slugify(state.book.title)}.knowledge.json`, toJson(state.book), "application/json") },
    { sep: true },
    { icon: "github", label: t("kb.syncGithub"), disabled: !(st.github.repo && st.github.token), hint: st.github.repo ? "" : t("store.notSet"), action: () => busy(null, () => syncTo("github")) },
    { icon: "cloud", label: t("kb.syncDrive"), disabled: !st.gdrive.clientId, hint: st.gdrive.clientId ? "" : t("store.notSet"), action: () => busy(null, () => syncTo("gdrive")) },
  ]);
});

// ================= Story =================
function renderStorySetup() {
  $("#story-styles").innerHTML = STORY_STYLES.map(([emoji, key], i) => `<button class="style-chip ${state.storyStyle === i ? "active" : ""}" data-s="${i}"><span>${emoji}</span>${esc(t(key))}</button>`).join("");
  $$("#story-styles [data-s]").forEach((b) => b.addEventListener("click", () => ((state.storyStyle = Number(b.dataset.s)), renderStorySetup())));
}
// Panels can't exceed the number of pages in the range (and PANEL_MAX overall).
const PANEL_MAX = 12;
const storyPageCount = () => {
  const from = Number($("#story-from").value) || 1;
  const to = Number($("#story-to").value) || from;
  return Math.max(1, to - from + 1);
};
const panelLimit = () => Math.min(PANEL_MAX, storyPageCount());

function renderPanelChoices() {
  const max = panelLimit();
  const custom = ![3, 4, 6].includes(state.storyPanels);
  $$("#story-panels button").forEach((b) => {
    if (b.dataset.v === "custom") {
      b.classList.toggle("active", custom);
      b.textContent = custom ? String(state.storyPanels) : t("story.custom");
    } else {
      b.disabled = Number(b.dataset.v) > max;
      b.classList.toggle("active", state.storyPanels === Number(b.dataset.v));
    }
  });
}

function clampPanels() {
  const max = panelLimit();
  if (state.storyPanels > max) state.storyPanels = max;
  renderPanelChoices();
}

$$("#story-panels button").forEach((b) =>
  b.addEventListener("click", async () => {
    if (b.dataset.v === "custom") {
      const max = panelLimit();
      const typed = await ask({ title: t("story.panels"), message: t("story.panelsAsk", { max }), input: String(state.storyPanels), ok: t("common.ok") });
      if (typed === null) return;
      const n = Math.round(Number(typed));
      if (!Number.isFinite(n) || n < 1) return;
      if (n > max) toast(t("story.panelsMax", { max }), "info");
      state.storyPanels = Math.min(max, n);
    } else {
      state.storyPanels = Number(b.dataset.v);
    }
    renderPanelChoices();
  }),
);
$("#story-whole").addEventListener("click", () => {
  $("#story-from").value = 1;
  $("#story-to").value = viewer.numPages || 1;
  clampPanels();
});
["story-from", "story-to"].forEach((id) => $(`#${id}`).addEventListener("change", clampPanels));

async function runStory(text, from, to, button) {
  $("#story-setup").hidden = true;
  $("#story-out").innerHTML = `<div class="story-loading">${skeleton(3)}<p class="field-hint">${icon("wand", 16)} ${esc(t("story.writing"))}</p></div>`;
  try {
    const source = text || (await viewer.getRangeText(from, to));
    const style = STORY_STYLES[state.storyStyle][2];
    const raw = await busy(button, () => ai.chat(storyMessages({ text: source, lang: prefs().targetLang, style, panels: state.storyPanels, bookTitle: title() }), { json: true, maxTokens: 6000 }));
    const story = { ...parseJson(raw), from, to, style, lang: prefs().targetLang, createdAt: new Date().toISOString() };
    if (!Array.isArray(story.panels) || !story.panels.length) throw new Error(t("story.badJson"));
    state.book.stories.push(story);
    persistSoon();
    renderSavedStories();
    player.render(story);
    if (isConfigured("image")) illustrate(story);
  } catch (e) {
    $("#story-setup").hidden = false;
    $("#story-out").innerHTML = errorBox(e.message);
    $("#story-out [data-fix]")?.addEventListener("click", () => openSettings("providers"));
  }
}

async function illustrate(story) {
  for (const [i, p] of story.panels.entries()) {
    if (p.image) continue;
    player.setLoading(i, true);
    try {
      p.image = await ai.image(`${p.image_prompt}. Style: ${story.style}. No text in the image.`);
      if (player.story === story) player.setImage(i, p.image);
      persistSoon();
    } catch (e) {
      toast(e.message, "error");
      player.setLoading(i, false);
      break;
    }
  }
}

function renderSavedStories() {
  const stories = state.book?.stories || [];
  $("#story-saved").innerHTML = stories.length
    ? `<h4 class="section-title">${esc(t("story.saved"))}</h4><div class="story-cards">${stories
        .slice()
        .reverse()
        .map((s) => `<button class="story-card" data-c="${esc(s.createdAt)}">${s.panels[0]?.image ? `<img src="${esc(s.panels[0].image)}" alt="" />` : `<span class="emoji">${esc(s.panels[0]?.emoji || "✨")}</span>`}<span>${esc(s.title)}</span></button>`)
        .join("")}</div>`
    : "";
  $$("#story-saved [data-c]").forEach((b) =>
    b.addEventListener("click", () => {
      $("#story-setup").hidden = true;
      player.render(stories.find((s) => s.createdAt === b.dataset.c));
    }),
  );
}

$("#story-make").addEventListener("click", (e) => {
  const from = Number($("#story-from").value) || viewer.currentPage;
  const to = Math.max(from, Number($("#story-to").value) || from);
  runStory(null, from, Math.min(to, viewer.numPages), e.currentTarget);
});

// ================= storage, sync, backup =================
async function syncTo(target) {
  await persistNow();
  await library.load();
  const st = getSettings().storage;
  if (target === "github") {
    const files = await library.exportTree({ includePdfs: st.github.uploadPdfs });
    const res = await createGitHubStore(st.github).commitTree(files, `ReadCraft sync: ${files.length} files`);
    toast(res.changed ? t("sync.done", { target: "GitHub" }) : t("sync.noChanges"), "success");
  } else {
    const files = await library.exportTree({ includePdfs: st.gdrive.uploadPdfs });
    await createDriveStore(st.gdrive).syncTree(files);
    toast(t("sync.done", { target: "Google Drive" }), "success");
  }
}

async function exportBackup() {
  await persistNow();
  const data = await local.exportAll({ settings: settingsWithoutSecrets() });
  download(`readcraft-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), "application/json");
  toast(t("store.exported"), "success");
}

async function importBackup(file, { replace }) {
  const data = JSON.parse(await file.text());
  if (replace && state.book) closeBook();
  const res = await local.importAll(data, { replace });
  if (replace && data.settings) {
    const cur = getSettings();
    // Restore preferences, keep the secrets that are in this browser.
    saveSettings({ ...cur, appearance: data.settings.appearance ?? cur.appearance, reading: data.settings.reading ?? cur.reading });
  }
  await library.load();
  libView.render();
  toast(t("store.imported", { n: res.books }), "success");
}

async function clearAll() {
  closeBook();
  await local.clear();
  await library.load();
  showView("library");
  toast(t("store.cleared"), "success");
}

function renderStoragePill() {
  const st = getSettings().storage;
  const targets = [st.github.repo && st.github.token && "GitHub", st.gdrive.clientId && "Drive"].filter(Boolean);
  $("#storage-label").textContent = [isDesktop ? t("store.pillDevice") : t("store.pillLocal"), ...targets].join(" + ");
  const pill = $("#storage-pill");
  pill.classList.toggle("synced", targets.length > 0);
  pill.dataset.tip = targets.length ? t("store.pillSyncedTip") : t(storageKind === "indexeddb" ? "store.pillLocalTip" : "store.pillDeviceTip");
  pill.setAttribute("aria-label", pill.dataset.tip);
}
$("#storage-pill").addEventListener("click", () => openSettings("storage"));

// ================= theme & settings =================
$("#btn-theme").addEventListener("click", () => {
  const s = getSettings();
  saveSettings({ ...s, appearance: { ...s.appearance, mode: resolvedMode(s.appearance) === "dark" ? "light" : "dark" } });
});
$("#btn-settings").addEventListener("click", () => openSettings());

initSettings({
  onSync: syncTo,
  onExport: exportBackup,
  onImport: importBackup,
  onClear: clearAll,
  onLocale: (code) => setLocale(code),
  onGenerateLocale: (code, onProgress) => generateLocale(code, (m, o) => ai.chat(m, o), onProgress),
});

let lastLang = getSettings().appearance.uiLang;
onSettingsChange((s) => {
  applyTheme(s.appearance);
  renderPrefs();
  renderStoragePill();
  if (s.appearance.uiLang !== lastLang) {
    lastLang = s.appearance.uiLang;
    setLocale(lastLang);
  }
});
onLocaleChange(() => {
  libView?.render();
  renderPrefs();
  renderStorySetup();
  renderStoragePill();
  $("#panel-title").textContent = t(`tab.${state.tab}`);
  if (state.book) renderKnowledge(), renderSavedStories();
  else $("#nav-book").textContent = t("nav.reader");
  moveGlider();
});

// ================= boot =================
async function boot() {
  hydrateIcons();
  applyTheme(getSettings().appearance);
  await setLocale(getSettings().appearance.uiLang);
  await library.load();
  libView = createLibraryView({
    library,
    onOpen: (item) => busy(null, () => openItem(item)),
    onAdd: openAdd,
    onDelete: deleteItem,
    onConnect: () => openSettings("providers"),
  });
  libView.render();
  renderPrefs();
  renderStorySetup();
  renderStoragePill();
  showTab("explain");
  if (phone.matches) setPanel(false);
  resetPanels();
  applyI18n();
  requestAnimationFrame(moveGlider);
  document.body.classList.add("ready");
}
boot();
