import { CLOSED_CATALOG_TYPES, defaultModel, statusOf } from "./providers/models.js";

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
  sarvam: { label: "Sarvam AI", desc: "conn.sarvam", sdk: "sarvamai", capabilities: ["chat", "translate", "tts"], needsKey: true },
  "openai-compatible": { label: "OpenAI-compatible", desc: "conn.openai", sdk: "openai", capabilities: ["chat", "translate", "tts", "image"], needsKey: true },
  huggingface: { label: "Hugging Face", desc: "conn.hf", sdk: "fetch", capabilities: ["image"], needsKey: true },
  browser: { label: "Browser voice", desc: "conn.browser", sdk: "Web Speech", capabilities: ["tts"], needsKey: false },
};

// Labels are i18n keys (see src/i18n).
export const CAPABILITIES = {
  chat: { label: "cap.chat", hint: "cap.chat.hint", icon: "sparkles" },
  translate: { label: "cap.translate", hint: "cap.translate.hint", icon: "languages" },
  tts: { label: "cap.tts", hint: "cap.tts.hint", icon: "headphones" },
  image: { label: "cap.image", hint: "cap.image.hint", icon: "image" },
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
    reading: { targetLang: "hi-IN", level: "simple", sourceLang: "en-IN", autoContinue: true },
    appearance: { mode: "system", palette: "iris", primary: "#6d5efc", secondary: "#c026d3", corners: "rounded", uiLang: "en" },
    storage: {
      // IndexedDB in this browser is always used. GitHub / Drive are optional sync targets
      // that mirror the readcraft/ folder tree.
      github: { repo: "", branch: "main", token: "", folder: "readcraft", uploadPdfs: false },
      gdrive: { apiKey: "", clientId: "", folderId: "", uploadPdfs: false },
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

// Reading languages must be a code the dropdowns offer. A stored value that isn't
// (for example from an older version or an imported backup) would leave the dropdown
// showing its first option (English) while the app uses the bad code.
function sanitizeReading(s) {
  const codes = LANGUAGES.map(([c]) => c);
  const r = s.reading;
  if (!codes.includes(r.targetLang)) r.targetLang = "hi-IN";
  if (r.sourceLang !== "auto" && !codes.includes(r.sourceLang)) r.sourceLang = "en-IN";
  return s;
}

// A feature must always have a model the app can call. For closed catalogues, a saved model
// that is no longer in the list (or an empty one) becomes the default, so calls don't fail with a retired model.
function sanitizeRouting(s) {
  for (const [cap, route] of Object.entries(s.routing || {})) {
    const conn = s.connections.find((c) => c.id === route?.connection);
    if (!conn) continue;
    const closed = CLOSED_CATALOG_TYPES.includes(conn.type);
    if (!route.model || (closed && !statusOf(conn.type, cap, route.model))) route.model = defaultModel(conn.type, cap);
  }
  return s;
}

function load() {
  try {
    return sanitizeRouting(sanitizeReading(merge(defaults(), JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"))));
  } catch {
    return defaults();
  }
}

export const getSettings = () => settings;
// Copy of settings without secrets (for backups).
export function settingsWithoutSecrets(s = settings) {
  const c = structuredClone(s);
  c.connections.forEach((x) => (x.apiKey = ""));
  c.storage.github.token = "";
  c.storage.gdrive.apiKey = "";
  return c;
}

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
