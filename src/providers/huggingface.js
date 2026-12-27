// Hugging Face text-to-image through the official client, which routes each model to a
// provider that hosts it live (see models.js). The old hf-inference endpoint has retired these models.
import { InferenceClient } from "@huggingface/inference";
import { defaultModel, modelsFor } from "./models.js";

export function createHuggingFaceProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add a Hugging Face token for “${conn.name}” in Settings → Connections.`);
  const client = new InferenceClient(conn.apiKey);

  return {
    limits: {},
    async image({ prompt, model }) {
      const chosen = model || defaultModel("huggingface", "image");
      const provider = modelsFor("huggingface", "image").find((m) => m.id === chosen)?.provider || "fal-ai";
      const blob = await client.textToImage({ model: chosen, inputs: prompt, provider });
      return URL.createObjectURL(blob);
    },
  };
}
