// Tiny external store for app state, read in components with useStore(selector).
// Imperative services (pdf viewer, audio, AI) live in actions.js and write here.
import { useSyncExternalStore } from "react";
import { getSettings } from "../config.js";

export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === "function" ? patch(state) : patch;
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export const app = createStore({
  ready: false,
  view: "library", // library | reader
  book: null, // current book (mutated in place; bump `rev` after changes)
  rev: 0,
  libRev: 0, // bump to re-read the library tree
  page: 1,
  numPages: 0,
  zoom: 1.25,
  zoomFit: "width", // "width" | "page" while following a fit, false once the user zooms
  tab: "explain",
  panelOpen: true,
  panelFull: false,
  selection: null,
  toolbar: null, // { left, top } | null
  annot: null, // { id, at: DOMRect } the note card opened from an icon on the page
  annotsOn: localStorage.getItem("readcraft.annots") !== "off", // icons and overlays on the PDF
  pendingNotes: [], // rewrites being written: shown on the page, not saved yet
  draw: null, // { tool: "pen"|"marker"|"text"|"eraser", color, width, size } while drawing on pages
  canUndo: false,
  palette: false, // the search box (Ctrl/Cmd+K)
  find: null, // { q, hits: [{ page, k }], i, loading, n } the reader's find bar
  pickModel: null, // { capability, error?, retry? } the "Choose another model" dialog
  connectAi: null, // { capability, retry? } the "Connect AI" dialog
  scan: null,
  reading: {}, // bookId → { phase, done, total, dl, engine, stop }: pages being read in the background // { bookId, check, read: [pages], dismissed, busy } pages without text (Document AI)
  vault: null, // { mode: "setup"|"change"|"remove", reason? } the passphrase dialog
  explain: null, // { quote, loading, text, error, page, n }
  translation: null, // { quote, loading, text, error, page, lang, cached, n }
  chat: [], // [{ role, content, pending?, error? }]
  talk: [], // talk to the book: [{ role: "user"|"book", text, pending?, error?, page? }]
  talkOpen: false,
  libChats: [], // conversations with the whole library: [{ id, title, lang, level, at, messages: [{ role, content, sources?, pending?, error? }] }]
  libChatId: null, // the one shown; null: a new one
  libChatLevel: null, // the same for how simply to explain
  libChatLang: null, // language picked for a new conversation, before its first question
  indexing: null, // meaning search being built: { title, i, n, done, total, download?, stop }
  searchRev: 0,
  hubTab: null, // "search" | "ask": the library's knowledge hub
  hubQuery: "", // bump when a book's search index changes
  jobs: [], // work over many pages, see jobs.js
  jobsOpen: false,
  bookData: null, // export/import a book's data: { mode: "export" | "import", bookId } // the Jobs dialog: false | { view: "list" | "new" | "result", draft?, id? }
  listening: false,
  listenStatus: "",
  listenError: "",
  listenFix: null, // { capability, retry } when another model could fix it
  listenParts: [],
  listenIndex: -1,
  listenPage: null, // the page being read aloud; null for a selection
  listenAway: false, // the reader moved elsewhere while listening: the book stops following
  kbFilter: "all",
  storyPanels: 4,
  storyStyle: 0,
  storyProgress: null, // { done, total } panels while a story is written
  storyStatus: null, // null | "writing" | { error }
  story: null, // story shown in the player
  addOpen: false,
  addFolder: "library",
  settingsOpen: false,
  onboarding: !getSettings().onboarded,
  settingsSection: "appearance",
  libFolder: "library",
});

export function useStore(selector = (s) => s) {
  return useSyncExternalStore(app.subscribe, () => selector(app.get()));
}

// Store for transient UI: toasts, the ask dialog and the popover menu.
export const ui = createStore({ toasts: [], ask: null, menu: null });
export const useUi = (selector) => useSyncExternalStore(ui.subscribe, () => selector(ui.get()));

let toastId = 0;
// sticky: stays until dismissToast(id), for work in progress.
export function toast(message, kind = "info", { sticky = false, action } = {}) {
  // action: { label, run } shows a button in it
  const id = ++toastId;
  ui.set((s) => ({ toasts: [...s.toasts, { id, message, kind, action }] }));
  if (!sticky) setTimeout(() => dismissToast(id), action ? 12000 : kind === "error" ? 7000 : 3200);
  return id;
}
export function dismissToast(id) {
  ui.set((s) => ({ toasts: s.toasts.map((x) => (x.id === id ? { ...x, leaving: true } : x)) }));
  setTimeout(() => ui.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), 260);
}

// Promise-based replacement for prompt/confirm, rendered by <AskDialog/>.
export function ask(opts) {
  return new Promise((resolve) => ui.set({ ask: { ...opts, resolve } }));
}
export const confirmAsk = (opts) => ask(opts).then(Boolean);

// items: [{ icon, label, action, danger, disabled, hint, active } | { sep: true } | { header }]
export const openMenu = (anchor, items) => ui.set({ menu: { anchor, items, id: Date.now() } });
export const closeMenu = () => ui.set({ menu: null });

// Run an async action, showing errors as toasts. Returns the result or throws.
export async function busy(fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), "error");
    throw e;
  }
}
