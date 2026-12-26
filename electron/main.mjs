// ReadCraft desktop shell (Electron). Loads the same static build as the web app
// (dist/app/) from a private app:// protocol and gives it file-based storage
// through window.readcraftHost (see preload.cjs and docs/desktop.md).
// No server: AI calls still go straight from the app to the user's providers.
import { app, BrowserWindow, Menu, ipcMain, net, protocol, safeStorage, shell } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, "..", "dist");
const ORIGIN = "app://readcraft";

// The library lives where people can find it: Documents/ReadCraft.
//   library/   the PDFs
//   books/     one JSON file per book (notes, translations, stories)
//   meta/      folders, placements, generated interface languages
const dataRoot = () => process.env.READCRAFT_DATA || path.join(app.getPath("documents"), "ReadCraft");
const DIRS = { files: "library", books: "books", meta: "meta" };
const EXT = { files: ".pdf", books: ".json", meta: ".json" };
const STORES = Object.keys(DIRS);

protocol.registerSchemesAsPrivileged([
  // standard + secure: module workers (pdf.js), fetch, IndexedDB and crypto.subtle all work.
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// ---------- storage ----------
const fileName = (key) => encodeURIComponent(String(key)).replace(/\*/g, "%2A");
const keyOf = (name, store) => decodeURIComponent(name.slice(0, -EXT[store].length));
function dirOf(store) {
  if (!STORES.includes(store)) throw new Error(`Unknown store ${store}`);
  return path.join(dataRoot(), DIRS[store]);
}
const pathOf = (store, key) => path.join(dirOf(store), fileName(key) + EXT[store]);

async function names(store) {
  try {
    return (await fs.readdir(dirOf(store))).filter((n) => n.endsWith(EXT[store]) && !n.startsWith("."));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
async function read(store, key) {
  try {
    const buf = await fs.readFile(pathOf(store, key));
    return store === "files" ? new Uint8Array(buf) : JSON.parse(buf.toString("utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
}
// Write to a temp file, then rename, so a crash never leaves half a file.
async function write(store, key, value) {
  const file = pathOf(store, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, store === "files" ? Buffer.from(value) : JSON.stringify(value, null, 2));
  await fs.rename(tmp, file);
}
async function size(dir) {
  let total = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? await size(p) : (await fs.stat(p)).size;
  }
  return total;
}

const handlers = {
  list: async (store) => Promise.all((await names(store)).map((n) => read(store, keyOf(n, store)))),
  keys: async (store) => (await names(store)).map((n) => keyOf(n, store)),
  get: read,
  put: write,
  delete: (store, key) => fs.rm(pathOf(store, key), { force: true }),
  clear: async (store) => {
    for (const n of await names(store)) await fs.rm(path.join(dirOf(store), n), { force: true });
  },
  usage: async () => ({ used: await size(dataRoot()), quota: 0, persisted: true, location: dataRoot() }),
  openDataFolder: async () => {
    await fs.mkdir(dataRoot(), { recursive: true });
    return shell.openPath(dataRoot());
  },
  openExternal: (url) => (/^https:\/\//.test(url) ? shell.openExternal(url) : undefined),
  // Download a book or web page for "Add → Link". The desktop app isn't held
  // back by other sites' cross-origin rules. http(s) only, 60 MB at most.
  fetchUrl: async (url) => {
    if (!/^https?:\/\//i.test(url)) throw new Error("Only http and https links can be added.");
    const res = await net.fetch(url, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (ReadCraft desktop)" } });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > 60 * 1024 * 1024) throw new Error("That file is too large (over 60 MB).");
    return { ok: res.ok, status: res.status, type: res.headers.get("content-type") || "", url: res.url || url, bytes: buf };
  },
};

// ---------- sign-in (connected storage) ----------
// Tokens live here, encrypted with the OS keychain (safeStorage), never in the page.
const authFile = () => path.join(app.getPath("userData"), "auth.bin");
let authCache = null;
async function readAuth() {
  if (authCache) return authCache;
  try {
    const buf = await fs.readFile(authFile());
    authCache = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8"));
  } catch {
    authCache = {};
  }
  return authCache;
}
async function writeAuth(patch) {
  const next = { ...(await readAuth()), ...patch };
  for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
  authCache = next;
  const text = JSON.stringify(next);
  await fs.writeFile(authFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : text, { mode: 0o600 });
}

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function postForm(url, params) {
  const res = await fetch(url, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !body.error) body.error = `HTTP ${res.status}`;
  return body;
}

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>ReadCraft</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#222"><div><h2>You're signed in</h2><p>You can close this tab and go back to ReadCraft.</p></div>`;

// Google: system browser + loopback redirect with PKCE (Google's flow for desktop apps).
async function googleSignIn({ clientId, clientSecret, scope }) {
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(16));
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const redirect = `http://127.0.0.1:${server.address().port}/`;
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Google sign-in timed out.")), 5 * 60_000);
      server.on("request", (req, res) => {
        const u = new URL(req.url, redirect);
        if (u.pathname !== "/") return res.writeHead(404).end();
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(DONE_PAGE);
        clearTimeout(timer);
        if (u.searchParams.get("state") !== state) return reject(new Error("Google sign-in did not match. Try again."));
        u.searchParams.get("code") ? resolve(u.searchParams.get("code")) : reject(new Error(u.searchParams.get("error") || "Google sign-in was cancelled."));
      });
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope, code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline", prompt: "consent" })}`;
      shell.openExternal(url);
    });
    const r = await postForm("https://oauth2.googleapis.com/token", { code, client_id: clientId, client_secret: clientSecret || "", redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier });
    if (r.error) throw new Error(r.error_description || r.error);
    await writeAuth({ google: { refresh: r.refresh_token, access: r.access_token, exp: Date.now() + r.expires_in * 1000 } });
    BrowserWindow.getAllWindows()[0]?.focus();
    return { accessToken: r.access_token, expiresIn: r.expires_in };
  } finally {
    server.close();
  }
}
async function googleToken({ clientId, clientSecret }) {
  const g = (await readAuth()).google;
  if (!g?.refresh) return null;
  if (g.access && g.exp - Date.now() > 60_000) return { accessToken: g.access, expiresIn: Math.round((g.exp - Date.now()) / 1000) };
  const r = await postForm("https://oauth2.googleapis.com/token", { client_id: clientId, client_secret: clientSecret || "", refresh_token: g.refresh, grant_type: "refresh_token" });
  if (r.error) {
    if (r.error === "invalid_grant") await writeAuth({ google: null });
    return null;
  }
  await writeAuth({ google: { ...g, access: r.access_token, exp: Date.now() + r.expires_in * 1000 } });
  return { accessToken: r.access_token, expiresIn: r.expires_in };
}
async function googleSignOut() {
  const g = (await readAuth()).google;
  if (g?.refresh) await postForm("https://oauth2.googleapis.com/revoke", { token: g.refresh }).catch(() => {});
  await writeAuth({ google: null });
}

// GitHub: device flow. The user enters a short code on github.com; no secret needed.
async function githubDeviceStart({ clientId }) {
  const r = await postForm("https://github.com/login/device/code", { client_id: clientId });
  if (r.error) throw new Error(r.error_description || r.error);
  shell.openExternal(r.verification_uri);
  return { userCode: r.user_code, verificationUri: r.verification_uri, deviceCode: r.device_code, interval: r.interval || 5, expiresIn: r.expires_in || 900 };
}
async function githubDevicePoll({ clientId, deviceCode, interval = 5, expiresIn = 900 }) {
  const until = Date.now() + expiresIn * 1000;
  let wait = interval;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, wait * 1000));
    const r = await postForm("https://github.com/login/oauth/access_token", { client_id: clientId, device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
    if (r.access_token) {
      await writeAuth({ github: { access: r.access_token, refresh: r.refresh_token || null, exp: r.expires_in ? Date.now() + r.expires_in * 1000 : 0 } });
      BrowserWindow.getAllWindows()[0]?.focus();
      return { access_token: r.access_token, expires_in: r.expires_in };
    }
    if (r.error === "slow_down") wait = (r.interval || wait) + 5;
    else if (r.error !== "authorization_pending") throw new Error(r.error === "access_denied" ? "GitHub sign-in was cancelled." : r.error_description || r.error);
  }
  throw new Error("The GitHub code expired. Try again.");
}
async function githubToken({ clientId }) {
  const g = (await readAuth()).github;
  if (!g?.access) return null;
  if (!g.exp || g.exp - Date.now() > 5 * 60_000) return { accessToken: g.access };
  if (!g.refresh) return null;
  // GitHub wants the app's client secret to renew a token, and the desktop app
  // has none, so this normally fails and the user signs in again with a code.
  // Turning off "Expire user authorization tokens" in the GitHub App avoids it
  // (docs/sign-in-setup.md); this try covers apps where renewal is allowed.
  const r = await postForm("https://github.com/login/oauth/access_token", { client_id: clientId, grant_type: "refresh_token", refresh_token: g.refresh }).catch(() => ({}));
  if (!r.access_token) return null;
  await writeAuth({ github: { access: r.access_token, refresh: r.refresh_token || g.refresh, exp: r.expires_in ? Date.now() + r.expires_in * 1000 : 0 } });
  return { accessToken: r.access_token };
}

Object.assign(handlers, {
  "auth:googleSignIn": googleSignIn,
  "auth:googleToken": googleToken,
  "auth:googleSignOut": googleSignOut,
  "auth:githubDeviceStart": githubDeviceStart,
  "auth:githubDevicePoll": githubDevicePoll,
  "auth:githubToken": githubToken,
  "auth:githubSetToken": ({ token }) => writeAuth({ github: { access: token, refresh: null, exp: 0 } }),
  "auth:githubSignOut": () => writeAuth({ github: null }),
});

// Only the app's own pages may call these.
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(`rc:${name}`, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error("Not allowed");
    return fn(...args);
  });
}

// ---------- window ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 380,
    minHeight: 520,
    title: "ReadCraft",
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  // Links to other sites open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) {
      e.preventDefault();
      if (/^https:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(`${ORIGIN}/app/index.html`);
  return win;
}

// The AppImage can't carry a set-uid sandbox helper, and Ubuntu 24.04 and later
// block the user namespaces Chromium's other sandbox needs, so it would crash at
// start. Only there, run without Chromium's process sandbox (the .deb installs an
// AppArmor profile instead and keeps it). Pages still run isolated from Node.
if (process.platform === "linux" && process.env.APPIMAGE) {
  let restricted = false;
  try {
    restricted = readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() === "1";
  } catch {}
  if (restricted) app.commandLine.appendSwitch("no-sandbox");
}

app.whenReady().then(() => {
  // Serve dist/ on app://readcraft/…, refusing anything outside it.
  protocol.handle("app", (req) => {
    const { host, pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (host !== "readcraft" || !file.startsWith(DIST + path.sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
