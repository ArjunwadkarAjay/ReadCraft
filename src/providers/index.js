// The single seam between features and AI vendors. Features call `ai.*`;
// which vendor answers is decided by Settings → Features (or VITE_* defaults).
import { CONNECTION_TYPES, DEVICE_ENGINES, getSettings, langName } from "../config.js";
import { STT_LANGS as SARVAM_STT_LANGS, createSarvamProvider, sarvamConnection } from "./sarvam.js";
import { createOpenAICompatibleProvider } from "./openaiCompatible.js";
import { createHuggingFaceProvider } from "./huggingface.js";
import { createPuterProvider, puterSignedIn } from "./puter.js";
import { createBrowserProvider } from "./browser.js";
import { hasKey, usable } from "./models.js";
import { chunkText } from "./util.js";
import { detectLanguage } from "../features/language.js";
export { playback } from "./util.js";

const FACTORIES = {
  sarvam: createSarvamProvider,
  "openai-compatible": createOpenAICompatibleProvider,
  huggingface: createHuggingFaceProvider,
  puter: createPuterProvider,
  browser: createBrowserProvider,
};

const cache = new Map();

// The provider for one connection (made once per key and address).
export function providerFor(conn) {
  const key = JSON.stringify(conn);
  if (!cache.has(key)) cache.set(key, FACTORIES[conn.type](conn));
  return cache.get(key);
}

function resolve(capability) {
  const s = getSettings();
  const route = s.routing[capability];
  if (!route?.connection) throw new Error(`No provider is set for “${capability}”. Choose one in Settings → Features.`);
  const conn = s.connections.find((c) => c.id === route.connection);
  if (!conn) throw new Error(`The connection for “${capability}” no longer exists. Check Settings → Features.`);
  const provider = providerFor(conn);
  if (!provider[capability]) {
    throw new Error(`“${conn.name}” can't do ${capability}. Pick another connection in Settings → Features.`);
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
export function isReady(capability) {
  const s = getSettings();
  const conn = s.connections.find((c) => c.id === s.routing[capability]?.connection);
  return hasKey(conn) && (conn.type !== "puter" || puterSignedIn()) && isConfigured(capability);
}

export const ai = {
  async chat(messages, { json = false, maxTokens } = {}) {
    const { provider, route } = resolve("chat");
    const text = await provider.chat({ messages, model: route.model, json, maxTokens });
    // Some models spend the whole reply on thinking, or refuse without a word.
    if (!text?.trim()) throw Object.assign(new Error("The model gave an empty answer."), { code: "bad-reply" });
    return text;
  },

  // source "auto" (or none): found from the text itself.
  async translate(text, { source, target }) {
    if (!source || source === "auto") source = detectLanguage(text) || "auto";
    if (source === target) return text;
    const { provider, route } = resolve("translate");
    const parts = chunkText(text, provider.limits.translate || 1900);
    const out = [];
    for (const part of parts) out.push(await provider.translate({ text: part, source, target, model: route.model }));
    return out.join(" ");
  },

  // Returns an async iterator-like player that speaks long text chunk by chunk.
  // lang: left out, it is found from the text.
  speak(text, { lang, onProgress } = {}) {
    lang ||= detectLanguage(text) || "en-IN";
    let { provider, route } = resolve("tts");
    // A voice that doesn't speak this language: use the device's own voice.
    if (provider.ttsLangs && !provider.ttsLangs.includes(lang)) {
      if (!("speechSynthesis" in window)) throw new Error(`No voice for ${langName(lang)} here. Route Read aloud to another provider in Settings → Features.`);
      provider = createBrowserProvider();
      route = {};
    }
    const parts = chunkText(text, provider.limits.tts || 2400);
    const total = parts.reduce((n, p) => n + p.length, 0) || 1;
    let current = null;
    let said = 0; // characters in the parts already heard
    let playing = 0; // and in the one playing
    let stopped = false;
    const done = (async () => {
      let next = parts.length ? provider.tts({ text: parts[0], lang, voice: route.voice, model: route.model }) : null;
      for (let i = 0; i < parts.length && !stopped; i++) {
        current = await next;
        // Prefetch the next chunk while this one plays.
        next = i + 1 < parts.length ? provider.tts({ text: parts[i + 1], lang, voice: route.voice, model: route.model }) : null;
        onProgress?.(i + 1, parts.length);
        if (stopped) break;
        playing = parts[i].length;
        await current.play();
        said += playing;
        playing = 0;
        current.dispose?.();
      }
    })();
    return {
      parts,
      done,
      // How far into the text the voice is, 0..1.
      at: () => Math.min(1, (said + playing * (current?.at?.() || 0)) / total),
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
    return sarvamConnection();
  },
  async transcribe(blob, lang) {
    const conn = this.sttConnection();
    if (!conn) throw new Error("Speech to text needs a Sarvam key (Settings → AI providers).");
    return providerFor(conn).stt({ blob, lang });
  },

  // Who reads pages without text (Settings → Features → Reading scanned pages),
  // or, given a job's { engine, connection, model }, who that job asked for.
  //   engine "device"  PaddleOCR (or Tesseract, by model) on this device: reader/ocr.js, no provider
  //          "sarvam"  Sarvam Document AI: provider.readDocument
  //          "vision"  a model that sees, on any OpenAI-compatible service: provider.readImage
  // ready: whether it can run now. provider() throws when it can't.
  pageReader(want) {
    const s = getSettings();
    const r = want || s.routing.ocr || {};
    const byId = s.connections.find((c) => c.id === r.connection && CONNECTION_TYPES[c.type].capabilities.includes("ocr"));
    const conn = byId || (r.engine === "sarvam" ? sarvamConnection() : null);
    const engine = conn ? (conn.type === "sarvam" ? "sarvam" : "vision") : r.engine || "device";
    return {
      engine,
      connection: conn?.id || null,
      model: engine === "device" && !(r.model in DEVICE_ENGINES) ? "" : r.model || "",
      name: conn?.name || (engine === "device" ? DEVICE_ENGINES[r.model] || DEVICE_ENGINES[""] : ""),
      ready: engine === "device" || (usable(conn) && (engine === "sarvam" || Boolean(r.model))),
      provider: () => providerFor(conn),
    };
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
