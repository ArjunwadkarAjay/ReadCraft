// One Sarvam chat completion. Run: npm run hello
// The key is read from the environment (loaded from .env by `node --env-file`).
import { SarvamAIClient } from "sarvamai";

const apiSubscriptionKey = process.env.SARVAM_API_KEY;
if (!apiSubscriptionKey) {
  console.error("SARVAM_API_KEY is not set. Paste your key into .env and try again.");
  process.exit(1);
}

const client = new SarvamAIClient({ apiSubscriptionKey });

const response = await client.chat.completions({
  model: "sarvam-105b", // the only model served by /v1/chat/completions (besides sarvam-105b-conversations)
  messages: [{ role: "user", content: "Say hello in Hindi and English, in one short line." }],
});

console.log(response.choices[0].message.content);
