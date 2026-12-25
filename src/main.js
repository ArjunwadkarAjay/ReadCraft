import "./style.css";
import { LANGUAGES, getSettings, langName, onSettingsChange, saveSettings } from "./config.js";
import { ai, isConfigured } from "./providers/index.js";
import { PdfViewer } from "./reader/pdfViewer.js";
import { local, newBook, hashBytes } from "./storage/local.js";
import { createGitHubStore } from "./storage/github.js";
import { createDriveStore } from "./storage/gdrive.js";
import { askMessages, explainMessages, parseJson, storyMessages, summaryMessages } from "./features/prompts.js";
import { download, knowledgeAsText, makeNote, slugify, toJson, toMarkdown } from "./features/knowledge.js";
import { openSettings } from "./ui/settings.js";
import { $, $$, busy, esc, langOptions, md, toast } from "./ui/dom.js";

// ---------- state ----------
const state = {
  book: null,
  selection: null, // last selection { text, page, rects }
  explain: null, // { text, page, quote }
  translation: null, // { text, page, quote, lang }
  story: null,
  chat: [],
  player: null,
};

const viewer = new PdfViewer($("#viewer"), {
  onPageChange(n, total) {
    $("#page-input").value = n;
    $("#page-count").textContent = `/ ${total}`;
    if (state.book) {
      state.book.lastPage = n;
      persistSoon();
    }
  },
});

const prefs = () => getSettings().reading;
function setPref(key, value) {
  const s = getSettings();
  saveSettings({ ...s, reading: { ...s.reading, [key]: value } });
}

let persistTimer;
function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => state.book && local.putBook(state.book), 400);
}
const persist = () => state.book && local.putBook(state.book);

// ---------- opening documents ----------
async function openBytes(bytes, { title, source, id }) {
  id ??= `${source.type}-${await hashBytes(bytes)}`;
  const book = (await local.getBook(id)) || newBook({ id, title, source });
  await local.putFile(id, bytes);
  await local.putBook(book);
  state.book = book;
  state.chat = [];
  $("#welcome").hidden = true;
  $("#panel").hidden = false;
  $(".pager").hidden = false;
  document.title = `${title} · ReadCraft`;
  await viewer.open(bytes);
  viewer.setHighlights(book.notes.filter((n) => n.rects?.length));
  if (book.lastPage > 1) setTimeout(() => viewer.goTo(book.lastPage), 50);
  $("#sum-to").max = $("#story-to").max = viewer.numPages;
  renderKnowledge();
  renderStories();
  renderLibrary();
  $("#chat-log").innerHTML = "";
}

$("#file-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await busy(null, () => openBytes(bytes, { title: file.name, source: { type: "local", ref: file.name } }));
  e.target.value = "";
});

$("#open-url").addEventListener("click", async () => {
  const url = prompt("PDF URL (the server must allow cross-origin downloads, e.g. arxiv.org/pdf/…, raw.githubusercontent.com)");
  if (!url) return;
  await busy(null, async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    await openBytes(bytes, { title: decodeURIComponent(url.split("/").pop() || "document.pdf"), source: { type: "url", ref: url } });
  });
});

function githubStore() {
  const g = getSettings().storage.github;
  if (!g.repo) {
    const repo = prompt("Public GitHub repo with your PDFs (owner/repo). You can save it in Settings → Storage.");
    if (!repo) return null;
    saveSettings({ ...getSettings(), storage: { ...getSettings().storage, github: { ...g, repo } } });
  }
  return createGitHubStore(getSettings().storage.github);
}

$("#open-github").addEventListener("click", async () => {
  const store = githubStore();
  if (!store) return;
  await busy(null, async () => {
    const docs = await store.listDocuments();
    showRemoteList(`GitHub · ${store.label}`, docs.map((d) => ({ label: d.path, open: async () => {
      const bytes = await store.readFile(d.path);
      await openBytes(bytes, { title: d.path.split("/").pop(), source: { type: "github", ref: `${store.label}:${d.path}` }, id: `github-${store.label}:${d.path}` });
    } })));
  });
});

