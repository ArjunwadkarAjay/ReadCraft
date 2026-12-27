// WebMCP: exposes ReadCraft's actions as tools for browser agents (Chrome's
// built-in agent, extensions, DevTools). Registered with use-webmcp-tool, which
// feature-detects document.modelContext and is a no-op everywhere else.
// Tools follow Chrome's guidance: specific verbs, schema-only parameter details,
// validation in execute, readOnlyHint for reads, and tools that only exist while
// they make sense (book tools only while a book is open).
import { useWebMCP } from "use-webmcp-tool";
import { LANGUAGES, getSettings } from "../config.js";
import { LEVELS } from "../features/prompts.js";
import { MAX_PANELS, panelCount } from "../features/story.js";
import { local } from "../storage/local.js";
import { app, useStore } from "./store.js";
import * as A from "./actions.js";
import { TABS } from "./Reader.jsx";

const LANG_CODES = LANGUAGES.map(([c]) => c);
const NOTE_KINDS = ["highlight", "note", "explanation", "translation", "qa", "summary"];
const obj = (properties = {}, required = []) => ({ type: "object", properties, required });
const err = (error, extra = {}) => ({ error, ...extra });
const needBook = () => (app.get().book ? null : err("No book is open. Call open_book first."));
const pageOk = (p) => Number.isInteger(p) && p >= 1 && p <= A.viewer.numPages;

