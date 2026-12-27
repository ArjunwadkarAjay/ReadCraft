# Setting up Google Drive and GitHub sign-in

ReadCraft has no server. Users sign in on Google's and GitHub's own screens, approve
what ReadCraft may do, and the app then works on their Drive or repository directly from
their device. Tokens and app state stay on that device (or in the user's own Drive or
repository).

For the sign-in buttons to appear, the owner of this copy of ReadCraft registers it once
with Google and with GitHub and puts the IDs they give into the repository. This guide
covers those steps. Allow 20–30 minutes. Each part can be done on its own; until it's
done, that option is simply hidden or replaced by a fallback.

| | Website (GitHub Pages) | Desktop app |
| --- | --- | --- |
| **Google Drive** | Google's sign-in popup (Google Identity Services). Gives a one-hour token, renewed quietly. | The system browser opens Google's sign-in. The app keeps the refresh token encrypted by the OS. |
| **GitHub** | A pre-filled GitHub page makes a fine-grained access token, which the user pastes in. (GitHub's sign-in endpoints don't allow calls from web pages, so no browser sign-in is possible without a server.) | Device flow: the app shows an 8-character code, the user enters it at github.com/login/device and approves the repositories there. No client secret is needed. |

Nothing here is a secret that must be hidden. Client IDs, a restricted API key and an app
name are public by design, and Google treats a desktop client's "secret" as public too.
**Don't** create or store a GitHub App client secret: nothing uses it.

---

## Part 1: Google Drive

### 1. Create the project

