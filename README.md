# ReadCraft

An AI-first reader for books and papers, built for the Sarvam AI hackathon reading track.
It's a static web app (no server), so you can host `dist/` on GitHub Pages or any static host.
It works on desktop, tablets and phones, and is designed so a desktop (Electron) build can be added later.

## What it does

- **Read PDFs** with [pdf.js](https://github.com/mozilla/pdf.js), with highlight and selection overlays. Open them from your device, a URL, a public GitHub repo or Google Drive.
- **Explain**: rewrite a selection or a whole page at your level (like I'm 10, simple, student, expert), in your language.
- **Translate** into 22 Indian languages (Sarvam Translate). Page translations are saved.
- **Listen**: read aloud in 11 Indian languages (Sarvam Bulbul), with a live audio visualiser and a transcript that follows along. It can translate first and keep going page by page.
- **Ask** about the current page and your notes.
- **Notes (knowledge base)**: highlights, notes, explanations, translations, answers and summaries, with a notes-per-page map. Export as Markdown or JSON, or use **Copy for AI** to paste it into any AI chat.
- **Story**: turn pages into a short visual story in a chosen style (comic, Panchatantra fable, manga…), played as an animated storyboard with narration. Images come from any image provider you connect.

## The library: the `readcraft/` folder

Everything lives in one app folder with four sections, matching the app's features:

```
readcraft/
  library/        your books and papers (make sub-folders, e.g. Papers/, Exam prep/)
  knowledge/      notes per book
  translations/   saved page translations
  stories/        visual stories
  library.json    folder structure and placements
```

Make folders inside any section and move items with drag and drop (desktop) or the **⋯ → Move to** menu (everywhere).
Syncing to GitHub or Google Drive mirrors this same tree.

## Storage and backups

- **Default: this browser (IndexedDB).** Nothing to set up; it works offline and needs no account.
  The top bar shows **Local** so it's clear where data lives.
  **Settings → Storage & data** shows usage, can ask the browser to keep the data persistent, and offers **Export backup / Import backup** (a single JSON file; API keys are never included) plus **Delete all local data**.
  An import can replace everything or merge into the current library.
- **GitHub**: set `owner/repo` and a folder. Public repos can be read without a token. To sync, add a fine-grained token with *Contents: read & write* on that repo; each sync is one commit, and an unchanged library makes no commit.
- **Google Drive**: a browser API key opens files and folders shared as "Anyone with the link". To sync, add an OAuth client ID (scope `drive.file`).
- **Desktop (later)**: the storage layer is a small backend contract, so an Electron build can store the library as real files instead of IndexedDB. See [`docs/desktop.md`](docs/desktop.md).

## Providers are swappable

Features only call `ai.chat / ai.translate / ai.speak / ai.image` (`src/providers/index.js`).
**Settings → AI providers** holds the connections; **Settings → Features** picks which provider and model serves each feature.

| Connection type | SDK | Capabilities |
|---|---|---|
| Sarvam AI (default) | `sarvamai` | chat (`sarvam-105b` and open-weight models), translate, text-to-speech |
| OpenAI-compatible | `openai` (open source) | chat, translate (via LLM), text-to-speech, images: OpenAI, OpenRouter, Groq, Ollama, HF router… |
| Hugging Face | fetch | images |
| Browser | Web Speech API | text-to-speech (free) |

To add a provider, create a file in `src/providers/` and register it in `FACTORIES`.
Non-secret defaults can be set at build time with `VITE_*` variables (see `.env.example`).

**Keys:** users bring their own keys. They're stored only on the device and sent only to the provider they belong to. Never put keys in `VITE_*` variables, because those get baked into the public bundle.

## Look and feel

- **Light, dark or system** theme, switchable from the top bar.
- **Theme colours**: six primary/secondary pairs or your own two colours.
- **Corners**: sharp, soft, rounded or pill, applied to buttons, cards and fields.
- **Interface language**: English and Hindi are built in. Any other Indian language can be generated once with your AI provider (**Settings → Appearance → Generate with AI**) and is then saved on the device. Urdu, Kashmiri and Sindhi switch the layout to right-to-left.
- **Phones and tablets**: on phones and portrait tablets the page fills the screen and the tools open as a bottom sheet from a labelled tab bar (drag the sheet down to close, up to expand). Selecting text with a long-press brings up the action bar. Dialogs and menus open as bottom sheets, and the library has a section switcher in place of the sidebar.
- Motion respects the system's *reduce motion* setting.

## Develop

```bash
npm install
npm run dev        # local dev server
npm run build      # static site in dist/
npm run hello      # one Sarvam chat call from Node, using SARVAM_API_KEY in .env
npm run desktop    # open the app in Electron
npm run desktop:build  # desktop installers for this OS, in release/
```

The site has two pages: `index.html` is the intro page and `app/index.html` is the reader app (React).

## Desktop app

The same app runs as a desktop app for Windows, macOS and Linux, keeping the library as
files in `Documents/ReadCraft/`. Download installers from Releases, or build them with
the manual **Build desktop app** workflow. See [docs/desktop.md](docs/desktop.md).

## Browser agents (WebMCP)

In browsers with [WebMCP](https://developer.chrome.com/docs/ai/webmcp), the app offers
its actions to the browser's AI agent as tools: list and open books, go to a page, read
page text, explain, translate, read aloud, ask questions, add and list notes, summarise,
and make stories. Book tools are offered only while a book is open, and nothing that
deletes data is exposed. See `src/app/AgentTools.jsx`.

## Agent skills in the repo

`.claude/skills/` holds the skills Claude Code uses when working on this repo: Chrome's
*Modern Web Guidance* (UI components, accessibility, WebMCP; Apache-2.0) and
`readcraft-ui`, this project's own UI, tooltip and WebMCP conventions.

## Deploy to GitHub Pages

`.github/workflows/deploy-pages.yml` builds the site and publishes `dist/` to GitHub Pages. It has no schedule. It runs only when:

- commits land on `main` (for example when you merge `dev` into `main`), or
- you start it by hand from **Actions → Deploy to GitHub Pages → Run workflow** (only runs from `main`).

One-time setup: in the repo go to **Settings → Pages** and set **Source** to **GitHub Actions**.
The workflow also tries to turn Pages on itself; if the first run fails at *configure-pages*
with "Not Found", Pages is still off: do the setup above and re-run.
The site is then served at `https://<owner>.github.io/ReadCraft/`, with the app at `/ReadCraft/app/`.

Code map: `src/app/` (React UI, state, actions, WebMCP tools), `src/providers/` (AI), `src/storage/` (IndexedDB, GitHub, Drive, backups), `src/features/` (prompts, notes, library tree), `src/reader/` (pdf.js viewer), `src/ui/` (theme, icons, tooltips, DOM and markdown helpers), `src/i18n/` (UI strings), `src/landing/` (intro page), `electron/` (desktop shell).
