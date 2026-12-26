// Embeddings: turn text into vectors so passages can be found by meaning.
// Settings → Search picks the source (a connection id, or "off"):
//   sarvam             EmbeddingGemma 2 on Sarvam (POST /v2/embeddings): the default,
//                      100+ languages including the Indian ones, ₹2 per 1M tokens
//   openai-compatible  any service with an OpenAI-style /embeddings endpoint
//   huggingface        a sentence-embedding model on Hugging Face
// The text of what is indexed is sent to that service.
import OpenAI from "openai";
import { getSettings } from "../config.js";

export const DEFAULT_MODELS = {
  sarvam: "embeddinggemma-2",
  "openai-compatible": "text-embedding-3-small",
  huggingface: "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
};
const BATCH = { sarvam: 64, "openai-compatible": 64, huggingface: 32 };
// EmbeddingGemma is trained with a prompt that says what each text is for; the
// API doesn't add it.
const GEMMA = { query: "task: search result | query: ", passage: "title: none | text: " };
// Approximate price per 1M tokens, shown before indexing (rupees for Sarvam).
export const PRICE = { "embeddinggemma-2": "₹2" };

// Connections that can make embeddings.
export const embedConnections = () => getSettings().connections.filter((c) => DEFAULT_MODELS[c.type]);

// The configured embedder, or null when meaning search is off or has no key.
export function embedder() {
  const s = getSettings().search;
  if (!s?.meaning || s.meaning === "off") return null;
  const conn = getSettings().connections.find((c) => c.id === s.meaning);
  if (!conn || !DEFAULT_MODELS[conn.type]) return null;
  const local = /localhost|127\.0\.0\.1/.test(conn.baseUrl || "");
  if (!conn.apiKey && !local) return null;
  const model = s.model || DEFAULT_MODELS[conn.type];
  const run = conn.type === "huggingface" ? hfEmbed(conn, model) : conn.type === "sarvam" ? sarvamEmbed(conn, model) : openaiEmbed(conn, model);
  const prefix = /embeddinggemma/i.test(model) ? GEMMA : { query: "", passage: "" };
  return {
    id: `${conn.type}:${conn.type === "sarvam" ? "" : conn.baseUrl || ""}:${model}`,
    name: conn.name,
    type: conn.type,
    model,
    batch: BATCH[conn.type],
    price: PRICE[model] || "",
    embed: (texts, kind = "passage") => run(texts.map((t) => prefix[kind] + t)),
  };
}

// ---------- services ----------
function sarvamEmbed(conn, model) {
  return async (texts) => {
    const res = await fetch("https://api.sarvam.ai/v2/embeddings", {
      method: "POST",
      headers: { "api-subscription-key": conn.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: texts }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error?.message || body?.message || `HTTP ${res.status}`;
      throw new Error(res.status === 403 ? "Sarvam refused the API key. Check it in Settings → AI providers." : res.status === 429 ? "Sarvam is busy (rate limit). Try again in a minute." : `Sarvam embeddings: ${msg}`);
    }
    return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  };
}

function openaiEmbed(conn, model) {
  const client = new OpenAI({ apiKey: conn.apiKey || "ollama", baseURL: conn.baseUrl || undefined, dangerouslyAllowBrowser: true });
  return async (texts) => {
    const res = await client.embeddings.create({ model, input: texts });
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  };
}

function hfEmbed(conn, model) {
  const base = (conn.baseUrl || "https://router.huggingface.co/hf-inference/models").replace(/\/$/, "");
  return async (texts) => {
    const res = await fetch(`${base}/${model}/pipeline/feature-extraction`, {
      method: "POST",
      headers: { Authorization: `Bearer ${conn.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ inputs: texts }),
    });
    if (!res.ok) throw new Error(`Hugging Face: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const out = await res.json();
    // Sentence models return one vector per text; token-level output is averaged.
    return out.map((v) => (Array.isArray(v[0]) ? mean(v) : v)).map(normalize);
  };
}

const mean = (rows) => rows[0].map((_, i) => rows.reduce((s, r) => s + r[i], 0) / rows.length);
export function normalize(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}
