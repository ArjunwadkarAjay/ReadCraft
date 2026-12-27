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

### Signing and first open

The same first-time steps, with copyable commands, are on the intro page and in
Settings → Desktop app (`src/installSteps.js` holds the commands for both).

| System | How the build is signed | First open |
| --- | --- | --- |
| macOS | Ad-hoc (`scripts/mac-signing.mjs`); CI checks the signature with `codesign --verify` | `xattr -dr com.apple.quarantine /Applications/ReadCraft.app` in Terminal, or open the app, choose **Done**, then **System Settings → Privacy & Security → Open Anyway** |
| Windows | Not signed | SmartScreen: **More info → Run anyway**, or `Unblock-File "$env:USERPROFILE\Downloads\ReadCraft-win-x64.exe"` in PowerShell |
| Linux | Not needed | AppImage: `sudo apt install libfuse2t64` (`libfuse2` on 22.04 or older), then `chmod +x` and run. `.deb`: `sudo apt install ./ReadCraft-linux-amd64.deb` |

An app with no signature at all is called **"damaged and can't be opened"** on Apple
silicon Macs, which is why the Mac build is always at least ad-hoc signed. A copy
downloaded before that fix can be opened after removing the download flag:

```bash
xattr -dr com.apple.quarantine /Applications/ReadCraft.app
```

To open with no warning, sign with real certificates by adding these repository
secrets; the workflow picks them up on its own:

- macOS: `CSC_LINK` (the Developer ID Application certificate, base64 .p12) and
  `CSC_KEY_PASSWORD`; for notarisation also `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`
  and `APPLE_TEAM_ID` (an Apple Developer Program membership).
- Windows: `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for a code-signing certificate.

On Linux, Ubuntu 24.04 and later block the sandbox the AppImage would use, so the
AppImage runs without Chromium's process sandbox there (`electron/main.mjs`); the
`.deb` installs an AppArmor profile instead and keeps the sandbox.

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
