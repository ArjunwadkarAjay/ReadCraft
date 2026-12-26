// Sign-in for connected storage. No server of our own:
//
//   Google Drive  web      Google Identity Services token popup (drive.file scope)
//                 desktop  system browser + loopback redirect, PKCE (electron/main.mjs)
//   GitHub        desktop  GitHub App device flow: the user enters a short code on
//                          github.com and approves there (no client secret needed)
//                 web      a guided, pre-filled fine-grained access token: GitHub's
//                          sign-in endpoints send no CORS headers, so a web page can't
//                          finish any GitHub sign-in without a server, and there is none
//
// See docs/sign-in-setup.md for the credentials these need.
// Web tokens: Google's lasts one hour and is kept for this tab only; GitHub's is
// kept in this browser's settings (encrypted when a passphrase is set). The desktop app keeps refresh tokens encrypted
// by the OS (Electron safeStorage) in the main process and never shows them here.
import { getSettings, oauthConfig, saveSettings } from "../config.js";
import { host, isDesktop } from "../platform.js";
import { BOOK_MIMES } from "../formats/types.js";

export class NeedsSignIn extends Error {
  constructor(provider, message = "Sign in again to keep saving.") {
    super(message);
    this.provider = provider;
    this.needsSignIn = true;
  }
}

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const hostAuth = () => host?.auth;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing?.dataset.loaded) return resolve();
    const s = existing || document.createElement("script");
    s.src = src;
    s.async = true;
    s.addEventListener("load", () => ((s.dataset.loaded = "1"), resolve()));
    s.addEventListener("error", () => reject(new Error(`Could not load ${new URL(src).host}. Check your connection or content blocker.`)));
    if (!existing) document.head.append(s);
  });
}

// ===================== Google =====================

export function googleReady() {
  const c = oauthConfig();
  return isDesktop ? Boolean(c.googleDesktopClientId && hostAuth()) : Boolean(c.googleClientId);
}

let gToken = (() => {
  try {
    return JSON.parse(sessionStorage.getItem("rc.google") || "null");
  } catch {
    return null;
  }
})();
const gValid = () => gToken && gToken.exp - Date.now() > 60_000;
function keepGoogle(token, expiresIn) {
  gToken = { token, exp: Date.now() + expiresIn * 1000 };
  sessionStorage.setItem("rc.google", JSON.stringify(gToken));
  return token;
}

async function gisRequest({ prompt, hint }) {
  const c = oauthConfig();
  if (!c.googleClientId) throw new Error("Google sign-in isn't set up for this site (no client ID).");
  await loadScript("https://accounts.google.com/gsi/client");
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: c.googleClientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, DRIVE_SCOPE)) return reject(new Error("ReadCraft needs permission to save files in your Drive. Tick the box when Google asks."));
        resolve(keepGoogle(r.access_token, Number(r.expires_in) || 3600));
      },
      error_callback: (e) => reject(e.type === "popup_closed" ? new Error("Sign-in was closed before it finished.") : new NeedsSignIn("gdrive", e.message || "Google sign-in popup was blocked.")),
    });
    client.requestAccessToken({ prompt, ...(hint ? { login_hint: hint } : {}) });
  });
}

// Interactive: from a click. Returns an access token.
export async function googleSignIn() {
  if (isDesktop) {
    const c = oauthConfig();
    if (!c.googleDesktopClientId) throw new Error("Google sign-in isn't set up for the desktop app (no desktop client ID).");
    const r = await hostAuth().googleSignIn({ clientId: c.googleDesktopClientId, clientSecret: c.googleDesktopClientSecret, scope: DRIVE_SCOPE });
    return keepGoogle(r.accessToken, r.expiresIn);
  }
  return gisRequest({ prompt: "consent" });
}

// A current token. Renews silently where it can; otherwise NeedsSignIn.
export async function googleToken({ force = false } = {}) {
  if (!force && gValid()) return gToken.token;
  if (isDesktop) {
    const c = oauthConfig();
    const r = await hostAuth()?.googleToken({ clientId: c.googleDesktopClientId, clientSecret: c.googleDesktopClientSecret });
    if (!r) throw new NeedsSignIn("gdrive");
    return keepGoogle(r.accessToken, r.expiresIn);
  }
  const hint = getSettings().storage.gdrive.account?.email;
  try {
    // Already granted: Google returns a token without asking again.
    return await gisRequest({ prompt: "", hint });
  } catch (e) {
    throw e.needsSignIn ? e : new NeedsSignIn("gdrive", e.message);
  }
}

