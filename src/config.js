// Settings live in localStorage. Build-time defaults come from VITE_* env vars
// (non-secret only). API keys are entered by the user and never leave the browser
// except in requests to the provider they belong to.

const env = import.meta.env;
const STORAGE_KEY = "readcraft.settings.v1";

export const LANGUAGES = [
  ["en-IN", "English"], ["hi-IN", "Hindi"], ["bn-IN", "Bengali"], ["gu-IN", "Gujarati"],
  ["kn-IN", "Kannada"], ["ml-IN", "Malayalam"], ["mr-IN", "Marathi"], ["od-IN", "Odia"],
  ["pa-IN", "Punjabi"], ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["as-IN", "Assamese"],
  ["brx-IN", "Bodo"], ["doi-IN", "Dogri"], ["kok-IN", "Konkani"], ["ks-IN", "Kashmiri"],
  ["mai-IN", "Maithili"], ["mni-IN", "Manipuri"], ["ne-IN", "Nepali"], ["sa-IN", "Sanskrit"],
  ["sat-IN", "Santali"], ["sd-IN", "Sindhi"], ["ur-IN", "Urdu"],
];
export const langName = (code) => (LANGUAGES.find(([c]) => c === code) || [code, code])[1];

// Connection types the app knows how to talk to. Add a new file in src/providers
// and register it in providers/index.js to support another SDK.
export const CONNECTION_TYPES = {
  sarvam: { label: "Sarvam AI (sarvamai SDK)", capabilities: ["chat", "translate", "tts"] },
  "openai-compatible": {
    label: "OpenAI-compatible (openai SDK: OpenAI, OpenRouter, Ollama, Groq, HF router…)",
    capabilities: ["chat", "translate", "tts", "image"],
  },
  huggingface: { label: "Hugging Face Inference (images)", capabilities: ["image"] },
  browser: { label: "Browser built-in (Web Speech, free, no key)", capabilities: ["tts"] },
};

export const CAPABILITIES = {
  chat: "Explain / Ask / Story",
  translate: "Translation",
  tts: "Read aloud",
  image: "Story images",
};

function defaults() {
  const connections = [
    { id: "sarvam", type: "sarvam", name: "Sarvam AI", apiKey: "", baseUrl: env.VITE_SARVAM_BASE_URL || "" },
    {
      id: "openai",
      type: "openai-compatible",
      name: "OpenAI-compatible",
      apiKey: "",
      baseUrl: env.VITE_OPENAI_BASE_URL || "https://openrouter.ai/api/v1",
    },
    { id: "hf", type: "huggingface", name: "Hugging Face", apiKey: "", baseUrl: "https://router.huggingface.co/hf-inference/models" },
    { id: "browser", type: "browser", name: "Browser voice", apiKey: "", baseUrl: "" },
  ];
  const pick = (v, fallback) => {
    if (!v || v === "none") return v === "none" ? null : fallback;
    return connections.find((c) => c.type === v)?.id ?? fallback;
  };
  return {
    connections,
    routing: {
      chat: { connection: pick(env.VITE_CHAT_PROVIDER, "sarvam"), model: env.VITE_CHAT_MODEL || "sarvam-105b" },
      translate: { connection: pick(env.VITE_TRANSLATE_PROVIDER, "sarvam"), model: "sarvam-translate:v1" },
      tts: { connection: pick(env.VITE_TTS_PROVIDER, "sarvam"), model: "bulbul:v3", voice: "shubh" },
      image: { connection: pick(env.VITE_IMAGE_PROVIDER, null), model: "" },
    },
    fallbackChatModel: env.VITE_OPENAI_MODEL || "openai/gpt-4o-mini",
    reading: { targetLang: "hi-IN", level: "simple", sourceLang: "en-IN" },
    storage: {
      github: { repo: "", branch: "main", token: "", folder: "readcraft" },
      gdrive: { apiKey: "", clientId: "", folderId: "" },
    },
  };
}

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== "object" || base === null) return over ?? base;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? merge(base[k], over[k]) : over[k];
  return out;
}

let settings = load();
const listeners = new Set();

function load() {
  try {
    return merge(defaults(), JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));
  } catch {
    return defaults();
  }
}

export const getSettings = () => settings;
export function saveSettings(next) {
  settings = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  listeners.forEach((fn) => fn(next));
}
export const onSettingsChange = (fn) => listeners.add(fn);
export function resetSettings() {
  localStorage.removeItem(STORAGE_KEY);
  saveSettings(defaults());
}
