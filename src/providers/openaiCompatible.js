// Any OpenAI-compatible API via the open-source `openai` SDK:
// OpenAI, OpenRouter, Groq, Together, Ollama (http://localhost:11434/v1), HF router, etc.
import OpenAI from "openai";
import { langName } from "../config.js";
import { blobToDataUrl, clipFromBlob, stripThinking, translationPrompt } from "./util.js";

export function createOpenAICompatibleProvider(conn) {
  const local = /localhost|127\.0\.0\.1/.test(conn.baseUrl || "");
  if (!conn.apiKey && !local) throw new Error(`Add an API key for “${conn.name}” in Settings → Connections.`);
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
