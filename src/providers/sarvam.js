// Sarvam AI via the official `sarvamai` SDK.
import { SarvamAIClient } from "sarvamai";
import { langName } from "../config.js";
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
const MAYURA_LANGS = ["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"];

export function createSarvamProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add your Sarvam API key in Settings → Connections (“${conn.name}”).`);
  const client = new SarvamAIClient({
    apiSubscriptionKey: conn.apiKey,
    ...(conn.baseUrl ? { baseUrl: conn.baseUrl } : {}),
  });

  const provider = {
    limits: { translate: 1900, tts: 2400 },
    ttsLangs: SARVAM_TTS_LANGS, // other languages are read with the device's voice
    sttLangs: STT_LANGS,

    async chat({ messages, model = "sarvam-105b", json = false, maxTokens = 4096 }) {
      const req = { model, messages, max_tokens: maxTokens };
      if (json) req.response_format = { type: "json_object" };
      if (model !== "sarvam-105b-conversations" && model !== "kimi-k3.1-pro") req.reasoning_effort = "low";
      const res = await client.chat.completionsV2(req);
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
      const res = await client.text.translate({
        input: text,
        source_language_code: source,
        target_language_code: target,
        model: useModel,
      });
      return res.translated_text;
    },

    async tts({ text, lang, voice = "shubh", model = "bulbul:v3" }) {
      if (!SARVAM_TTS_LANGS.includes(lang)) {
        throw new Error(`Sarvam voice supports ${SARVAM_TTS_LANGS.join(", ")}. Pick one of those, or route Read aloud to another provider.`);
      }
      const res = await client.textToSpeech.convert({ text, language_code: lang, speaker: voice, model });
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
      const res = await client.speechToText.transcribe({ file, model, mode: "transcribe", language_code: STT_LANGS.includes(lang) ? lang : "unknown" });
      return { text: (res.transcript || "").trim(), lang: res.language_code || lang };
    },
  };
  return provider;
}
