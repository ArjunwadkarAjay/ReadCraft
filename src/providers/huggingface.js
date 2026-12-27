import { InferenceClient } from "@huggingface/inference";
import { blobToDataUrl } from "./util.js";

// Hugging Face text-to-image through the official client. The old hf-inference endpoint
// has retired the models the app used (it returns 410 "deprecated"), so each model is sent
// to a provider that hosts it live. fal-ai hosts FLUX.1-schnell, the default.
const PROVIDER_FOR = { "black-forest-labs/FLUX.1-schnell": "fal-ai", "black-forest-labs/FLUX.1-dev": "fal-ai", "Qwen/Qwen-Image": "fal-ai" };
const DEFAULT_MODEL = "black-forest-labs/FLUX.1-schnell";

export function createHuggingFaceProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add a Hugging Face token for “${conn.name}” in Settings → Connections.`);
  const client = new InferenceClient(conn.apiKey);
  return {
    limits: {},
    async image({ prompt, model = DEFAULT_MODEL }) {
      const chosen = model || DEFAULT_MODEL;
      const blob = await client.textToImage({ model: chosen, inputs: prompt, provider: PROVIDER_FOR[chosen] || "fal-ai" });
      return blobToDataUrl(blob);
    },
  };
}