$("#open-drive").addEventListener("click", async () => {
  const link = prompt("Google Drive link to a PDF or a folder (shared as “Anyone with the link”)", getSettings().storage.gdrive.folderId);
  if (!link) return;
  const store = createDriveStore(getSettings().storage.gdrive);
  await busy(null, async () => {
    if (/folders\//.test(link)) {
      const files = await store.listDocuments(link);
      showRemoteList("Google Drive", files.map((f) => ({ label: f.name, open: async () => {
        const { bytes } = await store.readFile(f.id);
        await openBytes(bytes, { title: f.name, source: { type: "gdrive", ref: f.id }, id: `gdrive-${f.id}` });
      } })));
    } else {
      const { name, bytes } = await store.readFile(link);
      await openBytes(bytes, { title: name, source: { type: "gdrive", ref: link }, id: `gdrive-${link}` });
    }
  });
});

function showRemoteList(title, items) {
  $("#library").hidden = false;
  const box = $("#remote-list");
  box.innerHTML = `<h3>${esc(title)}</h3>${items.length ? "" : `<p class="muted">No PDFs found.</p>`}<ul>${items.map((it, i) => `<li><button class="link" data-i="${i}">${esc(it.label)}</button></li>`).join("")}</ul>`;
  $$("button[data-i]", box).forEach((b) => b.addEventListener("click", () => busy(null, items[b.dataset.i].open)));
}

async function renderLibrary() {
  const books = (await local.listBooks()).sort((a, b) => b.addedAt - a.addedAt);
  $("#book-list").innerHTML = books.length
    ? books.map((b) => `<li class="${state.book?.id === b.id ? "current" : ""}"><button class="link" data-id="${esc(b.id)}">${esc(b.title)}</button><small>${b.notes.length} notes · p.${b.lastPage}</small><button class="icon danger" data-del="${esc(b.id)}" title="Remove from this browser">✕</button></li>`).join("")
    : `<li class="muted">Books you open appear here.</li>`;
  $$("#book-list [data-id]").forEach((b) => b.addEventListener("click", async () => {
    const book = await local.getBook(b.dataset.id);
    const bytes = await local.getFile(b.dataset.id);
    if (bytes) openBytes(bytes, { title: book.title, source: book.source, id: book.id });
  }));
  $$("#book-list [data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Remove this book and its notes from this browser?")) return;
    await local.deleteBook(b.dataset.del);
    renderLibrary();
  }));
}

// ---------- navigation ----------
$("#prev").addEventListener("click", () => viewer.goTo(viewer.currentPage - 1));
$("#next").addEventListener("click", () => viewer.goTo(viewer.currentPage + 1));
$("#page-input").addEventListener("change", (e) => viewer.goTo(Number(e.target.value)));
$("#zoom-in").addEventListener("click", () => viewer.setScale(viewer.scale + 0.25));
$("#zoom-out").addEventListener("click", () => viewer.setScale(viewer.scale - 0.25));
$("#toggle-library").addEventListener("click", () => {
  $("#library").hidden = !$("#library").hidden;
  renderLibrary();
});
$("#open-settings").addEventListener("click", openSettings);

