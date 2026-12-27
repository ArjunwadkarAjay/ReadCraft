// Writes a visual story with any number of panels. Long ones are written in
// parts (a model's reply is limited), each part following on from the last.
import { parseJson, storyMessages } from "./prompts.js";

export const PANELS_PER_REPLY = 8;
export const MAX_PANELS = 100;
export const panelCount = (v) => Math.min(MAX_PANELS, Math.max(1, Math.round(Number(v)) || 1));
export const storyRequests = (panels) => Math.ceil(panelCount(panels) / PANELS_PER_REPLY);

// chat(messages, opts) → text. onProgress(done, total) counts panels.
export async function writeStory(chat, { text, lang, style, panels, bookTitle, onProgress, stopped }) {
  const total = panelCount(panels);
  const story = { title: "", panels: [] };
  while (story.panels.length < total && !stopped?.()) {
    const done = story.panels.length;
    const count = Math.min(PANELS_PER_REPLY, total - done);
    // Each part is told from its own share of the text, so the end is covered too.
    const part = total <= PANELS_PER_REPLY ? text : text.slice(Math.floor((done / total) * text.length), Math.ceil(((done + count) / total) * text.length));
    const raw = await chat(storyMessages({ text: part || text, lang, style, panels: count, bookTitle, from: done + 1, total, title: story.title, before: story.panels.slice(-3) }), { json: true, maxTokens: 6000 });
    const got = parseJson(raw);
    const list = Array.isArray(got.panels) ? got.panels.filter((p) => p && (p.caption || p.narration)).slice(0, count) : [];
    if (!list.length) {
      if (done) break; // keep what there is
      throw Object.assign(new Error("The model did not return a story."), { code: "bad-reply" });
    }
    story.title ||= got.title || bookTitle;
    story.panels.push(...list.map((p) => ({ ...p, caption: p.caption || "", narration: p.narration || "" })));
    onProgress?.(story.panels.length, total);
  }
  return story;
}
