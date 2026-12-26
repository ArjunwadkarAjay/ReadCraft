// Knowledge base: notes, highlights, explanations, summaries. Exports to
// Markdown/JSON that can be pasted into any AI as context.
import { langName } from "../config.js";

// rects: where the quote is on the page (0..1), so it is marked on the PDF.
// overlay: show the note's text over the passage (translations and rewrites).
export function makeNote({ page, quote = "", note = "", kind = "note", lang, rects = [], overlay, style, job, overall, show }) {
  const n = { id: crypto.randomUUID(), page, quote, note, kind, lang, rects, createdAt: new Date().toISOString(), tags: [] };
  if (job) n.job = job; // made by a job over many pages
  if (overall) n.overall = true; // a job's summary of its whole range
  if (overlay) n.overlay = true;
  if (style) n.style = style;
  if (show) n.show = show;
  return n;
}

export function knowledgeAsText(book, { max = Infinity } = {}) {
  return book.notes
    .slice()
    .sort((a, b) => a.page - b.page)
    .map((n) => `p.${n.page} [${n.kind}] ${n.quote ? `“${n.quote}” ` : ""}${n.note}`.trim())
    .join("\n")
    .slice(0, max);
}

// stamp: false leaves out the export date, so the file only changes with its content.
export function toMarkdown(book, { stamp = true } = {}) {
  const byPage = {};
  for (const n of book.notes) (byPage[n.page] ??= []).push(n);
  const lines = [
    `# ${book.title} — Reading knowledge`,
    "",
    `> ${stamp ? `Exported from ReadCraft on ${new Date().toISOString().slice(0, 10)}` : "Kept by ReadCraft"}. Use this as context: these are a reader's notes, highlights,`,
    `> AI explanations and summaries of the document, grouped by page. Quotes are verbatim from the source.`,
    "",
  ];
  for (const page of Object.keys(byPage).sort((a, b) => a - b)) {
    lines.push(`## Page ${page}`, "");
    for (const n of byPage[page]) {
      lines.push(`- **${n.kind}**${n.lang ? ` (${langName(n.lang)})` : ""}`);
      if (n.quote) lines.push(`  > ${n.quote.replace(/\n+/g, " ")}`);
      if (n.note) lines.push(...n.note.split("\n").map((l) => `  ${l}`));
      lines.push("");
    }
  }
  if (book.stories.length) {
    lines.push("## Visual stories", "");
    for (const s of book.stories) {
      lines.push(`### ${s.title} (pages ${s.from}-${s.to})`, "");
      s.panels.forEach((p, i) => lines.push(`${i + 1}. **${p.caption}** — ${p.narration}`));
      lines.push("");
    }
  }
  return lines.join("\n");
}

export function toJson(book) {
  const { id, title, source, notes, translations, stories } = book;
  return JSON.stringify(
    { format: "readcraft.knowledge.v1", id, title, source, notes: notes.map(({ rects, ...n }) => n), translations, stories: stories.map(({ panels, ...s }) => ({ ...s, panels: panels.map(({ image, ...p }) => p) })) },
    null,
    2,
  );
}

export function download(name, content, mime = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const slugify = (s) => s.toLowerCase().replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "").replace(/[^\w\u0900-\u0DFF]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "book";
