// A book's own data, apart from the PDF: export it (all of it or chosen parts)
// to a file, and import such a file into a book, adding to or replacing what's
// there. Plain functions on the book record; no UI.
import { langName } from "../config.js";

export const FORMAT = "readcraft.bookdata.v1";

// The parts a reader can pick. Notes are split by kind.
export const PARTS = [
  ["annotations", "highlighter"], // highlights and your own notes (with their place on the page)
  ["explanations", "sparkles"], // explanations, summaries, saved answers
  ["rewrites", "wand"],
  ["translations", "languages"], // page translations and translated passages
  ["stories", "film"],
  ["chats", "chat"], // Ask and Talk to the book
  ["drawings", "scribble"], // drawings and text boxes on pages
];
const NOTE_PART = { highlight: "annotations", note: "annotations", explanation: "explanations", summary: "explanations", qa: "explanations", rewrite: "rewrites", translation: "translations" };
export const partOfNote = (n) => NOTE_PART[n.kind] || "annotations";

function pick(book, part) {
  const notes = (book.notes || []).filter((n) => partOfNote(n) === part);
  if (part === "translations") return { notes, pages: book.translations || [] };
  if (part === "stories") return book.stories || [];
  if (part === "chats") return { ask: book.chat || [], talk: book.talk || [] };
  if (part === "drawings") return book.marks || [];
  return notes;
}

export function countPart(value) {
  if (!value) return 0;
  if (Array.isArray(value)) return value.length;
  return Object.values(value).reduce((s, v) => s + (v?.length || 0), 0);
}
export const counts = (book) => Object.fromEntries(PARTS.map(([p]) => [p, countPart(pick(book, p))]));

export function exportData(book, parts, { pictures = true } = {}) {
  const out = {};
  for (const p of parts) {
    let v = structuredClone(pick(book, p));
    if (p === "stories" && !pictures) v = v.map((s) => ({ ...s, panels: s.panels.map(({ image, loading, ...x }) => x) }));
    out[p] = v;
  }
  return {
    format: FORMAT,
    exportedAt: new Date().toISOString(),
    book: { id: book.id, title: book.title, pages: book.pages || 0 },
    parts: out,
  };
}

// Readable export of the chosen parts, for people or to hand to any AI.
export function exportMarkdown(book, parts) {
  const L = [`# ${book.title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")}`, "", `> Exported from ReadCraft on ${new Date().toISOString().slice(0, 10)}. Quotes are verbatim from the book.`, ""];
  const notes = (book.notes || []).filter((n) => parts.includes(partOfNote(n))).sort((a, b) => a.page - b.page);
  const titles = { annotations: "Highlights and notes", explanations: "Explanations and summaries", rewrites: "Rewrites", translations: "Translations" };
  for (const part of ["annotations", "explanations", "rewrites", "translations"]) {
    const list = notes.filter((n) => partOfNote(n) === part);
    const pages = part === "translations" ? (book.translations || []).slice().sort((a, b) => a.page - b.page) : [];
    if (!list.length && !pages.length) continue;
    L.push(`## ${titles[part]}`, "");
    for (const n of list) {
      L.push(`### Page ${n.page} · ${n.kind}${n.style ? ` (${n.style})` : ""}${n.lang ? ` · ${langName(n.lang)}` : ""}`, "");
      if (n.quote) L.push(...n.quote.split("\n").map((l) => `> ${l}`), "");
      if (n.note) L.push(n.note, "");
    }
    for (const x of pages) L.push(`### Page ${x.page} · ${langName(x.lang)}`, "", x.text, "");
  }
  if (parts.includes("stories") && book.stories?.length) {
    L.push("## Stories", "");
    for (const s of book.stories) {
      L.push(`### ${s.title} (pages ${s.from}–${s.to})`, "");
      s.panels.forEach((p, i) => L.push(`${i + 1}. **${p.caption}** — ${p.narration}`));
      L.push("");
    }
  }
  if (parts.includes("chats")) {
    for (const [key, name, you, them] of [["chat", "Questions and answers", "You", "ReadCraft"], ["talk", "Talking with the book", "You", "The book"]]) {
      const msgs = (book[key] || []).filter((m) => m.content || m.text);
      if (!msgs.length) continue;
      L.push(`## ${name}`, "");
      for (const m of msgs) L.push(`**${m.role === "user" ? you : them}:** ${m.content || m.text}`, "");
    }
  }
  if (parts.includes("drawings")) {
    const texts = (book.marks || []).filter((m) => m.type === "text" && m.text?.trim()).sort((a, b) => a.page - b.page);
    const inks = (book.marks || []).filter((m) => m.type === "ink").length;
    if (texts.length || inks) {
      L.push("## Writing on pages", "");
      for (const m of texts) L.push(`- **Page ${m.page}:** ${m.text.replace(/\n+/g, " ")}`);
      if (inks) L.push("", `_${inks} drawing${inks === 1 ? "" : "s"} (kept in the JSON export)._`);
      L.push("");
    }
  }
  return L.join("\n");
}

