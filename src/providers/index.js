// The single seam between features and AI vendors. Features call `ai.*`;
// which vendor answers is decided by Settings → Routing (or VITE_* defaults).
import { getSettings, langName } from "../config.js";
import { STT_LANGS as SARVAM_STT_LANGS, createSarvamProvider } from "./sarvam.js";
import { createOpenAICompatibleProvider } from "./openaiCompatible.js";
import { createHuggingFaceProvider } from "./huggingface.js";
import { createBrowserProvider } from "./browser.js";
import { chunkText } from "./util.js";
export { playback } from "./util.js";

const FACTORIES = {
  sarvam: createSarvamProvider,
  "openai-compatible": createOpenAICompatibleProvider,
  huggingface: createHuggingFaceProvider,
  browser: createBrowserProvider,
};

const cache = new Map();

function resolve(capability) {
  const s = getSettings();
  const route = s.routing[capability];
  if (!route?.connection) throw new Error(`No provider is set for “${capability}”. Choose one in Settings → Routing.`);
  const conn = s.connections.find((c) => c.id === route.connection);
  if (!conn) throw new Error(`The connection for “${capability}” no longer exists. Check Settings → Routing.`);
  const key = JSON.stringify(conn);
  if (!cache.has(key)) cache.set(key, FACTORIES[conn.type](conn));
  const provider = cache.get(key);
  if (!provider[capability === "chat" ? "chat" : capability]) {
    throw new Error(`“${conn.name}” can't do ${capability}. Pick another connection in Settings → Routing.`);
  }
  return { provider, route, conn };
}

export function isConfigured(capability) {
  try {
    resolve(capability);
    return true;
  } catch {
    return false;
  }
}

// Chosen and able to run: a provider that needs a key has one. (isConfigured
// only says a provider is chosen; a Sarvam picked without a key counts there.)
const NEEDS_KEY = new Set(["sarvam", "huggingface"]);
export function isReady(capability) {
  const s = getSettings();
  const conn = s.connections.find((c) => c.id === s.routing[capability]?.connection);
  if (!conn) return false;
  if (conn.type === "openai-compatible" && !conn.apiKey && !/localhost|127\.0\.0\.1/.test(conn.baseUrl || "")) return false;
  if (NEEDS_KEY.has(conn.type) && !conn.apiKey) return false;
  return isConfigured(capability);
}

export const ai = {
  async chat(messages, { json = false, maxTokens } = {}) {
    const { provider, route } = resolve("chat");
    return provider.chat({ messages, model: route.model, json, maxTokens });
  },

  async translate(text, { source, target }) {
    if (source === target) return text;
    const { provider, route } = resolve("translate");
    const parts = chunkText(text, provider.limits.translate || 1900);
    const out = [];
    for (const part of parts) out.push(await provider.translate({ text: part, source, target, model: route.model }));
    return out.join(" ");
  },

  // Returns an async iterator-like player that speaks long text chunk by chunk.
  speak(text, { lang, onProgress } = {}) {
    let { provider, route } = resolve("tts");
    // A voice that doesn't speak this language: use the device's own voice.
    if (provider.ttsLangs && !provider.ttsLangs.includes(lang)) {
      if (!("speechSynthesis" in window)) throw new Error(`No voice for ${langName(lang)} here. Route Read aloud to another provider in Settings → Routing.`);
      provider = createBrowserProvider();
      route = {};
    }
    const parts = chunkText(text, provider.limits.tts || 2400);
    let current = null;
    let stopped = false;
    const done = (async () => {
      let next = parts.length ? provider.tts({ text: parts[0], lang, voice: route.voice, model: route.model }) : null;
      for (let i = 0; i < parts.length && !stopped; i++) {
        current = await next;
        // Prefetch the next chunk while this one plays.
        next = i + 1 < parts.length ? provider.tts({ text: parts[i + 1], lang, voice: route.voice, model: route.model }) : null;
        onProgress?.(i + 1, parts.length);
        if (stopped) break;
        await current.play();
        current.dispose?.();
      }
    })();
    return {
      parts,
      done,
      stop() {
        stopped = true;
        current?.stop();
      },
    };
  },

  // Speech to text with the first Sarvam connection that has a key (no routing
  // needed). Null when none is set up: callers fall back to the browser's own.
  sttConnection(lang) {
    if (lang && !SARVAM_STT_LANGS.includes(lang)) return null; // the browser's recognition handles other languages
    return getSettings().connections.find((c) => c.type === "sarvam" && c.apiKey) || null;
  },
  async transcribe(blob, lang) {
    const conn = this.sttConnection();
    if (!conn) throw new Error("Speech to text needs a Sarvam key (Settings → AI providers).");
    const key = JSON.stringify(conn);
    if (!cache.has(key)) cache.set(key, FACTORIES[conn.type](conn));
    return cache.get(key).stt({ blob, lang });
  },

  async image(prompt) {
    const { provider, route } = resolve("image");
    return provider.image({ prompt, model: route.model || undefined });
  },

  langName,
};

export function clearProviderCache() {
  cache.clear();
}