1. Open [Google Cloud console](https://console.cloud.google.com/) and sign in with
   the account that should own the app.
2. Project picker (top bar) → **New project**, name it `ReadCraft`, **Create**, then
   select it.
3. **APIs & Services → Library**: search for and **Enable** both
   **Google Drive API** and **Google Picker API**.

### 2. Consent screen (what users see when they sign in)

1. **APIs & Services → OAuth consent screen** (in newer consoles: **Google Auth Platform
   → Branding / Audience / Data access**).
2. User type **External**. App name `ReadCraft`, your support email, and the app's home
   page: `https://arjunwadkarajay.github.io/ReadCraft/`. Privacy policy:
   `https://arjunwadkarajay.github.io/ReadCraft/privacy/`. Terms of service:
   `https://arjunwadkarajay.github.io/ReadCraft/terms/`. Under authorised domains add
   `arjunwadkarajay.github.io`.
3. **Scopes / Data access → Add or remove scopes**: add only
   `https://www.googleapis.com/auth/drive.file` ("See, edit, create and delete only the
   specific Google Drive files you use with this app"). It is non-sensitive, so no
   Google verification review is needed.
4. **Audience / Publishing status**: while it says **Testing**, only the Google accounts
   you list under **Test users** can sign in, and their sign-in lapses after 7 days.
   Add yourself to try it, then press **Publish app** (to *In production*) so anyone can
   sign in.

5. **Branding verification** (shows the app's name and logo): Google wants proof that you
   own the home page. In [Search Console](https://search.google.com/search-console), with
   the same Google account, add a **URL prefix** property for the home page, choose **HTML
   file**, and put that file in `public/`. Keep it there: removing it undoes the proof.

### 3. Website sign-in: OAuth client for the web

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type **Web application**, name `ReadCraft web`.
3. **Authorised JavaScript origins** (origins only, no path, no trailing slash):
   - `https://arjunwadkarajay.github.io`
   - `http://localhost:5173` (for `npm run dev`)
   - `http://localhost:4173` (for `npm run preview`)
4. **Authorised redirect URIs**: leave empty (the popup doesn't use one).
5. **Create**, and copy the **Client ID** (ends in `.apps.googleusercontent.com`).
   → `VITE_GOOGLE_CLIENT_ID`

### 4. File picker: API key and project number

1. **Credentials → Create credentials → API key**, then **Edit API key**:
   - **Application restrictions → Websites**: `https://arjunwadkarajay.github.io/*`,
     `http://localhost:5173/*`, `http://localhost:4173/*`.
   - **API restrictions → Restrict key**: Google Drive API and Google Picker API.
   - Copy the key. → `VITE_GOOGLE_API_KEY`
2. **Dashboard** (or the project picker → project settings): copy the **Project
   number** (digits, not the project ID). → `VITE_GOOGLE_APP_ID`

### 5. Desktop sign-in: OAuth client for the desktop app

1. **Credentials → Create credentials → OAuth client ID → Desktop app**, name
   `ReadCraft desktop`.
2. Copy the **Client ID** → `VITE_GOOGLE_DESKTOP_CLIENT_ID`
   and the **Client secret** → `VITE_GOOGLE_DESKTOP_CLIENT_SECRET`.
   (For desktop clients Google expects this value to ship inside the app; it does not
   protect anything. The desktop app adds PKCE and a one-time loopback address on top.)

---

## Part 2: GitHub (desktop app sign-in)

ReadCraft uses a **GitHub App**, not an OAuth App: users choose exactly which
repositories it may touch, and GitHub shows its own approval screen.

### 1. Create the app

1. GitHub → your picture → **Settings → Developer settings → GitHub Apps → New GitHub
   App** ([direct link](https://github.com/settings/apps/new)).
2. Fill in:
   - **GitHub App name**: `ReadCraft` (or `ReadCraft-<you>` if the name is taken). The
     name in the app's URL is its *slug*.
   - **Homepage URL**: `https://arjunwadkarajay.github.io/ReadCraft/`
   - **Callback URL**: `https://arjunwadkarajay.github.io/ReadCraft/app/` (GitHub asks
     for one; the device flow doesn't use it).
   - Leave **Request user authorization (OAuth) during installation** off.
   - Tick **Enable Device Flow**.
   - **Webhook**: untick **Active**.
3. **Permissions → Repository permissions**:
   - **Contents: Read and write** (save the library)
   - **Administration: Read and write** (only for the "Create a private repository for
     me" button; leave it at *No access* if users should pick an existing repository)
   - **Metadata: Read-only** (set automatically)
   - Nothing under Organization or Account permissions.
4. **Where can this GitHub App be installed?** → **Any account**.
5. **Create GitHub App**.

### 2. Keep users signed in

On the app's page → **Optional features** → **User-to-server token expiration** →
**Opt-out**.

Why: GitHub needs the client secret to renew an expiring user token, and the desktop app
deliberately has none. With expiry on, users would be asked to enter a new code every 8
hours. With it off, a token lasts until the user signs out or revokes it in their GitHub
settings.

### 3. Copy the values

On the app's **General** page:

- **Client ID** (starts with `Iv`) → `VITE_GITHUB_CLIENT_ID`
- The slug from the app's public URL, `https://github.com/apps/<slug>` →
  `VITE_GITHUB_APP_SLUG` (used for the "Give ReadCraft access to it" link)

Don't generate a client secret or a private key; ReadCraft uses neither.

### The website and GitHub

On the website, users connect GitHub with a fine-grained access token. **Connect GitHub →
Use an access token** opens GitHub's token page already filled in (name, one-year expiry,
Contents and Administration write). The user picks the repository, creates the token and
pastes it. Nothing needs registering for this; it works without any of the values above.

---

## Part 3: Put the values in the repository

1. GitHub → **ArjunwadkarAjay/ReadCraft → Settings → Secrets and variables → Actions →
   Variables** tab → **New repository variable**, once for each:

   | Name | Value from |
   | --- | --- |
   | `VITE_GOOGLE_CLIENT_ID` | Part 1, step 3 |
   | `VITE_GOOGLE_API_KEY` | Part 1, step 4 |
   | `VITE_GOOGLE_APP_ID` | Part 1, step 4 (project number) |
   | `VITE_GOOGLE_DESKTOP_CLIENT_ID` | Part 1, step 5 |
   | `VITE_GOOGLE_DESKTOP_CLIENT_SECRET` | Part 1, step 5 |
   | `VITE_GITHUB_CLIENT_ID` | Part 2, step 3 |
   | `VITE_GITHUB_APP_SLUG` | Part 2, step 3 |

   Use **Variables**, not **Secrets**: the values are built into the public site and app
   anyway, and the workflows read them as `vars.*`.
2. Rebuild:
   - Website: **Actions → Deploy to GitHub Pages → Run workflow** (or merge `dev` into
     `main`).
   - Desktop app: the next commit on `main` publishes a new release with the values
     built in, or **Actions → Build desktop app → Run workflow** on `main`.

For local development, put the same lines in `.env` (never committed), for example
`VITE_GOOGLE_CLIENT_ID=…`, then `npm run dev`. You can also paste them into a running
app under **Settings → Storage & data → Advanced: sign-in setup** to try them before rebuilding.

---

## Part 4: Check it works

- **Website**: open the app → **Settings → Storage & data → Google Drive → Sign in with Google**. Google's
  popup should list ReadCraft and the "only the specific files you use with this app"
  permission. After you approve, a `readcraft` folder appears in your Drive.
- **Desktop, Drive**: same button; the system browser opens Google's sign-in, then shows
  "You're signed in".
- **Desktop, GitHub**: **Connect GitHub → Sign in with GitHub** shows a code and opens
  github.com/login/device. Enter it, choose the repositories, approve, then pick or create
  the library repository in ReadCraft.
- **Website, GitHub**: **Use an access token** opens GitHub's token page filled in.

### If something goes wrong

| What you see | Fix |
| --- | --- |
| Google: `Error 400: redirect_uri_mismatch` or `origin_mismatch` | Part 1, step 3: the origin must match exactly (`https://arjunwadkarajay.github.io`, no path). |
| Google: "Access blocked: app has not completed verification" or only some people can sign in | Part 1, step 2.4: publish the app, or add the account as a test user. |
| Google picker is blank or says the API key is invalid | Part 1, step 4: the key's website list and API list. |
| No **Sign in with GitHub** button in the desktop app | `VITE_GITHUB_CLIENT_ID` isn't set, or the desktop app was built before it was. |
| GitHub: "Device Flow is disabled for this app" | Part 2, step 1: tick **Enable Device Flow**. |
| GitHub asks to sign in again every 8 hours | Part 2, step 2: opt out of token expiration. |
| The library repository isn't in the list | Use **Give ReadCraft access to it** (opens the GitHub App's install page) and add the repository. |
