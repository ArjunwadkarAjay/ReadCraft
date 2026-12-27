// Sarvam AI via the official `sarvamai` SDK. Every call the app makes to Sarvam
// is in this file: chat, translation, voices, speech to text, Document AI
// (pages without text), embeddings and the list of models.
import { SarvamAIClient } from "sarvamai";
import { getSettings, langName } from "../config.js";
import { base64ToBlob, clipFromBlob, stripThinking } from "./util.js";

export const SARVAM_CHAT_MODELS = [
  "sarvam-105b",
  "sarvam-105b-conversations",
  "gemma4",
  "glm5.3",
  "glm5.3-flash",
  "deepseekv4.1-flash-1214",
  "deepseekv4.1-flash-1017",
  "deepseekv4.1-flash-1017-interactive",
  "qwen38-27b",
  "deepseekv4-pro",
  "kimi-k3.1-pro",
];
export const SARVAM_TRANSLATE_MODELS = ["sarvam-translate:v1", "mayura:v1"];
export const SARVAM_TTS_MODELS = ["bulbul:v3", "bulbul:v4-flash"];
export const SARVAM_TTS_LANGS = ["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"];
export const SARVAM_VOICES = [
  "shubh", "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran", "kavya", "amit", "dev",
  "ishita", "shreya", "ratan", "varun", "manan", "sumit", "roopa", "kabir", "aayan", "ashutosh", "advait",
  "anand", "tanya", "tarun", "sunny", "mani", "gokul", "vijay", "shruti", "suhani", "mohit", "kavitha",
  "rehan", "soham", "rupali",
];
export const SARVAM_TEXT_LANGS = ["as-IN", "bn-IN", "brx-IN", "doi-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "kok-IN", "ks-IN", "mai-IN", "ml-IN", "mni-IN", "mr-IN", "ne-IN", "od-IN", "pa-IN", "sa-IN", "sat-IN", "sd-IN", "ta-IN", "te-IN", "ur-IN"];
export const STT_LANGS = ["hi-IN", "bn-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN", "en-IN", "gu-IN", "as-IN", "ur-IN", "ne-IN", "kok-IN", "ks-IN", "sd-IN", "sa-IN", "sat-IN", "mni-IN", "brx-IN", "mai-IN", "doi-IN"];
export const SARVAM_OCR_MODELS = ["sarvam-vision-v1"]; // Document AI (Parse)
export const SARVAM_EMBED_MODEL = "embeddinggemma-2";
export const DOC_PRICE_PER_PAGE = 0.5; // rupees, pay as you go (docs.sarvam.ai/doc-ai/resources/pricing)
export const DOC_PAGES_PER_JOB = 20; // Parse's limit per request
const DOC_DONE = new Set(["completed", "partially_completed", "failed", "rejected"]);
const DOC_POLL_MS = 3000;
const MAYURA_LANGS = ["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"];

// The Sarvam connection to use where none is picked by hand (speech to text,
// "Read with Sarvam"): the first one with a key.
export const sarvamConnection = () => getSettings().connections.find((c) => c.type === "sarvam" && c.apiKey) || null;

const baseOf = (conn) => (conn.baseUrl || "https://api.sarvam.ai").replace(/\/$/, "");

// What went wrong, in words the reader can act on.
function sarvamError(e, conn, what) {
  if (e?.name === "AbortError") return e;
  const status = e?.statusCode;
  // A request that never got a response: usually CORS or a network block.
  if (!status && /fetch|network/i.test(String(e?.message))) {
    return new Error(`Couldn't reach ${what} (${new URL(baseOf(conn)).host}). It may be blocked by CORS or the network. The base URL in Settings → AI providers can point to your own proxy.`);
  }
  if (!status) return e;
  const fail = (m) => Object.assign(new Error(m), { status });
  if (status === 401 || status === 403) return Object.assign(new Error("Sarvam refused the API key. Check it in Settings → AI providers."), { status: 401 });
  if (status === 402) return fail("Your Sarvam account has no credits left. Add credits at indus.sarvam.ai.");
  if (status === 429) return fail("Sarvam is busy (rate limit). Try again in a minute.");
  const b = e.body || {};
  const msg = b.error?.message || b.message || b.detail || b.title;
  return fail(`${what}: ${typeof msg === "string" && msg ? msg : `HTTP ${status}`}`);
}

// The endpoints the SDK has no method for (embeddings, the list of models).
async function sarvamJson(conn, path, body) {
  const res = await fetch(`${baseOf(conn)}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "api-subscription-key": conn.apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { statusCode: res.status, body: json });
  return json;
}

// Chat models this key can use: [{ id, label }]. Throws with statusCode when refused.
export async function listSarvamChatModels(conn) {
  const body = await sarvamJson(conn, "/v2/models");
  return (body.data || []).map((m) => ({ id: m.id, label: m.display_name && m.display_name !== m.id ? `${m.display_name} · ${m.id}` : m.id }));
}

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const stop = () => (clearTimeout(tm), reject(new DOMException("Stopped", "AbortError")));
    const tm = setTimeout(() => (signal?.removeEventListener("abort", stop), resolve()), ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });

export function createSarvamProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add your Sarvam API key in Settings → AI providers (“${conn.name}”).`);
  const client = new SarvamAIClient({
    apiSubscriptionKey: conn.apiKey,
    ...(conn.baseUrl ? { baseUrl: conn.baseUrl } : {}),
  });
  const call = async (fn, what = "Sarvam") => {
    try {
      return await fn();
    } catch (e) {
      throw sarvamError(e, conn, what);
    }
  };

  const provider = {
    limits: { translate: 1900, tts: 2400 },
    ttsLangs: SARVAM_TTS_LANGS, // other languages are read with the device's voice
    sttLangs: STT_LANGS,

    async chat({ messages, model = "sarvam-105b", json = false, maxTokens = 4096 }) {
      const req = { model, messages, max_tokens: maxTokens };
      if (json) req.response_format = { type: "json_object" };
      if (model !== "sarvam-105b-conversations" && model !== "kimi-k3.1-pro") req.reasoning_effort = "low";
      const res = await call(() => client.chat.completionsV2(req));
      return stripThinking(res.choices?.[0]?.message?.content ?? "");
    },

    async translate({ text, source, target, model = "sarvam-translate:v1" }) {
      // Sarvam's translation models cover English and the Indian languages;
      // anything else is translated by its chat model.
      if (!SARVAM_TEXT_LANGS.includes(target) || !(source === "auto" || SARVAM_TEXT_LANGS.includes(source))) {
        const from = source === "auto" ? "" : ` from ${langName(source)}`;
        return (
          await provider.chat({
            messages: [
              { role: "system", content: `Translate the user's text${from} into ${langName(target)}. Keep the meaning, names, numbers and paragraph breaks. Reply with the translation only.` },
              { role: "user", content: text },
            ],
          })
        ).trim();
      }
      let useModel = model;
      if (source === "auto" || (useModel === "mayura:v1" && !(MAYURA_LANGS.includes(target) && MAYURA_LANGS.includes(source)))) {
        useModel = source === "auto" ? "mayura:v1" : "sarvam-translate:v1";
      }
      if (useModel === "sarvam-translate:v1" && source === "auto") source = "en-IN";
      const res = await call(() => client.text.translate({ input: text, source_language_code: source, target_language_code: target, model: useModel }));
      return res.translated_text;
    },

    async tts({ text, lang, voice = "shubh", model = "bulbul:v3" }) {
      if (!SARVAM_TTS_LANGS.includes(lang)) {
        throw new Error(`Sarvam voice supports ${SARVAM_TTS_LANGS.join(", ")}. Pick one of those, or route Read aloud to another provider.`);
      }
      const res = await call(() => client.textToSpeech.convert({ text, language_code: lang, speaker: voice, model }));
      return clipFromBlob(base64ToBlob(res.audios[0], "audio/wav"));
    },

    // Speech to text (saaras): English and 22 Indian languages. lang "unknown" detects it.
    async stt({ blob, lang = "unknown", model = "saaras:v4" }) {
      // Sarvam takes plain types ("audio/webm"), not ones with parameters
      // ("audio/webm;codecs=opus", which is what browsers record).
      const base = (blob.type || "").split(";")[0].trim().toLowerCase();
      const TYPES = { "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "video/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/flac": "flac" };
      const ext = TYPES[base] || "webm";
      const type = base === "video/mp4" ? "audio/mp4" : base === "video/webm" ? "audio/webm" : TYPES[base] ? base : "audio/webm";
      const file = new File([blob], `speech.${ext}`, { type });
      const res = await call(() => client.speechToText.transcribe({ file, model, mode: "transcribe", language_code: STT_LANGS.includes(lang) ? lang : "unknown" }));
      return { text: (res.transcript || "").trim(), lang: res.language_code || lang };
    },

    // Document AI (Parse, on Sarvam Vision): read a file of up to DOC_PAGES_PER_JOB
    // pages. Returns { pages: [{ page_num, status, blocks }] } or { error }.
    async readDocument({ file, language, model, signal }) {
      const what = "Sarvam Document AI";
      // Scans are big: the SDK's own limit (60 s) would cut off uploads on slow connections.
      const opts = { abortSignal: signal, timeoutInSeconds: 600, maxRetries: 4 };
      const code = language === "or-IN" ? "od-IN" : language;
      const req = { file: [file], output_format: "md" };
      if (SARVAM_TEXT_LANGS.includes(code)) req.language = code;
      if (model && model !== SARVAM_OCR_MODELS[0]) req.model = model; // left out = the default
      const job = await call(() => client.docAi.parse(req, opts), what);
      let status = job.status;
      while (!DOC_DONE.has(status)) {
        await wait(DOC_POLL_MS, signal);
        status = (await call(() => client.docAi.getStatus(job.job_id, undefined, opts), what)).status;
      }
      const results = () => call(() => client.docAi.getResults(job.job_id, undefined, opts), what);
      if (status === "failed" || status === "rejected") {
        const err = (await results().catch(() => null))?.documents?.[0]?.error;
        const why = err?.message || err;
        return { error: `${what}: ${typeof why === "string" ? why : status}` };
      }
      return { pages: (await results()).documents?.[0]?.pages || [] };
    },

    async embed({ texts, model = SARVAM_EMBED_MODEL }) {
      const body = await call(() => sarvamJson(conn, "/v2/embeddings", { model, input: texts }), "Sarvam embeddings");
      return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    },
  };
  return provider;
}
