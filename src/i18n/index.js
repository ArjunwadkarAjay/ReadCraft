// Interface translations. English and Hindi ship with the app. Every other
// language (all 22 scheduled Indian languages and the main world languages) is
// translated once from English and kept on this device:
//   1. by the browser's own on-device translator (Chrome's Translator API): free,
//      no key, nothing sent anywhere, when it supports the language;
//   2. otherwise by the configured AI chat model.
// Strings added in later versions are translated the next time the language is
// chosen; until then they show in English.
import en from "./en.js";
import hi from "./hi.js";
import { local } from "../storage/local.js";

// [code, native name, English name, group]
export const UI_LANGS = [
  ["en", "English", "English", "in"], ["hi", "हिन्दी", "Hindi", "in"], ["bn", "বাংলা", "Bengali", "in"], ["mr", "मराठी", "Marathi", "in"],
  ["te", "తెలుగు", "Telugu", "in"], ["ta", "தமிழ்", "Tamil", "in"], ["gu", "ગુજરાતી", "Gujarati", "in"], ["ur", "اردو", "Urdu", "in"],
  ["kn", "ಕನ್ನಡ", "Kannada", "in"], ["od", "ଓଡ଼ିଆ", "Odia", "in"], ["ml", "മലയാളം", "Malayalam", "in"], ["pa", "ਪੰਜਾਬੀ", "Punjabi", "in"],
  ["as", "অসমীয়া", "Assamese", "in"], ["mai", "मैथिली", "Maithili", "in"], ["sat", "ᱥᱟᱱᱛᱟᱲᱤ", "Santali", "in"], ["ks", "کٲشُر", "Kashmiri", "in"],
  ["ne", "नेपाली", "Nepali", "in"], ["kok", "कोंकणी", "Konkani", "in"], ["sd", "سنڌي", "Sindhi", "in"], ["doi", "डोगरी", "Dogri", "in"],
  ["mni", "মৈতৈলোন্", "Manipuri (Meitei)", "in"], ["brx", "बड़ो", "Bodo", "in"], ["sa", "संस्कृतम्", "Sanskrit", "in"],
  ["zh", "中文（简体）", "Chinese (Simplified)", "world"], ["zh-TW", "中文（繁體）", "Chinese (Traditional)", "world"], ["es", "Español", "Spanish", "world"],
  ["ar", "العربية", "Arabic", "world"], ["fr", "Français", "French", "world"], ["pt", "Português", "Portuguese", "world"], ["ru", "Русский", "Russian", "world"],
  ["ja", "日本語", "Japanese", "world"], ["de", "Deutsch", "German", "world"], ["id", "Bahasa Indonesia", "Indonesian", "world"], ["ko", "한국어", "Korean", "world"],
  ["tr", "Türkçe", "Turkish", "world"], ["it", "Italiano", "Italian", "world"], ["vi", "Tiếng Việt", "Vietnamese", "world"], ["th", "ไทย", "Thai", "world"],
  ["fa", "فارسی", "Persian", "world"], ["pl", "Polski", "Polish", "world"], ["nl", "Nederlands", "Dutch", "world"], ["uk", "Українська", "Ukrainian", "world"],
  ["ms", "Bahasa Melayu", "Malay", "world"], ["fil", "Filipino", "Filipino", "world"], ["sw", "Kiswahili", "Swahili", "world"], ["he", "עברית", "Hebrew", "world"],
  ["el", "Ελληνικά", "Greek", "world"], ["sv", "Svenska", "Swedish", "world"], ["ro", "Română", "Romanian", "world"], ["cs", "Čeština", "Czech", "world"],
  ["hu", "Magyar", "Hungarian", "world"], ["si", "සිංහල", "Sinhala", "world"],
];
const BUILTIN = { en, hi };
const RTL = new Set(["ur", "ks", "sd", "ar", "fa", "he"]);
// Codes the browser's translator uses where they differ from ours.
const BROWSER_CODE = { od: "or", "zh-TW": "zh-Hant", he: "iw" };

let locale = "en";
let dict = en;
const listeners = new Set();

export const isBuiltin = (code) => code in BUILTIN;
export const currentLocale = () => locale;
export const onLocaleChange = (fn) => listeners.add(fn);

