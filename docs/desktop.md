# ReadCraft desktop app

The desktop app is the same static build as the website, wrapped in Electron for
Windows, macOS and Linux. There is still no backend: AI calls go straight from the
app to the providers you set up, with your own keys.

What changes on desktop:

- **Your library is plain files** in `Documents/ReadCraft/`, not browser storage:
  - `library/` — the PDFs
  - `books/` — one JSON file per book (notes, highlights, translations, stories)
  - `meta/` — folders, placements and generated interface languages
  Back the folder up, or put it in a synced folder, like any other documents.
- **Settings → Desktop app** shows where the files are and opens the folder.
- Links to other sites open in your normal browser.

## Get it

- **Download** the newest build (the links always point at the latest release):
  - Windows: [ReadCraft-win-x64.exe](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-win-x64.exe)
  - macOS, Apple silicon: [ReadCraft-mac-arm64.dmg](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-mac-arm64.dmg)
  - macOS, Intel: [ReadCraft-mac-x64.dmg](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-mac-x64.dmg)
  - Linux: [ReadCraft-linux-x86_64.AppImage](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-linux-x86_64.AppImage) or, for Debian and Ubuntu, [ReadCraft-linux-amd64.deb](https://github.com/ArjunwadkarAjay/ReadCraft/releases/latest/download/ReadCraft-linux-amd64.deb)

  The same links are on the site's Download section and in **Settings → Desktop app**.
  Older builds are on the [Releases](https://github.com/ArjunwadkarAjay/ReadCraft/releases) page.
- **Build it yourself**:

  ```bash
  npm install
  npm run desktop          # build the site and open it in Electron
  npm run desktop:build    # make installers for this OS in release/
  ```

  `npx electron-builder --win`, `--mac` or `--linux` picks the target. Windows
  installers build best on Windows and macOS ones only on a Mac.

## Build in GitHub Actions

`.github/workflows/desktop.yml` builds all three on GitHub's Windows, macOS and Linux
runners:

- **Pull requests into `main`** build everything, so a change that breaks the desktop
  build shows up on the pull request. The installers are attached to the run
  (Actions → the run → Artifacts, kept 14 days).
- **Every commit on `main`** (for example merging `dev`) builds everything and
  publishes a release, `v<version>-build.<n>`, marked as the latest. The download
  links above then serve the new files; nothing else needs updating.
- **By hand**: Actions → Build desktop app → Run workflow (publishes only on `main`).

The file names have no version in them on purpose, so `releases/latest/download/<file>`
always works.

The builds are not code-signed, so Windows SmartScreen and macOS Gatekeeper warn on
first open (on macOS: right-click the app → Open). To sign, add electron-builder's
signing secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`, and for macOS notarisation
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) and remove
`CSC_IDENTITY_AUTO_DISCOVERY: false` from the workflow.

## How it works

- `electron/main.mjs` serves `dist/` on a private `app://readcraft/` protocol (module
  workers such as pdf.js's need a real origin, which `file://` lacks), opens the window
  with context isolation and the sandbox on, and stores data under `Documents/ReadCraft`.
  Set `READCRAFT_DATA` to use another folder.
- `electron/preload.cjs` exposes `window.readcraftHost` and nothing else:

  ```js
  window.readcraftHost = {
    platform,                      // "win32" | "darwin" | "linux"
    storage: { kind: "desktop", list, keys, get, put, delete, clear, usage, persist },
    openDataFolder(),              // show the data folder in Finder / Explorer
    openExternal(url),             // https links only
    fetchUrl(url),                 // { ok, status, type, url, bytes } for Add → Link (no CORS)
  };
  ```

  Stores are `"books"` (JSON), `"files"` (PDF bytes) and `"meta"` (JSON). The main
  process only answers calls from the app's own `app://readcraft/` pages.
- `src/platform.js` picks this host storage when `window.readcraftHost` exists and
  browser IndexedDB otherwise. Nothing else in the app knows which it runs in.
- API keys stay in the app's local storage, as on the web.