function LibraryTools() {
  useWebMCP({
    name: "list_books",
    description: "Lists the books and papers in the user's ReadCraft library. Use to find a book before opening it.",
    inputSchema: obj({ query: { type: "string", description: "Words that must appear in the title." } }),
    async execute({ query = "" } = {}) {
      const q = String(query).toLowerCase();
      const books = (await local.listBooks()).filter((b) => b.title.toLowerCase().includes(q));
      return {
        books: books.map((b) => ({ bookId: b.id, title: b.title, pages: b.pages, lastPage: b.lastPage, notes: b.notes.length, translations: b.translations.length, stories: b.stories.length })),
      };
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
  });

  useWebMCP({
    name: "open_book",
    description: "Opens a book from the library in the reader.",
    inputSchema: obj({ bookId: { type: "string", description: "The bookId returned by list_books." }, page: { type: "integer", minimum: 1, description: "Page to show after opening." } }, ["bookId"]),
    async execute({ bookId, page }) {
      if (typeof bookId !== "string") return err("Pass a bookId from list_books.");
      const known = await local.getBook(bookId);
      if (!known) return err(`No book with id "${bookId}".`, { hint: "Call list_books to get valid ids." });
      await A.openBookById(bookId);
      if (page) A.goTo(Number(page));
      return { opened: known.title, pages: A.viewer.numPages, page: A.viewer.currentPage };
    },
  });

  useWebMCP({
    name: "add_pdf_from_url",
    description: "Downloads a PDF from a public link, adds it to the library and opens it.",
    inputSchema: obj({ url: { type: "string", format: "uri", description: "Direct link to a PDF file." } }, ["url"]),
    async execute({ url }) {
      if (!/^https?:\/\//.test(url || "")) return err("Pass an http(s) link to a PDF.");
      const book = await A.addFromUrl(url, "library");
      return { bookId: book.id, title: book.title, pages: A.viewer.numPages };
    },
  });

  useWebMCP({
    name: "show_view",
    description: "Switches the app between the library and the reader, or opens a settings section.",
    inputSchema: obj({
      view: { type: "string", enum: ["library", "reader", "settings"], description: "Where to go." },
      settingsSection: { type: "string", enum: ["appearance", "providers", "features", "reading", "storage", "desktop", "about"], description: "Settings section, when view is settings." },
    }, ["view"]),
    execute({ view, settingsSection }) {
      if (view === "settings") return A.openSettings(settingsSection || "appearance"), "Settings opened.";
      if (view === "reader" && !app.get().book) return needBook();
      if (!["library", "reader"].includes(view)) return err("Unknown view.");
      A.showView(view);
      return `Showing the ${view}.`;
    },
  });

  useWebMCP({
    name: "set_reading_preferences",
    description: "Changes the language and reading level used for explanations, translations and read-aloud.",
    inputSchema: obj({
      targetLang: { type: "string", enum: LANG_CODES, description: "Language to explain, translate and read aloud in. Until it is set, answers are in the language of the text." },
      level: { type: "string", enum: Object.keys(LEVELS), description: "How simply to explain." },
    }),
    execute({ targetLang, level } = {}) {
      if (targetLang && !LANG_CODES.includes(targetLang)) return err("Unsupported language.", { languages: LANG_CODES });
      if (level && !(level in LEVELS)) return err("Unsupported level.", { levels: Object.keys(LEVELS) });
      if (targetLang) A.setPref("targetLang", targetLang);
      if (level) A.setPref("level", level);
      const r = getSettings().reading;
      return { targetLang: r.targetLang, level: r.level };
    },
  });
  return null;
}

function BookTools({ open }) {
  useWebMCP({
    name: "get_reader_state",
    description: "Describes the open book: title, current page, page count, notes and saved translations.",
    enabled: open,
    execute() {
      const b = app.get().book;
      return { bookId: b.id, title: b.title, page: A.viewer.currentPage, pages: A.viewer.numPages, notes: b.notes.length, translatedPages: [...new Set(b.translations.map((x) => `${x.page}:${x.lang}`))], tab: app.get().tab };
    },
    annotations: { readOnlyHint: true },
  });

  useWebMCP({
    name: "go_to_page",
    description: "Shows a page of the open book.",
    enabled: open,
    inputSchema: obj({ page: { type: "integer", minimum: 1, description: "Page number." } }, ["page"]),
    execute({ page }) {
      if (!pageOk(Number(page))) return err(`Page must be between 1 and ${A.viewer.numPages}.`);
      A.goTo(Number(page));
      return `Showing page ${page} of ${A.viewer.numPages}.`;
    },
  });

  useWebMCP({
    name: "get_page_text",
    description: "Returns the text of pages of the open book, to read or quote from.",
    enabled: open,
    inputSchema: obj({ from: { type: "integer", minimum: 1, description: "First page; the current page if left out." }, to: { type: "integer", minimum: 1, description: "Last page, at most 10 pages after from." } }),
    async execute({ from, to } = {}, { signal }) {
      const a = Number(from) || A.viewer.currentPage;
      const b = Math.min(Number(to) || a, a + 9);
      if (!pageOk(a) || !pageOk(b) || b < a) return err(`Pages must be between 1 and ${A.viewer.numPages}.`);
      const text = await A.viewer.getRangeText(a, b);
      signal?.throwIfAborted();
      return { from: a, to: b, text };
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
  });

  useWebMCP({
    name: "explain_text",
    description: "Explains a passage, or the whole current page, simply, in the user's language, and shows it in the Explain panel.",
    enabled: open,
    inputSchema: obj({ text: { type: "string", description: "Passage to explain; the current page if left out." }, page: { type: "integer", minimum: 1, description: "Page the passage is from." } }),
    async execute({ text, page } = {}) {
      A.showTab("explain");
      return { explanation: await A.runExplain(text || null, pageOk(Number(page)) ? Number(page) : A.viewer.currentPage) };
    },
  });

  useWebMCP({
    name: "translate_text",
    description: "Translates a passage, or the whole current page, into the user's reading language and shows it in the Translate panel. Page translations are saved.",
    enabled: open,
    inputSchema: obj({ text: { type: "string", description: "Passage to translate; the current page if left out." }, targetLang: { type: "string", enum: LANG_CODES, description: "Language to translate into; the reading language if left out (the user is asked if none is set)." } }),
    async execute({ text, targetLang } = {}) {
      if (targetLang) {
        if (!LANG_CODES.includes(targetLang)) return err("Unsupported language.", { languages: LANG_CODES });
        A.setPref("targetLang", targetLang);
      }
      A.showTab("translate");
      return { translation: await A.runTranslate(text || null), lang: getSettings().reading.targetLang };
    },
  });

  useWebMCP({
    name: "read_aloud",
    description: "Reads the current page, or a passage, aloud in the user's reading language. Starts playback and returns once it has started.",
    enabled: open,
    inputSchema: obj({ text: { type: "string", description: "Passage to read; the current page if left out." } }),
    execute({ text } = {}) {
      A.runListen(text || null, { continuePages: false });
      return "Reading aloud. Call stop_reading_aloud to stop.";
    },
  });
  useWebMCP({
    name: "stop_reading_aloud",
    description: "Stops read-aloud playback.",
    enabled: open,
    execute() {
      A.stopListening();
      return "Stopped.";
    },
  });

  useWebMCP({
    name: "ask_about_book",
    description: "Answers a question about the open book from passages found anywhere in it and the user's notes, citing pages, and shows the answer in the Ask panel.",
    enabled: open,
    inputSchema: obj({ question: { type: "string", description: "The question to answer." } }, ["question"]),
    async execute({ question }) {
      if (!question?.trim()) return err("Pass a question.");
      A.showTab("ask");
      return { answer: await A.askQuestion(question) };
    },
  });

  useWebMCP({
    name: "search_library",
    description: "Finds passages in the user's books and their notes that match a query, by words and (for books indexed for it) by meaning. Use it to locate where something is discussed before opening a book or answering.",
    inputSchema: obj({
      query: { type: "string", description: "What to look for." },
      bookId: { type: "string", description: "Only this book (from list_books); all books if left out." },
      types: { type: "array", items: { type: "string", enum: ["page", "note"] }, default: ["page", "note"], description: "Book text, notes, or both." },
      limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
    }, ["query"]),
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    async execute({ query, bookId, types = ["page", "note"], limit = 10 }) {
      if (!query?.trim()) return err("Pass a query.");
      const { hits, info } = await A.searchLibrary(query, { books: bookId ? [bookId] : null, types, limit: Math.min(30, Math.max(1, Number(limit) || 10)) });
      return { results: hits.map(({ bookId, title, page, type, kind, snippet, by }) => ({ bookId, title, page, type, kind, snippet, matchedBy: by })), booksSearched: info.books, booksNotOnDevice: info.unread };
    },
  });

  useWebMCP({
    name: "ask_library",
    description: "Answers a question from all the user's books and notes, citing book and page, and shows it in the library's Ask panel.",
    inputSchema: obj({ question: { type: "string", description: "The question to answer." } }, ["question"]),
    async execute({ question }) {
      if (!question?.trim()) return err("Pass a question.");
      return { answer: await A.askLibrary(question) };
    },
  });

  useWebMCP({
    name: "add_note",
    description: "Saves a note to the open book's knowledge base.",
    enabled: open,
    inputSchema: obj({
      note: { type: "string", description: "The note text." },
      page: { type: "integer", minimum: 1, description: "Page the note is about; the current page if left out." },
      quote: { type: "string", description: "Passage from the book the note refers to." },
      kind: { type: "string", enum: NOTE_KINDS, default: "note", description: "What sort of note it is." },
    }, ["note"]),
    execute({ note, page, quote = "", kind = "note" }) {
      if (!note?.trim()) return err("Pass the note text.");
      if (!NOTE_KINDS.includes(kind)) return err("Unsupported kind.", { kinds: NOTE_KINDS });
      const p = pageOk(Number(page)) ? Number(page) : A.viewer.currentPage;
      const n = A.addNote({ page: p, quote, note, kind });
      return { noteId: n.id, page: p };
    },
  });

  useWebMCP({
    name: "list_notes",
    description: "Lists the notes, highlights, explanations and summaries saved for the open book.",
    enabled: open,
    inputSchema: obj({ kind: { type: "string", enum: NOTE_KINDS, description: "Only notes of this sort." }, page: { type: "integer", minimum: 1, description: "Only notes on this page." } }),
    execute({ kind, page } = {}) {
      const notes = app.get().book.notes.filter((n) => (!kind || n.kind === kind) && (!page || n.page === Number(page)));
      return { notes: notes.map((n) => ({ noteId: n.id, page: n.page, kind: n.kind, quote: n.quote, note: n.note, lang: n.lang })) };
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
  });

  useWebMCP({
    name: "summarize_pages",
    description: "Summarises a range of pages and saves the summary as a note.",
    enabled: open,
    inputSchema: obj({ from: { type: "integer", minimum: 1, description: "First page." }, to: { type: "integer", minimum: 1, description: "Last page." } }, ["from"]),
    async execute({ from, to }) {
      const a = Number(from);
      const b = Number(to) || a;
      if (!pageOk(a) || !pageOk(b) || b < a) return err(`Pages must be between 1 and ${A.viewer.numPages}.`);
      return { summary: await A.summarize(a, b), from: a, to: b };
    },
  });

  useWebMCP({
    name: "create_story",
    description: "Turns a range of pages into a short illustrated story and plays it in the Story panel.",
    enabled: open,
    inputSchema: obj({
      from: { type: "integer", minimum: 1, description: "First page." },
      to: { type: "integer", minimum: 1, description: "Last page." },
      panels: { type: "integer", minimum: 1, maximum: MAX_PANELS, default: 4, description: "Number of story panels." },
      style: { type: "string", enum: A.STORY_STYLES.map((s) => s[1].split(".").pop()), default: "comic", description: "Visual style." },
    }, ["from"]),
    async execute({ from, to, panels = 4, style = "comic" }) {
      const a = Number(from);
      const b = Number(to) || a;
      if (!pageOk(a) || !pageOk(b) || b < a) return err(`Pages must be between 1 and ${A.viewer.numPages}.`);
      const i = A.STORY_STYLES.findIndex((s) => s[1].endsWith(`.${style}`));
      app.set({ storyPanels: panelCount(panels), storyStyle: Math.max(0, i) });
      A.showTab("story");
      const s = await A.runStory(null, a, b);
      if (!s) return err("No story was made.");
      return { title: s.title, panels: s.panels.map((p) => ({ caption: p.caption, narration: p.narration })) };
    },
  });

  useWebMCP({
    name: "show_tool_panel",
    description: "Opens one of the reader's tool panels.",
    enabled: open,
    inputSchema: obj({ panel: { type: "string", enum: TABS.map(([id]) => id), description: "Panel to open." } }, ["panel"]),
    execute({ panel }) {
      if (!TABS.some(([id]) => id === panel)) return err("Unknown panel.");
      A.showTab(panel);
      return `Opened ${panel}.`;
    },
  });
  return null;
}

export function AgentTools() {
  const open = useStore((s) => Boolean(s.book) && s.numPages > 0);
  return (
    <>
      <LibraryTools />
      <BookTools open={open} />
    </>
  );
}
