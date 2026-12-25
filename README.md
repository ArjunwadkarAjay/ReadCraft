# ReadCraft

An AI-first reader for books and papers, built for the Sarvam AI hackathon reading track.
It's a static web app (no server), so you can host `dist/` on GitHub Pages or any static host.

## What it does

- **Read PDFs** with [pdf.js](https://github.com/mozilla/pdf.js). Open them from your computer, a URL, a public GitHub repo or Google Drive.
- **Explain**: rewrite a selection or a whole page at your level (like I'm 10, simple, student, expert), in your language.
- **Translate** into 22 Indian languages (Sarvam Translate) and keep each translation per page.
- **Listen**: read aloud in 11 Indian languages (Sarvam Bulbul). It can translate first and then keep going page by page.
- **Ask** about the current page and your notes.
- **Knowledge base**: highlights, notes, explanations, translations, answers and summaries. Export it as Markdown or JSON, or use **Copy for AI** to paste it into any AI chat. You can sync it to GitHub or save it to Google Drive.
- **Story**: turn pages into a short illustrated visual story, with images from any image provider you connect.

## Providers are swappable

Features only call `ai.chat / ai.translate / ai.speak / ai.image` (`src/providers/index.js`).
**Settings → Routing** picks which connection serves each feature:

| Connection type | SDK | Capabilities |
|---|---|---|
| Sarvam AI (default) | `sarvamai` | chat (`sarvam-105b` and open-weight models), translate, text-to-speech |
| OpenAI-compatible | `openai` (open source) | chat, translate (via LLM), text-to-speech, images: OpenAI, OpenRouter, Groq, Ollama, HF router… |
| Hugging Face | fetch | images |
| Browser | Web Speech API | text-to-speech (free) |

To add a provider, create a file in `src/providers/` and register it in `FACTORIES`.
Non-secret defaults can be set at build time with `VITE_*` variables (see `.env.example`).

**Keys:** users bring their own keys. They're stored in the browser's localStorage and sent only to the provider they belong to. Never put keys in `VITE_*` variables, because those get baked into the public bundle.

## Develop

```bash
npm install
npm run dev        # local dev server
npm run build      # static site in dist/
npm run hello      # one Sarvam chat call from Node, using SARVAM_API_KEY in .env
```

## Storage

- **GitHub**: set `owner/repo` in Settings → Storage. Public repos can be read without a token. To save knowledge (`readcraft/<book>/knowledge.md|json`) or upload PDFs, add a fine-grained token with *Contents: read & write* on that repo.
- **Google Drive**: a browser API key opens files and folders shared as "Anyone with the link". To save, add an OAuth client ID (scope `drive.file`).
- Everything is also cached locally in IndexedDB.