export function t(key, vars) {
  let s = dict[key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

export async function setLocale(code) {
  const generated = isBuiltin(code) ? null : await local.getMeta(`locale:${code}`);
  if (!isBuiltin(code) && !generated) code = "en";
  locale = code;
  dict = BUILTIN[code] || { ...en, ...generated };
  document.documentElement.lang = code;
  document.documentElement.dir = RTL.has(code) ? "rtl" : "ltr";
  applyI18n();
  listeners.forEach((fn) => fn(code));
  return code;
}

export const hasLocale = async (code) => isBuiltin(code) || Boolean(await local.getMeta(`locale:${code}`));
export const englishName = (code) => UI_LANGS.find(([c]) => c === code)?.[2] || code;

// Strings of this language that still need translating (new ones since last time).
export async function missingStrings(code) {
  if (isBuiltin(code)) return 0;
  const kept = (await local.getMeta(`locale:${code}`)) || {};
  return Object.keys(en).filter((k) => !(k in kept)).length;
}

// The browser's on-device translator for English → code, if it can do it.
// Resolves to { kind: "browser", available: "available" | "downloadable" } or null.
export async function browserTranslator(code) {
  const T = globalThis.Translator;
  if (!T?.availability) return null;
  try {
    // Some builds expose the API but never answer (no on-device model): give up after a moment.
    const a = await Promise.race([T.availability({ sourceLanguage: "en", targetLanguage: BROWSER_CODE[code] || code }), new Promise((r) => setTimeout(() => r("unavailable"), 2500))]);
    return a === "unavailable" ? null : { kind: "browser", available: a };
  } catch {
    return null;
  }
}

// Keep {placeholders} out of the translator's hands: translate the text between them.
async function translateKeeping(tr, str) {
  const parts = str.split(/(\{\w+\}|\n)/);
  const out = [];
  for (const part of parts) out.push(!part.trim() || /^\{\w+\}$|^\n$/.test(part) ? part : await tr.translate(part));
  // The translator drops edge spaces around placeholders; put them back.
  return out.map((x, i) => (i > 0 && /^\{\w+\}$/.test(parts[i - 1]) && /^\s/.test(parts[i]) && !/^\s/.test(x) ? ` ${x}` : x)).join("");
}

/**
 * Translate the interface into `code` (only strings not done yet) and keep it.
 * chat: the AI chat function, used when the browser can't translate this
 * language (null to use the browser only). Returns the engine used.
 */
export async function generateLocale(code, chat, onProgress) {
  const kept = (await local.getMeta(`locale:${code}`)) || {};
  const todo = Object.entries(en).filter(([k]) => !(k in kept));
  const out = { ...kept };
  const save = () => local.putMeta(`locale:${code}`, out);
  const browser = await browserTranslator(code);
  if (browser) {
    const tr = await globalThis.Translator.create({
      sourceLanguage: "en",
      targetLanguage: BROWSER_CODE[code] || code,
      monitor: (m) => m.addEventListener("downloadprogress", (e) => onProgress?.(0, todo.length, Math.round(e.loaded * 100))),
    });
    try {
      for (const [i, [k, v]] of todo.entries()) {
        const s = await translateKeeping(tr, v).catch(() => null);
        if (s && (v.match(/\{\w+\}/g) || []).every((p) => s.includes(p))) out[k] = s;
        if (i % 25 === 24) onProgress?.(i + 1, todo.length), await save();
      }
    } finally {
      tr.destroy?.();
    }
    await save();
    onProgress?.(todo.length, todo.length);
    return "browser";
  }
  if (!chat) throw new Error("no-engine");
  const name = englishName(code);
  const size = 50;
  for (let i = 0; i < todo.length; i += size) {
    const batch = Object.fromEntries(todo.slice(i, i + size));
    const raw = await chat(
      [
        {
          role: "system",
          content:
            `Translate the JSON values (user-interface strings of a reading app) into ${name}. ` +
            "Keep the keys unchanged, keep {placeholders} and emoji exactly, keep brand names (ReadCraft, Sarvam, GitHub, Google Drive, PDF, AI) in Latin script. " +
            "Be short and natural, like a real app. Reply with the JSON object only.",
        },
        { role: "user", content: JSON.stringify(batch) },
      ],
      { json: true, maxTokens: 6000 },
    );
    const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    for (const [k, v] of Object.entries(parsed)) {
      const placeholders = (en[k]?.match(/\{\w+\}/g) || []).every((p) => String(v).includes(p));
      if (k in en && typeof v === "string" && placeholders) out[k] = v;
    }
    await save();
    onProgress?.(Math.min(i + size, todo.length), todo.length);
  }
  return "ai";
}

export function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  root.querySelectorAll("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  root.querySelectorAll("[data-i18n-tip]").forEach((el) => {
    el.dataset.tip = t(el.dataset.i18nTip);
    el.setAttribute("aria-label", el.dataset.tip);
  });
}
