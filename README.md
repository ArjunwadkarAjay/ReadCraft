# ReadCraft

**Try it:** [arjunwadkarajay.github.io/ReadCraft](https://arjunwadkarajay.github.io/ReadCraft/) · open the app directly at [/ReadCraft/app/](https://arjunwadkarajay.github.io/ReadCraft/app/)

**Desktop app (newest build):** [Windows](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-win-x64.exe) · [macOS Apple silicon](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-mac-arm64.dmg) · [macOS Intel](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-mac-x64.dmg) · [Linux AppImage](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-linux-x86_64.AppImage) · [Debian/Ubuntu .deb](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-linux-amd64.deb)

An AI-first reader for books and papers, built for the Sarvam AI hackathon reading track.
It's a static web app (no server), so you can host `dist/` on GitHub Pages or any static host.
It works on desktop, tablets and phones, in the browser or as a desktop app.

## What it does

- **Read PDFs** with [pdf.js](https://github.com/mozilla/pdf.js), with highlight and selection overlays. Open them from your device, a URL, a GitHub repo or your Google Drive.
- **Explain**: rewrite a selection or a whole page at your level (like I'm 10, simple, student, expert), in your language.
- **Translate** into English and 22 Indian languages (Sarvam Translate), and about 30 more languages (French, Spanish, Arabic, Chinese, Japanese…) through the Sarvam chat model. Page translations are saved.
- **Listen**: read aloud in 11 Indian languages (Sarvam Bulbul), other languages with the device's own voice, with a live audio visualiser and a transcript that follows along. It can translate first and keep going page by page.
- **Ask** about the current page and your notes.
- **Notes (knowledge base)**: highlights, notes, explanations, translations, answers and summaries, with a notes-per-page map. Export as Markdown or JSON, or use **Copy for AI** to paste it into any AI chat.
- **Story**: turn pages into a short visual story in a chosen style (comic, Panchatantra fable, manga…), played as an animated storyboard with narration. Images come from any image provider you connect.

## The library: the `readcraft/` folder

Everything lives in one app folder with four sections, matching the app's features:

```
readcraft/
  library/        your books and papers, in your folders (e.g. Papers/, Exam prep/)
  knowledge/      notes and summaries per book, as Markdown
  translations/   saved page translations, as Markdown
  stories/        visual stories: story.md plus the panel pictures
  .readcraft/     app data (folder layout, per-book data) so other devices can restore it
```

Make folders inside any section and move items with drag and drop (desktop) or the **⋯ → Move to** menu (everywhere).

## Storage: this device, Google Drive or GitHub

- **Always: this device.** The library is kept in the browser (IndexedDB) or, in the desktop app, as files on the computer. It works offline and needs no account.
  **Settings → Storage & data** shows usage, can ask the browser to keep the data persistent, and offers **Export backup / Import backup** (API keys are never included) plus **Delete all local data**.
- **Connect Google Drive or GitHub** (Settings → Storage & data) by signing in. No keys to copy:
  - **Google Drive**: *Sign in with Google*. ReadCraft makes a `readcraft` folder in your Drive and keeps the tree above in it, so you can browse it in Drive too. It asks only for the `drive.file` permission: it sees that folder and files you pick, never the rest of your Drive. **Add → Drive → Choose from Google Drive** picks PDFs from anywhere in your Drive (Google copies them into the library, nothing is uploaded from your device). **Change location** moves the folder.
  - **GitHub**: in the desktop app, *Sign in with GitHub* shows a short code to enter on github.com (device flow); on the website, the dialog walks you through a pre-filled fine-grained access token, because GitHub's sign-in can't finish in a web page without a server. Then pick a repository or let ReadCraft create a private one. The tree goes in a folder of the repo (`readcraft/` by default) and each save is one commit.
- Once connected, every change (a new book, a note, a summary, a translation, a story, a new folder, a move) is saved to its folder **automatically** a few seconds later. Moves are moves (the PDF isn't uploaded again) and deletes go to Drive's trash or a commit. The top bar shows the state: *Saving…*, *Saved*, or *Sign in again*.
- On another device, connect the same account and location: the folders, books, notes, translations and stories come back, and PDFs download when you open them. Folders and PDFs you add directly in the repo (or in ReadCraft's Drive folder) show up too.

Search and ask across every book and note (words always; meaning with Sarvam's EmbeddingGemma 2, opt-in per book), with answers that cite their pages: [`docs/search.md`](docs/search.md).

Setting up the sign-in credentials (Google Cloud project and clients, GitHub App) step by step: [`docs/sign-in-setup.md`](docs/sign-in-setup.md). How connecting and syncing work: [`docs/storage.md`](docs/storage.md). There is no server: users sign in on Google's and GitHub's own screens and everything stays on their device or in their own Drive or repository.

## Providers are swappable

Features only call `ai.chat / ai.translate / ai.speak / ai.image / ai.transcribe / ai.pageReader` (`src/providers/index.js`).
**Settings → AI providers** holds the connections; **Settings → Features** picks which provider and model serves each feature.

| Connection type | SDK | Capabilities |
|---|---|---|
| Sarvam AI (default) | `sarvamai` | chat (`sarvam-105b` and open-weight models), translate, text-to-speech, speech-to-text, reading scanned pages (Document AI), embeddings. All in `src/providers/sarvam.js` |
| OpenAI-compatible | `openai` (open source) | chat, translate (via LLM), text-to-speech, images, reading scanned pages (any model that sees images), embeddings: OpenAI, OpenRouter, Groq, Ollama, HF router… |
| Hugging Face | `@huggingface/inference` | images, embeddings |
| Puter (website only) | `@heyputer/puter.js` | images, no key: a free account with a monthly allowance |
| Browser | Web Speech API | text-to-speech (free) |
| On this device | `@paddleocr/paddleocr-js` (default), `tesseract.js` | reading scanned pages (free; not a connection) |

To add a provider, create a file in `src/providers/` and register it in `FACTORIES`.
Non-secret defaults can be set at build time with `VITE_*` variables (see `.env.example`).

**Keys:** users bring their own keys. They're stored only on the device and sent only to the provider they belong to. Never put keys in `VITE_*` variables, because those get baked into the public bundle.

## Look and feel

- **Talk to the book.** Speak or write to it, and the book answers as itself, in the first person, from the pages that matter to your question. Replies appear like ink on paper and are read aloud. Turn on "Keep talking" for a hands-free conversation. Speech-to-text uses Sarvam (English and 22 Indian languages), or the browser's own recognition without a Sarvam key.
- **Your notes on the PDF.** Notes, explanations, translations and answers get an icon beside their passage, and tapping it opens them. That includes everything made in the sidebar or by a job; what is about a whole page sits in the page's top corner. Translations can sit over the original text. The eye button hides it all.
- **Rewrite** any passage: simpler, shorter, clearer, more formal, friendlier, as bullets, or your own instruction. The new text appears over the original. Hold it to peek at the original, switch per passage from its card, or choose for all in Settings → Reading.
- **One language choice** for every book and every sidebar tab. Until you choose, answers are in the language of the text, and the book's own language is found automatically.
- **When a model can't do something** (no credits, busy, unusable reply, no pictures), a dialog lets you choose another and carries on from there.
- **Stories** of any number of panels, up to 100.
- **Ask your library** in saved conversations, each with its own answer language that can be changed between questions.
- **Zoom** to fit the width, fit the whole page on screen, or a fixed size, from the zoom menu or by pinching.
- **Jobs** run Explain, Translate, Rewrite, Summarise or Stories over a range of pages or the whole book, in the background, with progress and time left. Pause and continue at any time; reading scans and AI work run side by side, a page that fails is left for a retry, and jobs carry on after the app is reopened. Results are saved where the one-page feature saves them, and can be downloaded as Markdown.
- **Passphrase protection** (optional, offered during setup and when you first add a key or a book; Settings → Privacy): your keys, books, notes, chats and drawings on this device are encrypted with AES-GCM, using a key made from your passphrase with PBKDF2 (Web Crypto). It keeps casual eyes out, not someone who knows the passphrase, and it's asked each time the app opens. A forgotten passphrase can't be recovered: the only way back in is to erase the device's data. Copies synced to Google Drive or GitHub are protected by those accounts, not by the passphrase.
- **Many book formats**: PDF, EPUB, Kindle (MOBI, AZW3, AZW, PRC), Word (.docx), HTML, plain text, Markdown, FictionBook (FB2) and comics (CBZ). Every feature works on all of them. Store-bought Kindle and other copy-protected (DRM) books can't be opened by any app but the store's own; DRM-free copies open fine.
- **Add from a link**: a link to any of those files, or to a web page: the page's article is kept as a book with its pictures. In a browser, only sites that let other sites read them can be added (Wikipedia, arXiv and GitHub links work); the desktop app can add any page.
- **Draw and write on pages**: pen, marker, text boxes (any language) and an eraser, with undo. **Rotate** pages a quarter turn at a time. Download the PDF with your drawings, text, highlights and rotation written into it.
- **Export and import a book's data**: highlights and notes, explanations and summaries, rewrites, translations, stories, chats and drawings, all together or any of them. Use a ReadCraft file to bring it back on another device, or Markdown to read or give to any AI.
- **Phones held sideways** get their own layout: the page keeps the full width and the tools slide in from the right.
- **First-run setup** walks you through the app language, an AI provider (Sarvam, or any OpenAI-compatible service such as OpenRouter, plus optional Hugging Face for story pictures) and where to keep the library (this device, Google Drive or GitHub). Every step can be skipped, and you can run it again from Settings → About.
- **One neutral look**, black on white or white on black, **light by default**, with dark or follow-the-system mode in Settings → Appearance or from the top bar. There are no colour themes to pick.
- **Scanned pages and less common fonts**: pages with no usable text (scans, less common fonts, charts and tables that are pictures) are read in the background when a PDF is added, on the device for free (PaddleOCR, or Tesseract for the languages it doesn't have) or with Sarvam Document AI. Their text then works everywhere, and scanned pages become selectable. Pages that already have text are never sent. See [docs/scanned-pages.md](docs/scanned-pages.md).
- **Interface language**: all 22 Indian languages and about 30 world languages (Chinese, Spanish, Arabic, French, Portuguese, Russian, Japanese, German and more), chosen in setup or **Settings → Appearance**. English and Hindi are built in; any other language is translated once and kept on the device: by the browser itself where it can (Chrome's on-device translator, free and private), otherwise with your AI model. Phrases added in later versions are translated the next time the language is chosen. Urdu, Kashmiri, Sindhi, Arabic, Persian and Hebrew switch the layout to right-to-left.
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
files in `Documents/ReadCraft/`. Download links are at the top of this page, on the
site's Download section and in Settings → Desktop app. The **Build desktop app**
workflow builds all three on every pull request into `main` and publishes a new
release on every commit to `main`. See [docs/desktop.md](docs/desktop.md).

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
The site is then served at `https://<owner>.github.io/ReadCraft/`, with the app at `/ReadCraft/app/`. This repo's copy is live at <https://arjunwadkarajay.github.io/ReadCraft/>.

Code map: `src/app/` (React UI, state, actions, WebMCP tools), `src/providers/` (AI), `src/storage/` (IndexedDB, sign-in, sync engine, `remote/` Drive and GitHub, backups), `src/search/` (search: words, embeddings, retrieval for answers), `src/features/` (prompts, notes, library tree), `src/reader/` (pdf.js viewer), `src/ui/` (theme, icons, tooltips, DOM and markdown helpers), `src/i18n/` (UI strings), `src/landing/` (intro page), `electron/` (desktop shell).

## Third-party code

- `src/formats/vendor/mobi.js` is [foliate-js](https://github.com/johnfactotum/foliate-js)'s MOBI/KF8 parser, MIT licence (kept in the file).
- Packages: pdf.js, pdf-lib, fflate, mammoth and the others in `package.json`, each under its own licence.
