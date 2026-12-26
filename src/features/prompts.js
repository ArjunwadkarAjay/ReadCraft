// Prompt builders for reading features. Provider-agnostic: plain chat messages.
import { langName } from "../config.js";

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
        `Answer in ${langName(lang)}. Use short Markdown: a 1-2 line gist, then 3-5 bullets, then "Key terms" if any. Do not invent facts beyond the passage.`,
    },
    { role: "user", content: `${context ? `Surrounding context:\n${context.slice(0, 3000)}\n\n` : ""}Passage:\n${text}` },
  ];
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
        `Your reply is read aloud: 1-4 short spoken sentences, no Markdown, no lists, unless the reader asks for more. Reply in ${langName(lang)}.`,
    },
    ...history,
    {
      role: "user",
      content: `${passages ? `Your pages that may matter:\n${passages}\n\n` : ""}${knowledge ? `The reader's notes:\n${knowledge}\n\n` : ""}The reader says: ${message}`,
    },
  ];
}

export function askMessages({ question, pageText, knowledge, history, lang, bookTitle, page }) {
  return [
    {
      role: "system",
      content:
        `You are a reading companion for "${bookTitle}". The reader is on page ${page}. Answer in ${langName(lang)}, concisely, grounded in the page text and the reader's saved notes. ` +
        `If the answer is not in them, say so and then answer from general knowledge, marked as such.`,
    },
    { role: "user", content: `Current page text:\n${pageText.slice(0, 6000)}\n\nReader's notes:\n${knowledge.slice(0, 3000) || "(none)"}` },
    ...history,
    { role: "user", content: question },
  ];
}

export function summaryMessages({ text, lang, bookTitle, from, to }) {
  return [
    {
      role: "system",
      content: `Summarise pages ${from}-${to} of "${bookTitle}" for a reader's knowledge base, in ${langName(lang)}. Markdown: a title line, 5-8 bullets of key ideas, then "Questions to think about" with 2 questions.`,
    },
    { role: "user", content: text.slice(0, 12000) },
  ];
}

export function storyMessages({ text, lang, style, panels, bookTitle }) {
  return [
    {
      role: "system",
      content:
        `Turn the passage from "${bookTitle}" into a short visual story of exactly ${panels} panels in the style: ${style}. ` +
        `Keep it faithful to the ideas so the reader remembers them; concepts can become characters and places. ` +
        `Write captions and narration in ${langName(lang)}, but write image_prompt in English. ` +
        `Reply with JSON only: {"title": string, "panels": [{"caption": string, "narration": string, "image_prompt": string, "emoji": string}]}`,
    },
    { role: "user", content: text.slice(0, 9000) },
  ];
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error("The model did not return valid JSON. Try again or pick another model.");
  }
}
