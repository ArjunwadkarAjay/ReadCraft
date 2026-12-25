// Connecting and disconnecting storage (used by Settings and the Add dialog).
import { getSettings, oauthConfig } from "../config.js";
import { safeName } from "../features/library.js";
import { t } from "../i18n/index.js";
import { isDesktop } from "../platform.js";
import * as auth from "../storage/auth.js";
import { driveClient } from "../storage/remote/gdrive.js";
import { createRepo, githubUser } from "../storage/remote/github.js";
import { addFromDrivePicks, connected, setTarget, syncNow } from "../storage/sync.js";
import { library, openSettings, reloadLibrary } from "./actions.js";
import { app, dismissToast, toast } from "./store.js";

const drive = () => driveClient((o) => auth.googleToken(o));

// ---------- Google Drive ----------
export async function connectDrive() {
  await auth.googleSignIn();
  const c = drive();
  const [user, root] = await Promise.all([c.about(), c.ensureRoot()]);
  const parent = root.parents?.[0] ? await c.get(root.parents[0]).catch(() => null) : null;
  setTarget("gdrive", {
    account: { name: user.displayName, email: user.emailAddress, photo: user.photoLink || "" },
    rootId: root.id,
    rootName: root.name,
    parentName: parent?.name || "My Drive",
  });
  await firstSync("Google Drive");
}

// Move the readcraft folder somewhere else in Drive (web: Google's folder picker).
export async function changeDriveLocation() {
  app.set({ settingsOpen: false }); // the picker can't show above an open dialog
  try {
    const [folder] = await auth.pickFromDrive({ folders: true });
    if (!folder) return;
    const g = getSettings().storage.gdrive;
    const c = drive();
    const root = await c.get(g.rootId);
    await c.call(`/files/${g.rootId}?addParents=${folder.id}&removeParents=${(root.parents || []).join(",")}&fields=id`, { method: "PATCH", body: "{}" });
    setTarget("gdrive", { parentName: folder.name });
    toast(t("conn.moved", { place: `${folder.name} › ${g.rootName}` }), "success");
  } finally {
    openSettings("storage");
  }
}

// Add PDFs from anywhere in the user's Drive (web), copied into the library folder.
export async function addFromDrive(folderId) {
  app.set({ addOpen: false });
  const picks = await auth.pickFromDrive();
  if (!picks.length) return;
  const dir = ["library", ...library.pathOf(folderId).map((f) => safeName(f.name))].join("/");
  await addFromDrivePicks(picks, folderId, dir);
  await reloadLibrary();
  toast(t("conn.added", { n: picks.length }), "success");
  syncNow({ pull: false }).catch(() => {});
}

// ---------- GitHub ----------
// Signs in; returns the account. The repository is chosen next (chooseRepo).
export async function signInGitHub(method, { onCode, token } = {}) {
  if (method === "oauth") await auth.githubSignInWeb();
  else if (method === "device") await auth.githubSignInDevice(onCode);
  else {
    const user = await githubUser(token.trim()).catch(() => {
      throw new Error(t("conn.badToken"));
    });
    await auth.githubUseToken(token.trim());
    return user;
  }
  return githubUser(await auth.githubToken());
}

export async function createLibraryRepo(name) {
  return createRepo(await auth.githubToken(), name.trim());
}

export async function chooseRepo({ repo, branch, folder, account }) {
  setTarget("github", { repo, branch: branch || "main", folder: (folder || "readcraft").replace(/^\/+|\/+$/g, ""), account });
  await firstSync("GitHub");
}

// ---------- shared ----------
async function firstSync(where) {
  const id = toast(t("conn.syncing", { target: where }), "info", { sticky: true });
  try {
    await syncNow();
    toast(t("conn.connected", { target: where }), "success");
  } finally {
    dismissToast(id);
  }
}

export async function disconnect() {
  const target = getSettings().storage.target;
  if (target === "gdrive") await auth.googleSignOut();
  if (target === "github") await auth.githubSignOut();
  setTarget("local");
  toast(t("conn.disconnected"), "success");
}

export const setupState = () => {
  const c = oauthConfig();
  return {
    google: auth.googleReady(),
    picker: !isDesktop && Boolean(c.googleApiKey),
    github: auth.githubMethods(),
    githubInstall: auth.githubInstallUrl(),
  };
};
export { connected };