// Read a file someone picked. Understands this format, the older knowledge
// export, and a whole-library backup (taking the book that matches).
export function readData(json, book) {
  const d = typeof json === "string" ? JSON.parse(json) : json;
  if (d?.format === FORMAT) return d;
  if (d?.format === "readcraft.knowledge.v1") return fromBook(d, d.exportedAt);
  if (d?.format === "readcraft.backup.v1") {
    const b = d.books?.find((x) => x.id === book.id) || d.books?.find((x) => x.title === book.title);
    if (!b) throw new Error("not-in-backup");
    return fromBook(b, d.exportedAt);
  }
  throw new Error("not-readcraft");
}
function fromBook(b, exportedAt) {
  const book = { notes: b.notes || [], translations: b.translations || [], stories: b.stories || [], chat: b.chat || [], talk: b.talk || [], marks: b.marks || [] };
  return { format: FORMAT, exportedAt, book: { id: b.id, title: b.title, pages: b.pages || 0 }, parts: Object.fromEntries(PARTS.map(([p]) => [p, pick(book, p)])) };
}

// Put chosen parts of `data` into `book`. "merge" adds what isn't there yet;
// "replace" first removes the book's own items of those parts. Returns how
// many items were added.
export function importData(book, data, parts, mode = "merge") {
  book.notes ??= [];
  book.translations ??= [];
  book.stories ??= [];
  let added = 0;
  const sameNote = (a, b) => a.id === b.id || (a.page === b.page && a.kind === b.kind && a.quote === b.quote && a.note === b.note);
  const addNotes = (list) => {
    for (const n of list || []) {
      if (!n || typeof n.page !== "number") continue;
      if (book.notes.some((x) => sameNote(x, n))) continue;
      book.notes.push({ tags: [], rects: [], createdAt: new Date().toISOString(), ...n, id: book.notes.some((x) => x.id === n.id) || !n.id ? crypto.randomUUID() : n.id });
      added++;
    }
  };
  for (const p of parts) {
    const v = data.parts?.[p];
    if (!v) continue;
    if (mode === "replace") {
      if (p === "translations") book.translations = [];
      if (p === "stories") book.stories = [];
      if (p === "chats") (book.chat = []), (book.talk = []);
      if (p === "drawings") book.marks = [];
      if (p !== "stories" && p !== "chats" && p !== "drawings") book.notes = book.notes.filter((n) => partOfNote(n) !== p);
    }
    if (p === "translations") {
      addNotes(v.notes);
      for (const x of v.pages || []) {
        if (book.translations.some((y) => y.page === x.page && y.lang === x.lang)) continue;
        book.translations.push(x);
        added++;
      }
    } else if (p === "stories") {
      for (const s of v) {
        if (book.stories.some((y) => y.createdAt === s.createdAt && y.title === s.title)) continue;
        book.stories.push(s);
        added++;
      }
    } else if (p === "chats") {
      for (const key of ["ask", "talk"]) {
        const field = key === "ask" ? "chat" : "talk";
        const have = (book[field] ??= []);
        const sig = (m) => `${m.role}|${m.content || m.text}`;
        const seen = new Set(have.map(sig));
        for (const m of v[key] || []) if (!seen.has(sig(m))) have.push(m), added++;
      }
    } else if (p === "drawings") {
      const have = (book.marks ??= []);
      for (const m of v) {
        if (!m || typeof m.page !== "number" || !["ink", "text"].includes(m.type) || have.some((x) => x.id === m.id)) continue;
        have.push(m);
        added++;
      }
    } else addNotes(v);
  }
  return added;
}
