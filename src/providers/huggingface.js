import { blobToDataUrl } from "./util.js";

// Hugging Face Inference text-to-image (e.g. black-forest-labs/FLUX.1-schnell).
export function createHuggingFaceProvider(conn) {
  if (!conn.apiKey) throw new Error(`Add a Hugging Face token for “${conn.name}” in Settings → Connections.`);
  const base = (conn.baseUrl || "https://router.huggingface.co/hf-inference/models").replace(/\/$/, "");
  return {
    limits: {},
    async image({ prompt, model = "black-forest-labs/FLUX.1-schnell" }) {
      const res = await fetch(`${base}/${model}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${conn.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ inputs: prompt }),
      });
      if (!res.ok) throw new Error(`Hugging Face: ${res.status} ${await res.text()}`);
      return blobToDataUrl(await res.blob());
    },
  };
}
