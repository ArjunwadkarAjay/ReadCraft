// Checking a connection and finding its models, for Settings → Features.
// One request per connection (and key) a session: listing models also tells
// whether the key works. Never sent without a key the person entered.
import { CONNECTION_TYPES } from "../config.js";
import { SARVAM_TRANSLATE_MODELS, SARVAM_TTS_MODELS } from "./sarvam.js";

// A connection can be used once it has what it needs: a key, and an address
// for OpenAI-compatible services.
export function usable(conn) {
  if (!conn) return false;
  const type = CONNECTION_TYPES[conn.type];
  if (!type?.needsKey) return true;
  if (!conn.apiKey?.trim()) return false;
  return conn.type !== "openai-compatible" || Boolean(conn.baseUrl?.trim());
}

const cache = new Map();
const keyOf = (c) => `${c.id}|${c.type}|${c.baseUrl || ""}|${c.apiKey?.length}:${c.apiKey?.slice(-4)}`;

// → { ok: true, models: { chat: [{ id, label }], ... } } or { ok: false, reason: "key" | "network" | "http", status }
export function checkConnection(conn, { fresh = false } = {}) {
  const k = keyOf(conn);
  if (!fresh && cache.has(k)) return cache.get(k);
  const p = probe(conn).catch((e) => ({ ok: false, reason: e.reason || "network", status: e.status }));
  cache.set(k, p);
  // A failed check is tried again next time.
  p.then((r) => !r.ok && cache.delete(k));
  return p;
}

async function getJson(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw Object.assign(new Error("network"), { reason: "network" });
  }
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error("key"), { reason: "key", status: res.status });
  if (!res.ok) throw Object.assign(new Error("http"), { reason: "http", status: res.status });
  return res.json();
}

const one = (ids) => ids.map((id) => ({ id, label: id }));

async function probe(conn) {
  switch (conn.type) {
    case "sarvam": {
      const base = (conn.baseUrl || "https://api.sarvam.ai").replace(/\/$/, "");
      const body = await getJson(`${base}/v2/models`, { "api-subscription-key": conn.apiKey });
      const chat = (body.data || []).map((m) => ({ id: m.id, label: m.display_name && m.display_name !== m.id ? `${m.display_name} · ${m.id}` : m.id }));
      // Translation and voice models have no list to ask for: these are Sarvam's published ones.
      return { ok: true, models: { chat, translate: one(SARVAM_TRANSLATE_MODELS), tts: one(SARVAM_TTS_MODELS) } };
    }
    case "openai-compatible": {
      const base = conn.baseUrl.trim().replace(/\/$/, "");
      const body = await getJson(`${base}/models`, { Authorization: `Bearer ${conn.apiKey}` });
      const list = body.data || body.models || [];
      const out = { chat: [], translate: [], tts: [], image: [] };
      for (const m of list) {
        const id = m.id || m.name;
        if (!id) continue;
        const item = { id, label: m.name && m.name !== id ? `${m.name} · ${id}` : id };
        const outMods = m.architecture?.output_modalities; // OpenRouter says what each model makes
        const kind = outMods
          ? outMods.includes("image") ? "image" : outMods.includes("audio") ? "tts" : outMods.includes("text") ? "text" : null
          : /tts|speech/i.test(id) ? "tts" : /dall-e|image|flux|diffusion/i.test(id) ? "image" : /embed|whisper|moderation|rerank|transcribe/i.test(id) ? null : "text";
        if (kind === "text") out.chat.push(item), out.translate.push(item);
        else if (kind) out[kind].push(item);
      }
      for (const k of Object.keys(out)) out[k].sort((a, b) => a.id.localeCompare(b.id));
      return { ok: true, models: out };
    }
    case "huggingface": {
      await getJson("https://huggingface.co/api/whoami-v2", { Authorization: `Bearer ${conn.apiKey}` });
      return { ok: true, models: {} };
    }
    case "browser": {
      const voices = globalThis.speechSynthesis?.getVoices?.() || [];
      return { ok: true, models: {}, voices: voices.map((v) => v.name) };
    }
    default:
      return { ok: true, models: {} };
  }
}