// ---------- panel ----------
function showTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab").forEach((t) => (t.hidden = t.dataset.tab !== name));
}
$$(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

function renderPrefs() {
  const p = prefs();
  $("#pref-lang").innerHTML = langOptions(LANGUAGES, p.targetLang);
  $("#source-lang").innerHTML = langOptions([["auto", "Auto-detect"], ...LANGUAGES], p.sourceLang);
  $("#pref-level").value = p.level;
  const imageReady = isConfigured("image");
  $("#story-hint").textContent = imageReady ? "" : "Tip: route “Story images” to an image provider in Settings to get illustrations. Without it, panels are drawn as cards.";
}
$("#pref-lang").addEventListener("change", (e) => setPref("targetLang", e.target.value));
$("#source-lang").addEventListener("change", (e) => setPref("sourceLang", e.target.value));
$("#pref-level").addEventListener("change", (e) => setPref("level", e.target.value));
onSettingsChange(renderPrefs);

const currentPageText = () => viewer.getPageText(viewer.currentPage);
const title = () => state.book?.title || "this document";

function showQuote(el, text) {
  el.hidden = !text;
  el.textContent = text ? (text.length > 400 ? `${text.slice(0, 400)}…` : text) : "";
}

// ---------- selection toolbar ----------
const toolbar = $("#sel-toolbar");
document.addEventListener("selectionchange", () => {
  if (!window.getSelection()?.toString().trim()) toolbar.hidden = true;
});
$("#viewer").addEventListener("mouseup", () => {
  setTimeout(() => {
    const sel = viewer.getSelection();
    if (!sel?.text) return (toolbar.hidden = true);
    state.selection = sel;
    const wrap = $(".viewer-wrap").getBoundingClientRect();
    toolbar.style.left = `${Math.max(8, sel.bounds.left - wrap.left)}px`;
    toolbar.style.top = `${Math.max(8, sel.bounds.top - wrap.top - 48)}px`;
    toolbar.hidden = false;
  });
});
toolbar.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
toolbar.addEventListener("click", async (e) => {
  const act = e.target.closest("button")?.dataset.act;
  const sel = state.selection;
  if (!act || !sel) return;
  toolbar.hidden = true;
  if (act === "explain") showTab("explain"), runExplain(sel.text, sel.page);
  if (act === "translate") showTab("translate"), runTranslate(sel.text, sel.page);
  if (act === "listen") showTab("listen"), runListen(sel.text, { continuePages: false });
  if (act === "highlight") addNote({ page: sel.page, quote: sel.text, kind: "highlight", rects: sel.rects });
  if (act === "note") {
    const note = prompt("Your note on this passage:");
    if (note !== null) addNote({ page: sel.page, quote: sel.text, note, kind: "note", rects: sel.rects });
  }
  if (act === "story") {
    showTab("story");
    runStory(sel.text, sel.page, sel.page);
  }
  window.getSelection().removeAllRanges();
});

// ---------- Explain ----------
async function runExplain(text, page, button) {
  const quote = text === null ? "" : text;
  showQuote($("#explain-source"), quote);
  $("#explain-out").innerHTML = `<p class="muted"><span class="spin"></span> Thinking…</p>`;
  $("#explain-save").hidden = $("#explain-listen").hidden = true;
  try {
    const pageText = await viewer.getPageText(page);
    const out = await busy(button, () =>
      ai.chat(explainMessages({ text: quote || pageText, context: quote ? pageText : "", level: prefs().level, lang: prefs().targetLang, bookTitle: title() })),
    );
    state.explain = { text: out, page, quote };
    $("#explain-out").innerHTML = md(out);
    $("#explain-save").hidden = $("#explain-listen").hidden = false;
  } catch (e) {
    $("#explain-out").innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}
$("#explain-page").addEventListener("click", (e) => runExplain(null, viewer.currentPage, e.currentTarget));
$("#explain-save").addEventListener("click", () => {
  const x = state.explain;
  addNote({ page: x.page, quote: x.quote, note: x.text, kind: "explanation", lang: prefs().targetLang });
});
$("#explain-listen").addEventListener("click", () => runListen(stripMd(state.explain.text), { continuePages: false, lang: prefs().targetLang }));
$("#summarize-page").addEventListener("click", (e) => summarize(viewer.currentPage, viewer.currentPage, e.currentTarget));

const stripMd = (s) => s.replace(/[#*>`_]/g, "").replace(/\n+/g, ". ");

// ---------- Translate ----------
async function runTranslate(text, page, button) {
  const source = prefs().sourceLang;
  const target = prefs().targetLang;
  showQuote($("#translate-source"), text || "");
  $("#translate-out").innerHTML = `<p class="muted"><span class="spin"></span> Translating to ${esc(langName(target))}…</p>`;
  $("#translate-save").hidden = $("#translate-listen").hidden = true;
  try {
    const input = text || (await viewer.getPageText(page));
    const out = await busy(button, () => ai.translate(input, { source, target }));
    state.translation = { text: out, page, quote: text || "", lang: target };
    $("#translate-out").innerHTML = out.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("");
    $("#translate-save").hidden = $("#translate-listen").hidden = false;
    if (!text) {
      state.book.translations = state.book.translations.filter((t) => !(t.page === page && t.lang === target));
      state.book.translations.push({ page, lang: target, text: out, createdAt: new Date().toISOString() });
      persist();
    }
  } catch (e) {
    $("#translate-out").innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}
$("#translate-page").addEventListener("click", async (e) => {
  const page = viewer.currentPage;
  const cached = state.book.translations.find((t) => t.page === page && t.lang === prefs().targetLang);
  if (cached) {
    state.translation = { ...cached, quote: "" };
    showQuote($("#translate-source"), "");
    $("#translate-out").innerHTML = `<p class="muted">Saved translation · <button class="link" id="retranslate">translate again</button></p>` + cached.text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("");
    $("#translate-save").hidden = $("#translate-listen").hidden = false;
    $("#retranslate").addEventListener("click", () => runTranslate(null, page));
    return;
  }
  runTranslate(null, page, e.currentTarget);
});
$("#translate-save").addEventListener("click", () => {
  const t = state.translation;
  addNote({ page: t.page, quote: t.quote, note: t.text, kind: "translation", lang: t.lang });
});
$("#translate-listen").addEventListener("click", () => runListen(state.translation.text, { continuePages: false, lang: state.translation.lang }));

// ---------- Listen ----------
function stopListening() {
  state.player?.stop();
  state.player = null;
  $("#listen-status").textContent = "Stopped.";
}

async function runListen(text, { continuePages = $("#listen-continue").checked, lang = prefs().targetLang, page = viewer.currentPage } = {}) {
  stopListening();
  showTab("listen");
  const status = $("#listen-status");
  try {
    let speakText = text ?? (await viewer.getPageText(page));
    const source = prefs().sourceLang === "auto" ? "en-IN" : prefs().sourceLang;
    if (text == null && lang !== source) {
      const cached = state.book.translations.find((t) => t.page === page && t.lang === lang);
      status.textContent = `Translating page ${page} to ${langName(lang)}…`;
      speakText = cached?.text || (await ai.translate(speakText, { source: prefs().sourceLang, target: lang }));
    }
    if (!speakText.trim()) throw new Error("No readable text on this page (it may be a scanned image).");
    $("#listen-text").textContent = speakText;
    status.textContent = `Preparing voice (${langName(lang)})…`;
    const player = ai.speak(speakText, { lang, onProgress: (i, n) => (status.textContent = `Reading ${text == null ? `page ${page}` : "selection"} · part ${i}/${n}`) });
    state.player = player;
    await player.done;
    if (state.player !== player) return;
    status.textContent = "Done.";
    if (continuePages && text == null && page < viewer.numPages) {
      viewer.goTo(page + 1);
      runListen(null, { continuePages, lang, page: page + 1 });
    }
  } catch (e) {
    status.innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
}
$("#listen-page").addEventListener("click", () => runListen(null));
$("#listen-stop").addEventListener("click", stopListening);

// ---------- Ask ----------
$("#chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#chat-input").value.trim();
  if (!q || !state.book) return;
  $("#chat-input").value = "";
  const log = $("#chat-log");
  log.insertAdjacentHTML("beforeend", `<div class="msg user">${esc(q)}</div><div class="msg bot pending"><span class="spin"></span></div>`);
  log.scrollTop = log.scrollHeight;
  const pending = log.lastElementChild;
  try {
    const answer = await ai.chat(
      askMessages({ question: q, pageText: await currentPageText(), knowledge: knowledgeAsText(state.book, { max: 3000 }), history: state.chat.slice(-6), lang: prefs().targetLang, bookTitle: title(), page: viewer.currentPage }),
    );
    state.chat.push({ role: "user", content: q }, { role: "assistant", content: answer });
    pending.classList.remove("pending");
    pending.innerHTML = md(answer) + `<button class="link save-answer">Save to knowledge</button>`;
    pending.querySelector(".save-answer").addEventListener("click", () => addNote({ page: viewer.currentPage, quote: q, note: answer, kind: "qa", lang: prefs().targetLang }));
  } catch (err) {
    pending.classList.remove("pending");
    pending.innerHTML = `<span class="error">${esc(err.message)}</span>`;
  }
  log.scrollTop = log.scrollHeight;
});

// ---------- Knowledge ----------
function addNote(fields) {
  const note = makeNote(fields);
  state.book.notes.push(note);
  persist();
  viewer.setHighlights(state.book.notes.filter((n) => n.rects?.length));
  renderKnowledge();
  toast(`Saved to knowledge (p.${note.page})`);
}

function renderKnowledge() {
  const notes = state.book?.notes.slice().sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt)) || [];
  $("#kb-list").innerHTML = notes.length
    ? notes.map((n) => `<li data-id="${n.id}">
        <div class="kb-head"><button class="link" data-goto="${n.page}">p.${n.page}</button><span class="tag tag-${n.kind}">${n.kind}</span>${n.lang ? `<span class="muted">${esc(langName(n.lang))}</span>` : ""}<button class="icon danger" data-del="${n.id}">✕</button></div>
        ${n.quote ? `<blockquote>${esc(n.quote.slice(0, 300))}</blockquote>` : ""}
        ${n.note ? `<div class="kb-note">${md(n.note)}</div>` : ""}
      </li>`).join("")
    : `<li class="muted">Highlights, notes, explanations, translations and summaries you save appear here.</li>`;
  $$("#kb-list [data-goto]").forEach((b) => b.addEventListener("click", () => viewer.goTo(Number(b.dataset.goto))));
  $$("#kb-list [data-del]").forEach((b) => b.addEventListener("click", () => {
    state.book.notes = state.book.notes.filter((n) => n.id !== b.dataset.del);
    persist();
    viewer.setHighlights(state.book.notes.filter((n) => n.rects?.length));
    renderKnowledge();
  }));
}

async function summarize(from, to, button) {
  from = Math.max(1, from);
  to = Math.min(viewer.numPages, Math.max(from, to));
  await busy(button, async () => {
    const text = await viewer.getRangeText(from, to);
    const out = await ai.chat(summaryMessages({ text, lang: prefs().targetLang, bookTitle: title(), from, to }));
    addNote({ page: from, note: out, kind: "summary", lang: prefs().targetLang, quote: from === to ? "" : `Pages ${from}–${to}` });
    showTab("knowledge");
  });
}
$("#kb-summarize").addEventListener("click", (e) => summarize(Number($("#sum-from").value), Number($("#sum-to").value), e.currentTarget));
$("#kb-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(toMarkdown(state.book));
  toast("Knowledge copied — paste it into any AI chat as context");
});
$("#kb-md").addEventListener("click", () => download(`${slugify(state.book.title)}.knowledge.md`, toMarkdown(state.book), "text/markdown"));
$("#kb-json").addEventListener("click", () => download(`${slugify(state.book.title)}.knowledge.json`, toJson(state.book), "application/json"));

$("#kb-github").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    const store = githubStore();
    if (!store) return;
    const dir = store.bookFolder(slugify(state.book.title));
    await store.writeFile(`${dir}/knowledge.md`, toMarkdown(state.book), `ReadCraft: knowledge for ${state.book.title}`);
    await store.writeFile(`${dir}/knowledge.json`, toJson(state.book), `ReadCraft: knowledge data for ${state.book.title}`);
    if (state.book.source.type !== "github" && confirm("Also upload the PDF itself to the repo?")) {
      await store.writeFile(`${dir}/${slugify(state.book.title)}.pdf`, await local.getFile(state.book.id), `ReadCraft: add ${state.book.title}`);
    }
    toast(`Synced to ${store.label}/${dir}`);
  }),
);
$("#kb-drive").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    const store = createDriveStore(getSettings().storage.gdrive);
    const base = slugify(state.book.title);
    await store.writeFile(`${base}.knowledge.md`, toMarkdown(state.book), "text/markdown");
    const res = await store.writeFile(`${base}.knowledge.json`, toJson(state.book), "application/json");
    toast(res.webViewLink ? `Saved to Google Drive: ${res.webViewLink}` : "Saved to Google Drive");
  }),
);

