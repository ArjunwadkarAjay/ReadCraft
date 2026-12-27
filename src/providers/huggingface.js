import { InferenceClient } from "@huggingface/inference";
import { blobToDataUrl, normalize } from "./util.js";

// Hugging Face text-to-image through the official client. The old hf-inference endpoint
// has retired the models the app used (it returns 410 "deprecated"), so each model is sent
// to a provider that hosts it live: fal-ai for the ones known here, else whichever
// Hugging Face lists for the model.
const PROVIDER_FOR = { "black-forest-labs/FLUX.1-schnell": "fal-ai", "black-forest-labs/FLUX.1-dev": "fal-ai", "Qwen/Qwen-Image": "fal-ai" };
const DEFAULT_MODEL = "black-forest-labs/FLUX.1-schnell";

export function createHuggingFaceProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add a Hugging Face token for “${conn.name}” in Settings → AI providers.`);
  const client = new InferenceClient(conn.apiKey);
  return {
    limits: {},
    async image({ prompt, model = DEFAULT_MODEL }) {
      const chosen = model || DEFAULT_MODEL;
      const blob = await client.textToImage({ model: chosen, inputs: prompt, provider: PROVIDER_FOR[chosen] || "auto" }).catch((e) => {
        // The status tells the app whether another model could help.
        const status = e.httpResponse?.status;
        if (status === 402) throw Object.assign(new Error("Your free Hugging Face credits are used up."), { status });
        throw status ? Object.assign(e, { status }) : e;
      });
      return blobToDataUrl(blob);
    },

    // Sentence embeddings, which hf-inference still hosts.
    async embed({ texts, model }) {
      const base = (conn.baseUrl || "https://router.huggingface.co/hf-inference/models").replace(/\/$/, "");
      const res = await fetch(`${base}/${model}/pipeline/feature-extraction`, {
        method: "POST",
        headers: { Authorization: `Bearer ${conn.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ inputs: texts }),
      });
      if (!res.ok) throw new Error(`Hugging Face: ${res.status} ${(await res.text()).slice(0, 200)}`);
      const out = await res.json();
      // Sentence models return one vector per text; token-level output is averaged.
      return out.map((v) => (Array.isArray(v[0]) ? mean(v) : v)).map(normalize);
    },
  };
}

const mean = (rows) => rows[0].map((_, i) => rows.reduce((s, r) => s + r[i], 0) / rows.length);
