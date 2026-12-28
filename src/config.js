// Settings live in localStorage. Build-time defaults come from VITE_* env vars
// (non-secret only). API keys are entered by the user and never leave the browser
// except in requests to the provider they belong to.

import { isDesktop } from "./platform.js";
import { isProtected, isUnlocked, mergeSecrets, openSecrets, sealSecrets, splitSecrets, vaultHooks } from "./storage/vault.js";

const env = import.meta.env;
const STORAGE_KEY = "readcraft.settings.v1";

// English and the 22 Indian languages: Sarvam's own translation and
// speech-to-text models cover all of these (its voices, the main 11).
export const INDIAN_LANGUAGES = [
  ["en-IN", "English"], ["hi-IN", "Hindi"], ["bn-IN", "Bengali"], ["gu-IN", "Gujarati"],
  ["kn-IN", "Kannada"], ["ml-IN", "Malayalam"], ["mr-IN", "Marathi"], ["od-IN", "Odia"],
  ["pa-IN", "Punjabi"], ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["as-IN", "Assamese"],
  ["brx-IN", "Bodo"], ["doi-IN", "Dogri"], ["kok-IN", "Konkani"], ["ks-IN", "Kashmiri"],
  ["mai-IN", "Maithili"], ["mni-IN", "Manipuri"], ["ne-IN", "Nepali"], ["sa-IN", "Sanskrit"],
  ["sat-IN", "Santali"], ["sd-IN", "Sindhi"], ["ur-IN", "Urdu"],
];
// Other languages: explained, answered and translated by the chat model,
// read aloud with the device's voice.
export const WORLD_LANGUAGES = [
  ["ar-SA", "Arabic"], ["zh-CN", "Chinese (Simplified)"], ["zh-TW", "Chinese (Traditional)"], ["cs-CZ", "Czech"], ["da-DK", "Danish"],
  ["nl-NL", "Dutch"], ["fil-PH", "Filipino"], ["fi-FI", "Finnish"], ["fr-FR", "French"], ["de-DE", "German"], ["el-GR", "Greek"],
  ["he-IL", "Hebrew"], ["hu-HU", "Hungarian"], ["id-ID", "Indonesian"], ["it-IT", "Italian"], ["ja-JP", "Japanese"], ["ko-KR", "Korean"],
  ["ms-MY", "Malay"], ["my-MM", "Burmese"], ["nb-NO", "Norwegian"], ["fa-IR", "Persian"], ["pl-PL", "Polish"], ["pt-BR", "Portuguese"],
  ["ro-RO", "Romanian"], ["ru-RU", "Russian"], ["si-LK", "Sinhala"], ["es-ES", "Spanish"], ["sw-KE", "Swahili"], ["sv-SE", "Swedish"],
  ["th-TH", "Thai"], ["tr-TR", "Turkish"], ["uk-UA", "Ukrainian"], ["vi-VN", "Vietnamese"],
];
export const LANGUAGES = [...INDIAN_LANGUAGES, ...WORLD_LANGUAGES];
export const isIndianLang = (code) => INDIAN_LANGUAGES.some(([c]) => c === code);
export const langName = (code) => (LANGUAGES.find(([c]) => c === code) || [code, code])[1];

// Connection types the app knows how to talk to. Add a new file in src/providers
// and register it in providers/index.js to support another SDK.
export const CONNECTION_TYPES = {
  sarvam: { label: "Sarvam AI", desc: "conn.sarvam", sdk: "sarvamai", capabilities: ["chat", "translate", "tts", "ocr"], needsKey: true },
  "openai-compatible": { label: "OpenAI-compatible", desc: "conn.openai", sdk: "openai", capabilities: ["chat", "translate", "tts", "image", "ocr"], needsKey: true },
  huggingface: { label: "Hugging Face", desc: "conn.hf", sdk: "@huggingface/inference", capabilities: ["image"], needsKey: true },
  // Website only (see providers/puter.js). signIn: an account instead of a key.
  puter: { label: "Puter", desc: "conn.puter", sdk: "@heyputer/puter.js", capabilities: ["image"], needsKey: false, signIn: true, webOnly: true },
  browser: { label: "Browser voice", desc: "conn.browser", sdk: "Web Speech", capabilities: ["tts"], needsKey: false },
};

