// Prompt builders for reading features. Provider-agnostic: plain chat messages.
import { langName } from "../config.js";

// "in Hindi", or, with no language chosen, in the language of what was given.
const inLang = (lang, same = "the same language as the passage") => (lang ? langName(lang) : same);

export const LEVELS = {
  kid: "a curious 10-year-old: tiny words, a familiar everyday analogy",
  simple: "a smart beginner: plain words, short sentences, define any jargon",
  student: "a university student: keep key terms, explain the reasoning step by step",
  expert: "an expert: dense, precise, note assumptions and implications",
};

export function explainMessages({ text, context, level, lang, bookTitle }) {
  return [
    {
      role: "system",
      content:
        `You help people read "${bookTitle}". Rewrite the passage so it is easy to understand for ${LEVELS[level] || LEVELS.simple}. ` +
        `Answer in ${inLang(lang)}. Use short Markdown: a 1-2 line gist, then 3-5 bullets, then "Key terms" if any. Do not invent facts beyond the passage.`,
    },
    { role: "user", content: `${context ? `Surrounding context:\n${context.slice(0, 3000)}\n\n` : ""}Passage:\n${text}` },
  ];
}

// Text too long for one request: passages taken evenly from start to end, so a
// story or summary of a whole book isn't only about its first pages.
function spread(text, max, parts = 12) {
  if (text.length <= max) return text;
  const size = Math.floor(max / parts);
  const gap = (text.length - size) / (parts - 1);
  return Array.from({ length: parts }, (_, i) => text.slice(Math.round(i * gap), Math.round(i * gap) + size)).join("\n[…]\n");
}

// Rewrite a passage in place. Keeps the passage's language unless told otherwise.
export const REWRITE_STYLES = {
  simpler: "in simpler words that a 12-year-old can follow, keeping every fact",
  shorter: "much shorter, keeping only what matters",
  clearer: "more clearly, fixing awkward or confusing sentences",
  formal: "in a more formal, polished tone",
  casual: "in a friendly, conversational tone",
  bullets: "as a few short bullet points",
};
export function rewriteMessages({ text, style, instruction, context, bookTitle }) {
  const how = instruction ? `following this instruction: ${instruction}` : REWRITE_STYLES[style] || REWRITE_STYLES.simpler;
  return [
    {
      role: "system",
      content:
        `You rewrite passages from "${bookTitle}" so they can be shown in place of the original. Rewrite the passage ${how}. ` +
        `Keep the passage's language unless the instruction asks for another. Do not add facts, comments, titles or quotes. Reply with the rewritten passage only` +
        `${style === "bullets" ? ", as Markdown bullets" : ", as plain text"}.`,
    },
    { role: "user", content: `${context ? `Surrounding context (do not rewrite):\n${context.slice(0, 2000)}\n\n` : ""}Passage:\n${text}` },
  ];
}

// "Talk to the book": the book answers as itself, from its own pages.
export function talkMessages({ message, passages, knowledge, history, lang, bookTitle, page, numPages }) {
  return [
    {
      role: "system",
      content:
        `You are the book "${bookTitle}" (${numPages} pages), talking with your reader, who is on page ${page}. ` +
        `Speak as the book itself, in the first person ("On my page 12 I explain…", "In me, the hero…"). Be warm and a little wondrous, but clear. ` +
        `Answer only from your own pages given below and the reader's notes; when the answer is not in you, say so kindly and suggest what you do cover. Mention page numbers when they help. ` +
        `Your reply is read aloud: 1-4 short spoken sentences, no Markdown, no lists, unless the reader asks for more. Reply in ${inLang(lang, "the language the reader writes in")}.`,
    },
    ...history,
    {
      role: "user",
      content: `${passages ? `Your pages that may matter:\n${passages}\n\n` : ""}${knowledge ? `The reader's notes:\n${knowledge}\n\n` : ""}The reader says: ${message}`,
    },
  ];
}

const CITE =
  "The sources are numbered [S1], [S2]…; cite the ones you use right after the sentence, like [S2] or [S1][S3]. Use only these sources and the conversation. " +
  "If they don't contain the answer, say so plainly, then you may add what you know in general, clearly marked as not from the book.";

// Ask about the open book: passages found across the whole book and the
// reader's notes (search/index.js), plus the page they're on.
export function askMessages({ question, context, history, lang, level, bookTitle, page }) {
  return [
    {
      role: "system",
      content: `You are a reading companion for "${bookTitle}". The reader is on page ${page}. Answer in ${inLang(lang, "the language of the question")}, concisely, for ${LEVELS[level] || LEVELS.simple}. Stay grounded in the sources below: passages of the book and the reader's saved notes. ${CITE}`,
    },
    ...history,
    { role: "user", content: `Sources:\n${context || "(nothing found)"}\n\nQuestion: ${question}` },
  ];
}

// Ask the whole library: passages and notes from any of the reader's books.
export function libraryMessages({ question, context, history, lang, level, books }) {
  return [
    {
      role: "system",
      content:
        `You answer questions about the reader's own library of ${books} book(s) and their notes. Answer in ${inLang(lang, "the language of the question")}, concisely, for ${LEVELS[level] || LEVELS.simple}. ` +
        `Name the book when it helps (several books may be in the sources). ${CITE}`,
    },
    ...history,
    { role: "user", content: `Sources:\n${context || "(nothing found)"}\n\nQuestion: ${question}` },
  ];
}

export function summaryMessages({ text, lang, bookTitle, from, to }) {
  return [
    {
      role: "system",
      content: `Summarise pages ${from}-${to} of "${bookTitle}" for a reader's knowledge base, in ${inLang(lang, "the same language as the pages")}. Markdown: a title line, 5-8 bullets of key ideas, then "Questions to think about" with 2 questions.`,
    },
    { role: "user", content: spread(text, 12000) },
  ];
}

// A long story is written in parts: `from` is the first panel of this part, of
// `total`; `before` are the panels just before it (see story.js).
export function storyMessages({ text, lang, style, panels, bookTitle, from = 1, total = panels, title, before = [] }) {
  const part = total > panels;
  return [
    {
      role: "system",
      content:
        `Turn the passage from "${bookTitle}" into a short visual story of exactly ${panels} ${panels === 1 ? "panel" : "panels"} in the style: ${style}. ` +
        (part ? `This is one part of a longer story of ${total} panels: write panels ${from} to ${from + panels - 1} only${from === 1 ? ", without ending the story" : ""}. ` : "") +
        (before.length ? `The story is called "${title}". Carry on, with the same characters, from: ${before.map((p) => `${p.caption} (${p.narration})`).join(" / ").slice(0, 1500)}. ` : "") +
        `Keep it faithful to the ideas so the reader remembers them; concepts can become characters and places. ` +
        `Write captions and narration in ${inLang(lang)}, but write image_prompt in English. ` +
        `Reply with JSON only: {"title": string, "panels": [{"caption": string, "narration": string, "image_prompt": string, "emoji": string}]}`,
    },
    { role: "user", content: spread(text, 9000) },
  ];
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    try {
      if (m) return JSON.parse(m[0]);
    } catch {}
    throw Object.assign(new Error("The model did not return valid JSON. Try again or pick another model."), { code: "bad-reply" });
  }
}