// ---------- Story ----------
async function runStory(text, from, to, button) {
  const out = $("#story-out");
  out.innerHTML = `<p class="muted"><span class="spin"></span> Writing your story…</p>`;
  $("#story-listen").hidden = true;
  try {
    const source = text || (await viewer.getRangeText(from, to));
    const raw = await busy(button, () =>
      ai.chat(storyMessages({ text: source, lang: prefs().targetLang, style: $("#story-style").value, panels: Number($("#story-panels").value) || 4, bookTitle: title() }), { json: true, maxTokens: 6000 }),
    );
    const story = parseJson(raw);
    story.from = from;
    story.to = to;
    story.style = $("#story-style").value;
    story.lang = prefs().targetLang;
    story.createdAt = new Date().toISOString();
    state.story = story;
    renderStory(story);
    state.book.stories.push(story);
    persist();
    renderStories();
    if (isConfigured("image")) illustrate(story);
  } catch (e) {
    out.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

function renderStory(story) {
  $("#story-out").innerHTML = `<h3>${esc(story.title)}</h3><div class="panels">${story.panels
    .map((p, i) => `<figure class="story-panel" data-i="${i}">
      <div class="art">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.image_prompt)}" />` : `<span class="emoji">${esc(p.emoji || "✨")}</span>`}</div>
      <figcaption><strong>${i + 1}. ${esc(p.caption)}</strong><p>${esc(p.narration)}</p></figcaption>
    </figure>`)
    .join("")}</div>`;
  $("#story-listen").hidden = false;
}