// Labels are i18n keys (see src/i18n).
export const CAPABILITIES = {
  chat: { label: "cap.chat", hint: "cap.chat.hint", icon: "sparkles" },
  translate: { label: "cap.translate", hint: "cap.translate.hint", icon: "languages" },
  tts: { label: "cap.tts", hint: "cap.tts.hint", icon: "headphones" },
  image: { label: "cap.image", hint: "cap.image.hint", icon: "image" },
  // Works without any provider: PaddleOCR or Tesseract, on this device (see DEVICE).
  ocr: { label: "cap.ocr", hint: "cap.ocr.hint", icon: "scan", device: true },
};

// The routing value for "on this device" (features with device: true above).
export const DEVICE = "device";
// What reads pages on this device, by routing.ocr.model ("" is the default).
export const DEVICE_ENGINES = { "": "PaddleOCR", tesseract: "Tesseract", docling: "IBM Docling" };

const PUTER = { id: "puter", type: "puter", name: "Puter", apiKey: "", baseUrl: "" };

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
    ...(isDesktop ? [] : [PUTER]),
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
      ocr: { connection: DEVICE, model: "" },
    },
    // Search: words always; meaning (embeddings) is "off" or a connection id.
    // Sarvam's EmbeddingGemma 2 by default; it runs once a Sarvam key is added.
    search: { meaning: "sarvam", model: "" },
    fallbackChatModel: env.VITE_OPENAI_MODEL || "openai/gpt-4o-mini",
    // targetLang "": not chosen yet. Answers are then in the language of the text (or
    // of the question), and Translate asks. sourceLang "auto": found from the text.
    reading: { targetLang: "", level: "simple", sourceLang: "auto", autoContinue: true, pageText: "changed", pageRead: { auto: true, lang: "auto" } },
    appearance: { mode: "light", uiLang: "en" },
    storage: {
      // The library always lives on this device first (IndexedDB, or files on desktop).
      // `target` adds a connected home for it: everything is saved there automatically,
      // in the same readcraft/ folder tree, and changes made elsewhere are pulled back.
      target: "local", // "local" | "gdrive" | "github"
      uploadPdfs: true,
      gdrive: { account: null, rootId: "", rootName: "readcraft", parentName: "" },
      // token: only on the web (the desktop app keeps tokens in the OS keychain).
      github: { account: null, repo: "", branch: "main", folder: "readcraft", method: "", token: "" },
    },
    // Self-hosting overrides for the sign-in apps; empty means "use the build's value".
    oauth: { googleClientId: "", googleApiKey: "", googleAppId: "", googleDesktopClientId: "", googleDesktopClientSecret: "", githubClientId: "", githubAppSlug: "" },
  };
}

