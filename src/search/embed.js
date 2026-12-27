// Embeddings: turn text into vectors so passages can be found by meaning.
// Settings → Search picks the source (a connection id, or "off"):
//   sarvam             EmbeddingGemma 2 on Sarvam (POST /v2/embeddings): the default,
//                      100+ languages including the Indian ones, ₹2 per 1M tokens
//   openai-compatible  any service with an OpenAI-style /embeddings endpoint
//   huggingface        a sentence-embedding model on Hugging Face
// The text of what is indexed is sent to that service (each one's embed() in src/providers).
import { getSettings } from "../config.js";
import { providerFor } from "../providers/index.js";
import { hasKey } from "../providers/models.js";
import { SARVAM_EMBED_MODEL } from "../providers/sarvam.js";

export const DEFAULT_MODELS = {
  sarvam: SARVAM_EMBED_MODEL,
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
  if (!hasKey(conn)) return null;
  const model = s.model || DEFAULT_MODELS[conn.type];
  const prefix = /embeddinggemma/i.test(model) ? GEMMA : { query: "", passage: "" };
  return {
    id: `${conn.type}:${conn.type === "sarvam" ? "" : conn.baseUrl || ""}:${model}`,
    name: conn.name,
    type: conn.type,
    model,
    batch: BATCH[conn.type],
    price: PRICE[model] || "",
    embed: (texts, kind = "passage") => providerFor(conn).embed({ texts: texts.map((t) => prefix[kind] + t), model }),
  };
}