async function illustrate(story) {
  for (const [i, p] of story.panels.entries()) {
    if (p.image) continue;
    const art = $(`.story-panel[data-i="${i}"] .art`);
    art?.classList.add("loading");
    try {
      p.image = await ai.image(`${p.image_prompt}. Style: ${story.style}. No text in the image.`);
      if (state.story === story) renderStory(story);
    } catch (e) {
      toast(e.message, "error");
      art?.classList.remove("loading");
      break;
    }
  }
}

function renderStories() {
  const stories = state.book?.stories || [];
  $("#story-list").innerHTML = stories.length
    ? stories.map((s, i) => `<li><button class="link" data-i="${i}">${esc(s.title)}</button> <small class="muted">p.${s.from}–${s.to}</small></li>`).join("")
    : `<li class="muted">No stories yet.</li>`;
  $$("#story-list [data-i]").forEach((b) => b.addEventListener("click", () => {
    state.story = stories[b.dataset.i];
    renderStory(state.story);
  }));
}

$("#story-make").addEventListener("click", (e) => {
  const from = Number($("#story-from").value) || viewer.currentPage;
  const to = Math.max(from, Number($("#story-to").value) || from);
  runStory(null, from, Math.min(to, viewer.numPages), e.currentTarget);
});
$("#story-listen").addEventListener("click", () => {
  const s = state.story;
  runListen(`${s.title}. ${s.panels.map((p) => `${p.caption}. ${p.narration}`).join(" ")}`, { continuePages: false, lang: s.lang });
});

// Keep page-range inputs pointing at the current page.
const syncRanges = () => {
  for (const id of ["sum-from", "sum-to", "story-from", "story-to"]) $(`#${id}`).value = viewer.currentPage;
};
$$(".tabs button").forEach((b) => b.addEventListener("click", syncRanges));

// ---------- boot ----------
renderPrefs();
renderLibrary();
if (!getSettings().connections.some((c) => c.apiKey)) {
  toast("Welcome! Add your Sarvam API key in ⚙ Settings to start.");
}
