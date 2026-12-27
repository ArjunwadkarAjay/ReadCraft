// Exact search ("find"): every place the typed words appear, in the books' text
// and in everything made from them. Used by the search box (Ctrl/Cmd+K) and the
// reader's find bar. For ranked and meaning search see index.js.
import { pageTexts } from "./index.js";

// What a result can be, in the order they are listed.
export const GROUPS = ["title", "page", "translation", "explanation", "summary", "rewrite", "note", "qa", "story"];
const GROUP_OF = { highlight: "note", note: "note", explanation: "explanation", translation: "translation", summary: "summary", qa: "qa", rewrite: "rewrite" };
export const groupOf = (kind) => GROUP_OF[kind] || "note";

const KEEP = 300; // results kept per group (all are counted)

const esc = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const ALIKE = [/['’‘ʼ]/, /["“”„]/, /[-‐‑–—]/];
/**
 * The typed words as a pattern, or null when there is too little to look for.
 * Ignores case, treats any run of spaces and line breaks as a space and the
 * different quotes and dashes as the same, and finds words split over two lines
 * with a hyphen.
 */
export function pattern(query) {
  const q = query.normalize("NFC").trim();
  if (!q || (q.length < 2 && /^[\x00-\u024f]$/.test(q))) return null;
  const chars = [...q.replace(/\s+/g, " ")];
  let out = "";
  chars.forEach((c, i) => {
    const alike = ALIKE.find((r) => r.test(c));
    out += c === " " ? "\\s+" : alike ? alike.source : esc(c);
    if (/[a-z]/i.test(c) && /[a-z]/i.test(chars[i + 1] || "")) out += "(?:[-\\u00ad]\\s+)?";
  });
  return new RegExp(out, "giu");
}

export function countIn(re, text) {
  let n = 0;
  for (const _ of (text || "").matchAll(re)) n++;
  return n;
}

// The first match with some words around it: { before, hit, after, count } or null.
export function excerpt(re, text, around = 70) {
  const all = [...text.matchAll(re)];
  if (!all.length) return null;
  const from = all[0].index;
  const to = from + all[0][0].length;
  let a = Math.max(0, from - around);
  let b = Math.min(text.length, to + around * 2);
  // Start and end at a word.
  const word = a ? text.indexOf(" ", a) + 1 : 0;
  if (word && word <= from) a = word;
  if (b < text.length) b = Math.max(to, text.lastIndexOf(" ", b));
  const flat = (s) => s.replace(/\s+/g, " ");
  return { before: (a ? "…" : "") + flat(text.slice(a, from)), hit: flat(all[0][0]), after: flat(text.slice(to, b)) + (b < text.length ? "…" : ""), count: all.length };
}
const plain = (s) => (s || "").replace(/^#+\s+/gm, "").replace(/\*\*|__|`/g, "");

// Everything in a book besides its own text: { id, group, page, lang?, text, data? }.
export function madeFrom(book) {
  const out = [];
  for (const n of book.notes || []) out.push({ id: n.id, group: groupOf(n.kind), kind: n.kind || "note", page: n.page, lang: n.lang, text: plain([n.note, n.quote].filter(Boolean).join("\n")) });
  for (const x of book.translations || []) out.push({ id: `tr:${x.page}:${x.lang}`, group: "translation", kind: "translation", whole: true, page: x.page, lang: x.lang, text: plain(x.text) });
  for (const s of book.stories || []) out.push({ id: `st:${s.createdAt}`, group: "story", kind: "story", page: s.from || 1, lang: s.lang, text: [s.title, ...(s.panels || []).map((p) => [p.caption, p.narration].filter(Boolean).join(": "))].join("\n") });
  (book.chat || []).forEach((m, i) => m.content && !m.pending && !m.error && out.push({ id: `chat:${i}`, group: "qa", kind: "chat", text: plain(m.content) }));
  return out;
}

/**
 * books: where to look. folders: [{ id, name }] whose names are searched too.
 * titles: also match book titles. accept({ bookId, group, id }): leave things out.
 * onUpdate(result) is called as books are read. result:
 * { groups: { [group]: { n, hits } }, done, total, unread (books not on this device) }
 */
export async function find(query, { books, folders = [], titles = true, accept = () => true, signal, onUpdate }) {
  const re = pattern(query);
  const res = { groups: {}, done: 0, total: books.length, unread: 0 };
  if (!re) return { ...res, total: 0 };
  const add = (group, hit, n = 1) => {
    const g = (res.groups[group] ??= { n: 0, hits: [] });
    g.n += n;
    if (g.hits.length < KEEP) g.hits.push({ ...hit, group });
  };
  const send = () => !signal?.aborted && onUpdate?.({ ...res, groups: { ...res.groups } });

  // What is in memory first: names, notes, translations, stories.
  if (titles) {
    for (const f of folders) {
      const x = excerpt(re, f.name);
      if (x) add("title", { key: `f:${f.id}`, type: "folder", folderId: f.id, ...x });
    }
    for (const b of books) {
      const x = accept({ bookId: b.id, group: "title" }) && excerpt(re, b.title);
      if (x) add("title", { key: `b:${b.id}`, type: "book", bookId: b.id, title: b.title, ...x });
    }
  }
  for (const b of books)
    for (const d of madeFrom(b)) {
      if (!accept({ bookId: b.id, group: d.group, id: d.id })) continue;
      const x = excerpt(re, d.text);
      if (x) add(d.group, { key: `${b.id}|${d.id}`, type: "made", id: d.id, kind: d.kind, whole: d.whole, bookId: b.id, title: b.title, page: d.page, lang: d.lang, ...x });
    }
  send();

  // Then the books' own text; the first time, it is read from each file.
  let last = Date.now();
  for (const b of books) {
    if (signal?.aborted) return res;
    if (accept({ bookId: b.id, group: "page" })) {
      const pages = await pageTexts(b);
      if (signal?.aborted) return res;
      if (!pages) res.unread++;
      pages?.forEach((text, i) => {
        const x = text && excerpt(re, text);
        if (x) add("page", { key: `${b.id}|p:${i + 1}`, type: "page", bookId: b.id, title: b.title, page: i + 1, ...x }, x.count);
      });
    }
    res.done++;
    if (Date.now() - last > 80) {
      send();
      await new Promise((r) => setTimeout(r)); // let typing through
      last = Date.now();
    }
  }
  send();
  return res;
}

// Every match in one book's text, in reading order: [{ page, k }] (k-th on its page).
export async function matches(book, query) {
  const re = pattern(query);
  const pages = re && (await pageTexts(book));
  return (pages || []).flatMap((text, i) => Array.from({ length: countIn(re, text) }, (_, k) => ({ page: i + 1, k })));
}