export async function googleSignOut() {
  const token = gToken?.token;
  gToken = null;
  sessionStorage.removeItem("rc.google");
  if (isDesktop) return hostAuth()?.googleSignOut();
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token, () => {});
}

// Google's file picker (web only). folders: pick a folder; else PDFs (several).
export async function pickFromDrive({ folders = false } = {}) {
  const c = oauthConfig();
  if (isDesktop) throw new Error("The Google file picker is only available on the website.");
  if (!c.googleApiKey) throw new Error("Google file picker isn't set up for this site (no API key).");
  const token = await googleToken();
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise((resolve) => window.gapi.load("picker", resolve));
  const P = window.google.picker;
  const view = folders
    ? new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes("application/vnd.google-apps.folder")
    : new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setMimeTypes(BOOK_MIMES);
  return new Promise((resolve) => {
    const builder = new P.PickerBuilder()
      .setOAuthToken(token)
      .setDeveloperKey(c.googleApiKey)
      .addView(view)
      .setTitle(folders ? "Choose where ReadCraft keeps your library" : "Add PDFs from Google Drive")
      .setCallback((d) => {
        if (d.action === P.Action.PICKED) resolve(d.docs.map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType })));
        else if (d.action === P.Action.CANCEL) resolve([]);
      });
    if (c.googleAppId) builder.setAppId(c.googleAppId);
    if (!folders) builder.enableFeature(P.Feature.MULTISELECT_ENABLED);
    builder.build().setVisible(true);
  });
}

// ===================== GitHub =====================

// Ways to connect here: "device" (desktop sign-in with a code) or "token".
export function githubMethods() {
  const c = oauthConfig();
  return isDesktop && c.githubClientId && hostAuth() ? ["device", "token"] : ["token"];
}

// Pre-filled fine-grained token page: contents (files) and administration
// (to create the library repo), for one year. The user picks the repositories.
export function githubTokenUrl() {
  const p = new URLSearchParams({
    name: "ReadCraft",
    description: "ReadCraft saves your library (books, notes, translations, stories) in a repository. Under Repository access, choose the repo for ReadCraft, or All repositories so it can create one.",
    expires_in: "366",
    contents: "write",
    administration: "write",
  });
  return `https://github.com/settings/personal-access-tokens/new?${p}`;
}

function keepGitHub(r, method) {
  const s = structuredClone(getSettings());
  Object.assign(s.storage.github, {
    method,
    token: isDesktop ? "" : r.access_token,
    refreshToken: isDesktop ? "" : r.refresh_token || "",
    expiresAt: r.expires_in ? Date.now() + r.expires_in * 1000 : 0,
  });
  saveSettings(s);
  return r.access_token;
}

// Desktop: device flow. onCode({ userCode, verificationUri }) shows the code.
export async function githubSignInDevice(onCode) {
  const c = oauthConfig();
  const start = await hostAuth().githubDeviceStart({ clientId: c.githubClientId });
  onCode?.(start);
  const r = await hostAuth().githubDevicePoll({ clientId: c.githubClientId, deviceCode: start.deviceCode, interval: start.interval, expiresIn: start.expiresIn });
  return keepGitHub(r, "device");
}

export async function githubUseToken(token) {
  const s = structuredClone(getSettings());
  if (isDesktop) await hostAuth()?.githubSetToken({ token });
  Object.assign(s.storage.github, { method: "token", token: isDesktop ? "" : token, refreshToken: "", expiresAt: 0 });
  saveSettings(s);
  return token;
}

// A current GitHub token, renewed when it is about to expire.
export async function githubToken() {
  const g = getSettings().storage.github;
  if (isDesktop) {
    const r = await hostAuth()?.githubToken({ clientId: oauthConfig().githubClientId });
    if (!r?.accessToken) throw new NeedsSignIn("github");
    return r.accessToken;
  }
  if (!g.token || (g.expiresAt && g.expiresAt < Date.now())) throw new NeedsSignIn("github");
  return g.token;
}

export async function githubSignOut() {
  if (isDesktop) await hostAuth()?.githubSignOut();
  const s = structuredClone(getSettings());
  Object.assign(s.storage.github, { method: "", token: "", refreshToken: "", expiresAt: 0 });
  saveSettings(s);
}

// Install page for the GitHub App (choose which repos ReadCraft can use).
export const githubInstallUrl = () => (oauthConfig().githubAppSlug ? `https://github.com/apps/${oauthConfig().githubAppSlug}/installations/new` : "");
