// Interface translations. English and Hindi ship with the app. Any other Indian
// language can be generated once with the configured AI provider and is cached locally.
import en from "./en.js";
import hi from "./hi.js";
import { local } from "../storage/local.js";

export const UI_LANGS = [
  ["en", "English"], ["hi", "हिन्दी"], ["mr", "मराठी"], ["bn", "বাংলা"], ["ta", "தமிழ்"], ["te", "తెలుగు"],
  ["kn", "ಕನ್ನಡ"], ["ml", "മലയാളം"], ["gu", "ગુજરાતી"], ["pa", "ਪੰਜਾਬੀ"], ["od", "ଓଡ଼ିଆ"], ["ur", "اردو"],
];
const BUILTIN = { en, hi };
const RTL = new Set(["ur", "ks", "sd"]);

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

// Translate the English UI strings with the chat model, keeping {placeholders}.
export async function generateLocale(code, chat, onProgress) {
  const name = UI_LANGS.find(([c]) => c === code)?.[1] || code;
  const entries = Object.entries(en);
  const out = {};
  const size = 50;
  for (let i = 0; i < entries.length; i += size) {
    const batch = Object.fromEntries(entries.slice(i, i + size));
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
    onProgress?.(Math.min(i + size, entries.length), entries.length);
  }
  await local.putMeta(`locale:${code}`, out);
  return out;
}

export function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  root.querySelectorAll("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  root.querySelectorAll("[data-i18n-tip]").forEach((el) => {
    el.dataset.tip = t(el.dataset.i18nTip);
    el.setAttribute("aria-label", el.dataset.tip);
  });
}
