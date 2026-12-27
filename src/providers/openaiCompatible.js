// Any OpenAI-compatible API via the open-source `openai` SDK:
// OpenAI, OpenRouter, Groq, Together, Ollama (http://localhost:11434/v1), HF router, etc.
import OpenAI from "openai";
import { langName } from "../config.js";
import { blobToDataUrl, clipFromBlob, isLocalUrl, ocrPrompt, stripThinking, translationPrompt } from "./util.js";

export function createOpenAICompatibleProvider(conn) {
  if (!conn.apiKey && !isLocalUrl(conn.baseUrl)) throw new Error(`Add an API key for “${conn.name}” in Settings → AI providers.`);
  const client = new OpenAI({
    apiKey: conn.apiKey || "ollama",
    baseURL: conn.baseUrl || undefined,
    dangerouslyAllowBrowser: true, // bring-your-own-key app: the key belongs to the user in this browser
  });

  const chat = async ({ messages, model, json = false, maxTokens = 4096 }) => {
    const req = { model, messages, max_tokens: maxTokens };
    if (json) req.response_format = { type: "json_object" };
    const res = await client.chat.completions.create(req);
    return stripThinking(res.choices?.[0]?.message?.content ?? "");
  };

  return {
    limits: { translate: 3000, tts: 3500 },
    chat,

    async translate({ text, source, target, model }) {
      return chat({ model, messages: translationPrompt(text, source, target, langName(source), langName(target)) });
    },

    async tts({ text, voice = "alloy", model = "gpt-4o-mini-tts" }) {
      const res = await client.audio.speech.create({ model, voice, input: text });
      return clipFromBlob(await res.blob());
    },

    // Read a picture of a page with a model that can see. Returns its text.
    async readImage({ image, language, model, signal }) {
      const messages = [{ role: "user", content: [{ type: "text", text: ocrPrompt(language && language !== "en-IN" ? langName(language) : "") }, { type: "image_url", image_url: { url: image } }] }];
      const res = await client.chat.completions.create({ model, messages, max_tokens: 8000, temperature: 0 }, { signal });
      const text = stripThinking(res.choices?.[0]?.message?.content ?? "").replace(/^```\w*\n([\s\S]*?)\n?```$/, "$1").trim();
      return text === "[EMPTY]" ? "" : text;
    },

    async embed({ texts, model }) {
      const res = await client.embeddings.create({ model, input: texts });
      return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    },

    async image({ prompt, model = "gpt-image-1" }) {
      const res = await client.images.generate({ model, prompt, size: "1024x1024" });
      const d = res.data?.[0];
      if (d?.b64_json) return `data:image/png;base64,${d.b64_json}`;
      if (d?.url) {
        // Hosted links expire; keep a copy when the host allows it.
        try {
          const res = await fetch(d.url);
          if (res.ok) return blobToDataUrl(await res.blob());
        } catch {}
        return d.url;
      }
      throw new Error("Image provider returned no image");
    },
  };
}
