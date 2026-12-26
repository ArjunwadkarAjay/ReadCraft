# Connecting Google Drive and GitHub

ReadCraft keeps the library on the device first and, when you connect Google Drive or
GitHub, saves the same `readcraft/` tree there automatically. Users only click
**Sign in**. For that to work, whoever hosts a copy of ReadCraft registers it once with
Google and GitHub. This page is that one-time setup.

Every value below is public (client IDs, an API key restricted to your site, a URL). The
only real secret, the GitHub App's client secret, lives in the token helper, never in
the app. Put the values in **Settings → Secrets and variables → Actions → Variables** of
your repo (the deploy workflows pass them to the build), in a local `.env` for
`npm run dev`, or paste them in the app under **Settings → Storage & data → Advanced**.

| Variable | What it is |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client ID, type *Web application* |
| `VITE_GOOGLE_API_KEY` | Google API key for the file picker and shared links |
| `VITE_GOOGLE_APP_ID` | Google Cloud project **number** (lets the picker grant access) |
| `VITE_GOOGLE_DESKTOP_CLIENT_ID` | Google OAuth client ID, type *Desktop app* (desktop build) |
| `VITE_GOOGLE_DESKTOP_CLIENT_SECRET` | that client's secret. Google treats it as not confidential for installed apps |
| `VITE_GITHUB_CLIENT_ID` | GitHub App client ID |
| `VITE_GITHUB_APP_SLUG` | the app's name in its URL (`github.com/apps/<slug>`), for "give access to a repo" links |
| `VITE_GITHUB_TOKEN_EXCHANGE_URL` | URL of the deployed token helper (website sign-in only) |

Leave any of them empty and that sign-in is hidden or replaced by a fallback; the app
still works on the device.

## Google Drive

1. In [Google Cloud console](https://console.cloud.google.com/) create a project and
   enable the **Google Drive API** and the **Google Picker API**.
2. **OAuth consent screen**: External, add the scope
   `https://www.googleapis.com/auth/drive.file`. It is a *non-sensitive* scope, so the app
   can be published without Google's verification review.
3. **Credentials → Create OAuth client ID → Web application**. Authorized JavaScript
   origins: your site (e.g. `https://you.github.io`) and `http://localhost:5173`,
   `http://localhost:4173` for development. No redirect URIs are needed. →
   `VITE_GOOGLE_CLIENT_ID`.
4. **Credentials → Create API key**. Restrict it to *HTTP referrers* (your site and
   localhost) and to the Drive and Picker APIs. → `VITE_GOOGLE_API_KEY`.
5. The **project number** (Dashboard → Project info) → `VITE_GOOGLE_APP_ID`.
6. For the desktop app: **Create OAuth client ID → Desktop app** →
   `VITE_GOOGLE_DESKTOP_CLIENT_ID` and `VITE_GOOGLE_DESKTOP_CLIENT_SECRET`. The desktop
   app signs in through the system browser with a loopback redirect and PKCE, and keeps
   the refresh token encrypted with the OS keychain (`safeStorage`).

### What `drive.file` means for users

ReadCraft can see only the `readcraft` folder it created and files the user picks in
Google's picker. It cannot list the rest of the Drive. So:

- Everything ReadCraft saves, and everything inside its folder, syncs both ways.
- A PDF the user uploads into the folder through drive.google.com is a file ReadCraft did
  not create, so it isn't visible until it's picked once. **Add → Drive → Choose from
  Google Drive** does that (and copies it into the library). This is the price of not
  asking for access to the whole Drive, which would need Google's restricted-scope review.
- On the website, Google tokens last an hour and are renewed silently. If the browser
  blocks that (third-party cookies off), the top bar asks to **Sign in again**.

## GitHub

GitHub sign-in uses a **GitHub App** (not an OAuth App): users choose which repositories
it may touch, and tokens are short-lived.

1. **Settings → Developer settings → GitHub Apps → New GitHub App.**
   - Homepage URL: your site.
   - **Callback URLs**: the app page, e.g. `https://you.github.io/ReadCraft/app/`, plus
     `http://localhost:5173/app/` for development.
   - Tick **Request user authorization (OAuth) during installation** and
     **Enable Device Flow** (the desktop app uses it).
   - Webhook: off.
   - **Repository permissions**: *Contents: Read and write*, *Administration: Read and
     write* (only to create the library repo; leave it out if users should create it
     themselves), *Metadata: Read*.
   - Where can it be installed: *Any account*.
2. Note the **Client ID** → `VITE_GITHUB_CLIENT_ID`, and the slug → `VITE_GITHUB_APP_SLUG`.
   Generate a **client secret** for the next step.
3. Deploy the token helper (needed for the website only; GitHub's token endpoint can't be
   called from a web page):

   ```bash
   cd workers/github-oauth
   ```

   Edit `wrangler.toml`: set `GITHUB_CLIENT_ID` and add your site to `ALLOWED_ORIGINS`. Then:

   ```bash
   npx wrangler deploy
   ```

   ```bash
   npx wrangler secret put GITHUB_CLIENT_SECRET
   ```

   The printed URL → `VITE_GITHUB_TOKEN_EXCHANGE_URL`. The worker stores and logs
   nothing; it only adds the client secret to the code exchange and token refresh, and
   accepts redirects only to the allowed sites.

### How users connect

- **Website**: *Sign in with GitHub* opens GitHub in a popup (PKCE); the helper finishes
  it. Tokens last 8 hours and are refreshed automatically.
- **Desktop**: *Sign in with GitHub* shows a short code and opens github.com/login/device
  (device flow, no secret needed). Tokens are stored encrypted on the computer.
- **Fallback, anywhere**: *Use an access token* opens GitHub's fine-grained token page
  already filled in (name, one-year expiry, *Contents* and *Administration* write). The
  user picks the repository and pastes the token.

Then they pick a repository from the list, or **Create** a new private one
(`readcraft-library` by default). If the app wasn't granted the repository, the dialog
links to the app's installation page to add it.

### Why a GitHub App and not "a repo per user" created silently

Creating the repo for the user is offered (one click) but not forced: many people already
keep notes in a repo, and some organizations don't allow apps to create repositories. The
same folder layout works in a dedicated repo or in a `readcraft/` folder of an existing
one.

## How syncing works

- The device copy is the working copy. Changes are saved to the connected storage about
  three seconds after they happen (one commit per save on GitHub), and pulled when the app
  starts, when it comes back to the foreground, when it comes back online, and on
  **Sync now**.
- ReadCraft remembers what it last saved (path → content hash), so it uploads only what
  changed, turns a folder move into a move, and deletes only files it saved itself. Files
  you add by hand are never deleted by the app.
- Each book's data is one JSON file in `.readcraft/books/`; when the same book changed on
  two devices, the newer change wins. The folder layout is merged on the first connection
  and newest-wins after that.
- Reading position stays on each device and is not synced.