function merge(base, over) {
  // A saved null counts: it is a feature turned off in Settings → Features.
  if (Array.isArray(base) || typeof base !== "object" || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? merge(base[k], over[k]) : over[k];
  return out;
}

let settings = load();
const listeners = new Set();

function load() {
  try {
    return migrate(merge(defaults(), JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")));
  } catch {
    return defaults();
  }
}

// Earlier versions stored a pasted repo + token and Drive keys; keep a working
// GitHub token connection, drop the rest (Drive now uses sign-in).
function migrate(s) {
  // Colour themes and corner styles were removed: one neutral look.
  for (const k of ["palette", "primary", "secondary", "corners", "themeV2"]) delete s.appearance[k];
  // Light became the default (was "follow the system"); switch once, dark and system stay available.
  if (!s.appearance.lightDefault) {
    if (s.appearance.mode === "system") s.appearance.mode = "light";
    s.appearance.lightDefault = true;
  }
  // People who already set up a key or storage don't need the first-run setup.
  if (s.onboarded === undefined && (s.connections.some((c) => c.apiKey) || s.storage.target !== "local")) s.onboarded = true;
  // Puter (free pictures) came later: offered once to settings saved before it.
  if (!s.puterOffered && !isDesktop) {
    if (!s.connections.some((c) => c.type === "puter")) s.connections = [...s.connections, { ...PUTER }];
    s.puterOffered = true;
  }
  const g = s.storage.github;
  if (g.repo && g.token && !g.method) Object.assign(g, { method: "token" });
  for (const k of ["apiKey", "clientId", "folderId"]) delete s.storage.gdrive[k];
  delete g.uploadPdfs;
  delete s.storage.gdrive.uploadPdfs;
  // A saved language the app doesn't offer would leave the dropdown on its first
  // option (English) while the app uses the stored code: fall back to the defaults.
  const r = s.reading || {};
  const known = (code) => LANGUAGES.some(([c]) => c === code);
  if (r.targetLang && !known(r.targetLang)) r.targetLang = "";
  if (r.sourceLang !== "auto" && !known(r.sourceLang)) r.sourceLang = "auto";
  // The book's language used to be English unless changed, for every book: it is
  // found from the text now. Switched once; another language chosen by hand stays.
  if (!r.sourceAuto) {
    if (r.sourceLang === "en-IN") r.sourceLang = "auto";
    r.sourceAuto = true;
  }
  // Who reads pages without text moved from Settings → Reading to Settings → Features.
  if (r.pageRead?.engine) {
    if (r.pageRead.engine === "sarvam") {
      const c = s.connections.find((x) => x.type === "sarvam" && x.apiKey) || s.connections.find((x) => x.type === "sarvam");
      if (c) s.routing.ocr = { connection: c.id, model: "" };
    }
    delete r.pageRead.engine;
  }
  return s;
}

export const getSettings = () => settings;

// The public website, for links that must also work from the desktop app.
export const SITE = "https://arjunwadkarajay.github.io/ReadCraft/";

// Sign-in app identifiers: public values (not secrets) set at build time with
// VITE_* variables, unless overridden in Settings → Storage → Advanced.
const BUILD_OAUTH = {
  googleClientId: env.VITE_GOOGLE_CLIENT_ID || "",
  googleApiKey: env.VITE_GOOGLE_API_KEY || "",
  googleAppId: env.VITE_GOOGLE_APP_ID || "",
  googleDesktopClientId: env.VITE_GOOGLE_DESKTOP_CLIENT_ID || "",
  googleDesktopClientSecret: env.VITE_GOOGLE_DESKTOP_CLIENT_SECRET || "",
  githubClientId: env.VITE_GITHUB_CLIENT_ID || "",
  githubAppSlug: env.VITE_GITHUB_APP_SLUG || "",
};
export function oauthConfig(s = settings) {
  const out = { ...BUILD_OAUTH };
  for (const [k, v] of Object.entries(s.oauth || {})) if (v) out[k] = v;
  return out;
}
// Copy of settings without secrets (for backups).
export function settingsWithoutSecrets(s = settings) {
  const c = structuredClone(s);
  c.connections.forEach((x) => (x.apiKey = ""));
  c.storage.github.token = "";
  c.storage.github.refreshToken = "";
  return c;
}

// Secrets that weren't there before: the app offers passphrase protection.
const secretCount = (s) => {
  const { secrets } = splitSecrets(s);
  return Object.keys(secrets.conn).length + Object.keys(secrets.github).length;
};
let onNewSecret = null;
export const whenSecretAdded = (fn) => (onNewSecret = fn);

export function saveSettings(next) {
  const added = secretCount(next) > secretCount(settings);
  settings = next;
  writeSettings(next);
  listeners.forEach((fn) => fn(next));
  if (added && !isProtected()) onNewSecret?.();
}
// With a passphrase, the keys and tokens are stored encrypted apart from the rest.
function writeSettings(next) {
  if (isUnlocked()) {
    const { clean, secrets } = splitSecrets(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    sealSecrets(secrets).catch((e) => console.warn(e));
  } else if (!isProtected()) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}
// After unlocking: bring the stored keys back into the settings in memory.
export async function loadSecrets() {
  const secrets = await openSecrets();
  if (secrets) settings = mergeSecrets(structuredClone(settings), secrets);
  listeners.forEach((fn) => fn(settings));
}
vaultHooks({
  applySecrets: async (mode) => {
    if (mode === "seal") writeSettings(settings);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  },
});
export const onSettingsChange = (fn) => listeners.add(fn);
export function resetSettings() {
  localStorage.removeItem(STORAGE_KEY);
  saveSettings(defaults());
}
