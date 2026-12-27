// Model catalogue shown in Settings → Features. One place decides what the app offers.
//
// status:
//   "supported"  – the provider's SDK types or its live model catalogue list it, and the
//                  app calls it through that SDK. Shown with a Supported tag.
//   "unverified" – offered by the provider, but not checked against a live key in this app.
//                  Shown with a Not verified tag.
// Models that a provider has retired (for example FLUX on the hf-inference provider, which
// returns 410 "deprecated") are left out entirely.
//
// The first "supported" entry of each feature is its default.

export const STATUS_LABEL = {
  supported: "Supported",
  unverified: "Not verified",
};

export const CATALOG = {
  sarvam: {
    chat: [
      { id: "sarvam-105b", status: "supported", note: "Sarvam flagship" },
      { id: "sarvam-105b-conversations", status: "supported", note: "Conversational variant" },
    ],
    translate: [
      { id: "sarvam-translate:v1", status: "supported", note: "22 languages" },
      { id: "mayura:v1", status: "supported", note: "Listed Indian languages" },
    ],
    tts: [
      { id: "bulbul:v3", status: "supported", note: "11 languages" },
      { id: "bulbul:v4-flash", status: "supported", note: "Faster, 11 languages" },
    ],
  },
  "openai-compatible": {
    chat: [
      { id: "openai/gpt-4o-mini", status: "unverified" },
      { id: "meta-llama/llama-3.3-70b-instruct", status: "unverified" },
    ],
    translate: [{ id: "openai/gpt-4o-mini", status: "unverified" }],
    tts: [
      { id: "gpt-4o-mini-tts", status: "unverified" },
      { id: "tts-1", status: "unverified" },
    ],
    image: [
      { id: "gpt-image-1", status: "unverified" },
      { id: "dall-e-3", status: "unverified" },
    ],
  },
  huggingface: {
    // Text-to-image models that the Hugging Face catalogue lists as live on the fal-ai provider.
    image: [
      { id: "black-forest-labs/FLUX.1-schnell", status: "supported", provider: "fal-ai", note: "Fast" },
      { id: "black-forest-labs/FLUX.1-dev", status: "supported", provider: "fal-ai", note: "Higher quality" },
      { id: "Qwen/Qwen-Image", status: "supported", provider: "fal-ai", note: "Good text rendering" },
    ],
  },
  browser: {},
};

// Options for a connection type and feature, in display order.
export const modelsFor = (type, cap) => CATALOG[type]?.[cap] || [];

// Default model for a connection type and feature: the first supported entry, else the first entry.
export function defaultModel(type, cap) {
  const list = modelsFor(type, cap);
  return (list.find((m) => m.status === "supported") || list[0])?.id || "";
}

// Closed catalogues (the app knows exactly which models work) fall back to their default
// when a saved model is no longer in the list. Open ones (any OpenAI-compatible model ID) keep it.
export const CLOSED_CATALOG_TYPES = ["sarvam", "huggingface"];

export const statusOf = (type, cap, id) => modelsFor(type, cap).find((m) => m.id === id)?.status || null;
