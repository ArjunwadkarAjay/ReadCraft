// Keeps the readcraft/ folder in connected storage (Google Drive or GitHub) in step
// with the library on this device.
//
// Push: every change (a note, a summary, a translation, a story, a moved or deleted
// item, a new folder) is saved a few seconds later into its folder:
//   library/…        PDFs                     knowledge/…     notes, summaries (.md)
//   translations/…   saved translations (.md) stories/…/      story.md + panel pictures
//   .readcraft/      app data, so other devices get everything back
// Only files whose content changed are written; moves reuse the stored file.
//
// Pull: on connect, at start, when the app comes back into view and on "Sync now":
// books, notes and folders saved from other devices come in, PDFs added to the
// library folder appear as books (downloaded when first opened), and folders made
// in Drive or the repo appear as folders.
//
// A manifest (path → content fingerprint, per connected location) records what was
// last saved, so a file missing on one side can be told apart as new or deleted,
// and ReadCraft only ever removes files it wrote itself.
import { getSettings, saveSettings } from "../config.js";
import { DATA_DIR, hashText, safeName } from "../features/library.js";
import { NeedsSignIn, githubToken, googleToken } from "./auth.js";
import { local, newBook, onLocalChange } from "./local.js";
import { driveRemote } from "./remote/gdrive.js";
import { githubRemote } from "./remote/github.js";
import { BOOK_RE, bookName } from "../formats/types.js";

const ROOTS = ["library", "knowledge", "translations", "stories"];
const PUSH_DELAY = 3000;
const PULL_EVERY = 2 * 60_000;

// ---------- status (read by the storage pill and Settings) ----------
let state = { status: "off", target: "local", lastSync: 0, message: "", pending: false };
const listeners = new Set();
const setState = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
export const syncState = { get: () => state, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) };

let library = null;
let onPulled = () => {};
export function initSync(lib, { pulled } = {}) {
  library = lib;
  if (pulled) onPulled = pulled;
  onLocalChange(() => connected() && schedulePush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && connected() && Date.now() - lastPull > PULL_EVERY) syncNow().catch(() => {});
  });
  window.addEventListener("online", () => connected() && syncNow().catch(() => {}));
  refreshTarget();
  if (connected()) syncNow().catch(() => {});
}

export function connected(s = getSettings()) {
  const st = s.storage;
  if (st.target === "gdrive") return Boolean(st.gdrive.rootId);
  if (st.target === "github") return Boolean(st.github.repo && st.github.method);
  return false;
}
export function refreshTarget() {
  const s = getSettings().storage;
  setState({ target: connected() ? s.target : "local", status: connected() ? (state.status === "off" ? "idle" : state.status) : "off" });
}

function manifestKey() {
  const st = getSettings().storage;
  return st.target === "gdrive" ? `sync:gdrive:${st.gdrive.rootId}` : `sync:github:${st.github.repo}@${st.github.branch}/${st.github.folder}`;
}
async function loadManifest() {
  return (await local.getMeta(manifestKey())) || { files: {}, revs: {}, dirs: [] };
}

// The connected location as a remote (list/read/apply), with a fresh token.
let current = null; // { key, remote, listing }
async function openRemote() {
  const st = getSettings().storage;
  const key = manifestKey();
  if (current?.key === key) return current.remote;
  const remote =
    st.target === "gdrive"
      ? driveRemote({ getToken: (o) => googleToken(o), rootId: st.gdrive.rootId })
      : githubRemote({ token: await githubToken(), repo: st.github.repo, branch: st.github.branch || "main", folder: st.github.folder || "readcraft" });
  current = { key, remote, listing: null };
  return remote;
}
export const forgetRemote = () => (current = null);

// ---------- scheduling ----------
let pushTimer = 0;
let running = null;
let again = false;
let lastPull = 0;
function schedulePush() {
  setState({ pending: true });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow({ pull: false }).catch(() => {}), PUSH_DELAY);
}

// Pull (unless pull: false), then push. Concurrent calls share one run.
export function syncNow({ pull = true } = {}) {
  if (!connected()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(pushTimer);
  running = (async () => {
    setState({ status: "syncing", message: "" });
    try {
      if (getSettings().storage.target === "github") current = null; // pick up a renewed token
      const remote = await openRemote();
      const listing = await remote.list();
      current.listing = listing;
      const m = await loadManifest();
      if (pull) {
        const changedIds = await pullFrom(remote, listing, m);
        lastPull = Date.now();
        if (changedIds) await onPulled(changedIds);
      }
      await pushTo(remote, listing, m);
      await local.putMeta(manifestKey(), m);
      setState({ status: "idle", lastSync: Date.now(), pending: false });
    } catch (e) {
      const signin = e.needsSignIn || e.status === 401;
      setState({ status: signin ? "signin" : navigator.onLine === false ? "offline" : "error", message: e.message });
      throw signin && !e.needsSignIn ? new NeedsSignIn(getSettings().storage.target, e.message) : e;
    } finally {
      running = null;
    }
    if (again) {
      again = false;
      return syncNow({ pull: false });
    }
  })();
  return running;
}

// ---------- pull ----------
const decode = (bytes) => new TextDecoder().decode(bytes);
const dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const bookIdFromData = (p) => p.slice(`${DATA_DIR}/books/`.length, -".json".length);
const isStoryDir = (dir, files) => files.has(`${dir}/story.md`);

async function pullFrom(remote, listing, m) {
  const files = new Map(listing.files.map((f) => [f.path, f]));
  const changedIds = new Set();
  let libraryChanged = false;
  await library.load();

  // Books saved from other devices (or changed there).
  for (const f of listing.files) {
    if (!f.path.startsWith(`${DATA_DIR}/books/`) || !f.path.endsWith(".json")) continue;
    if (f.rev && m.revs[f.path] === f.rev) continue;
    const id = bookIdFromData(f.path);
    const mine = await local.getBook(id);
    if (!mine && m.files[f.path]) continue; // deleted here: the push removes it there
    let theirs;
    try {
      theirs = JSON.parse(decode(await remote.read(f.path)));
    } catch {
      continue;
    }
    m.revs[f.path] = f.rev;
    if (mine && (theirs.updatedAt || 0) <= (mine.updatedAt || 0)) continue;
    const { format, ...data } = theirs;
    const book = { ...newBook({ id, title: data.title, source: data.source }), ...data, lastPage: mine?.lastPage || 1, openedAt: mine?.openedAt || data.addedAt || Date.now(), pages: mine?.pages || data.pages || 0 };
    for (const st of book.stories || []) {
      for (const p of st.panels || []) {
        if (p.imageFile && files.has(p.imageFile)) p.image = await toDataUrl(await remote.read(p.imageFile).catch(() => null), p.imageFile);
        delete p.imageFile;
      }
    }
    await local.putBook(book, { quiet: true });
    changedIds.add(id);
  }

  // Books deleted on another device.
  for (const b of library.books) {
    const p = `${DATA_DIR}/books/${b.id}.json`;
    if (m.files[p] && !files.has(p)) {
      await local.deleteBook(b.id, { quiet: true });
      for (const k of Object.keys(m.files)) if (m.files[k] === `pdf:${b.id}`) delete m.files[k];
      delete m.files[p];
      changedIds.add(b.id);
    }
  }

  // Folders and placements, if changed elsewhere more recently.
  const indexFile = files.get(`${DATA_DIR}/library.json`);
  let index = null;
  if (indexFile) {
    try {
      index = JSON.parse(decode(await remote.read(indexFile.path)));
    } catch {
      index = null;
    }
  }
  const mineAt = (await local.getMeta("libraryUpdatedAt")) || 0;
  const firstTime = indexFile && !(indexFile.path in m.revs);
  if (index && firstTime) {
    // First sync with a location that already has a library: keep both.
    const ids = new Set(library.folders.map((f) => f.id));
    await local.putMeta("folders", [...library.folders, ...(index.folders || []).filter((f) => !ids.has(f.id))], { quiet: true });
    await local.putMeta("placements", { ...(index.placements || {}), ...library.placements }, { quiet: true });
    libraryChanged = true;
  } else if (index && (index.updatedAt || 0) > mineAt && m.revs[indexFile.path] !== indexFile.rev) {
    // Changed elsewhere more recently than here: theirs wins.
    await local.putMeta("folders", index.folders || [], { quiet: true });
    await local.putMeta("placements", index.placements || {}, { quiet: true });
    await local.putMeta("libraryUpdatedAt", index.updatedAt, { quiet: true });
    libraryChanged = true;
  }
  if (indexFile) m.revs[indexFile.path] = indexFile.rev;
  // Where each book's PDF is stored, for books that came from another device.
  for (const b of index?.books || []) if (b.pdf && files.has(b.pdf) && !m.files[b.pdf]) m.files[b.pdf] = `pdf:${b.id}`;
  await library.load();

  // PDFs added straight into the library folder (in Drive or the repo).
  const known = new Set([...Object.keys(m.files), ...(index?.books || []).map((b) => b.pdf).filter(Boolean)]);
  for (const f of listing.files) {
    if (!f.path.startsWith("library/") || !BOOK_RE.test(f.path) || known.has(f.path)) continue;
    const id = `remote-${hashText(f.path).replace(/[^\w]/g, "")}`;
    if (!(await local.getBook(id))) {
      const title = f.path.split("/").pop();
      await local.putBook({ ...newBook({ id, title, source: { type: "remote", path: f.path } }), addedAt: Date.now(), openedAt: 0 }, { quiet: true });
      const folder = await library.folderForDir(dirOf(f.path));
      if (folder && folder !== "library") library.placements[`book:${id}`] = folder;
      changedIds.add(id);
    }
    m.files[f.path] = `pdf:${id}`;
    m.revs[f.path] = f.rev;
  }

  // Folders made in Drive or the repo.
  const dirs = new Set(listing.dirs.map((d) => d.path));
  for (const f of listing.files) for (let d = dirOf(f.path); d; d = dirOf(d)) dirs.add(d);
  const knownDirs = new Set(m.dirs || []);
  for (const d of [...dirs].sort()) {
    const root = d.split("/")[0];
    // Skip roots, folders already known (or deleted here) and a story's own folder.
    if (!ROOTS.includes(root) || d === root || knownDirs.has(d) || isStoryDir(d, files) || [...dirs].some((s) => d.startsWith(`${s}/`) && isStoryDir(s, files))) continue;
    const exists = library.folders.some((x) => [x.root, ...library.pathOf(x.id).map((y) => safeName(y.name))].join("/") === d);
    if (!exists) {
      await library.folderForDir(d);
      libraryChanged = true;
    }
  }
  await library.save();
  if (libraryChanged || changedIds.size) {
    await local.putMeta("libraryUpdatedAt", Math.max(mineAt, index?.updatedAt || 0), { quiet: true });
    return [...changedIds];
  }
  return null;
}

async function toDataUrl(bytes, path) {
  if (!bytes) return null;
  const ext = path.split(".").pop().toLowerCase();
  const mime = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[ext] || "image/png";
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(new Blob([bytes], { type: mime }));
  });
}

// ---------- push ----------
async function pushTo(remote, listing, m) {
  await library.load();
  const uploadPdfs = getSettings().storage.uploadPdfs !== false;
  const updatedAt = (await local.getMeta("libraryUpdatedAt")) || 0;
  const files = library.exportFiles({ updatedAt }).filter((f) => uploadPdfs || f.kind !== "pdf" || m.files[f.path]);
  const there = new Set(listing.files.map((f) => f.path));
  const wanted = new Map(files.map((f) => [f.path, f]));
  const removed = Object.keys(m.files).filter((p) => !wanted.has(p) && there.has(p));
  const put = [];
  const move = [];
  for (const f of files) {
    if (m.files[f.path] === f.hash && there.has(f.path)) continue;
    // Same content elsewhere that is going away: a move, nothing to upload.
    const from = (f.kind === "pdf" || f.kind === "image") && removed.find((p) => m.files[p] === f.hash);
    if (from) {
      removed.splice(removed.indexOf(from), 1);
      move.push({ from, to: f.path, hash: f.hash });
      continue;
    }
    const content = f.content ?? (await f.load());
    if (content == null) continue; // a PDF that is only in storage and not downloaded here
    put.push({ path: f.path, content, mime: f.mime, hash: f.hash });
  }

  // Folders: Drive keeps empty ones, so new folders show up there straight away.
  const folderDirs = library.folders.map((x) => [x.root, ...library.pathOf(x.id).map((y) => safeName(y.name))].join("/"));
  const remoteDirs = new Set(listing.dirs.map((d) => d.path));
  const addDirs = remote.kind === "gdrive" ? folderDirs.filter((d) => !remoteDirs.has(d)) : [];
  const keepDirs = new Set([...folderDirs, ...[...wanted.keys()].map(dirOf)]);
  for (const d of [...keepDirs]) for (let p = dirOf(d); p; p = dirOf(p)) keepDirs.add(p);
  const delDirs = remote.kind === "gdrive" ? (m.dirs || []).filter((d) => !keepDirs.has(d) && remoteDirs.has(d)).sort((a, b) => b.length - a.length) : [];

  if (put.length || move.length || removed.length || addDirs.length || delDirs.length) {
    const parts = [put.length && `save ${put.length}`, move.length && `move ${move.length}`, removed.length && `remove ${removed.length}`].filter(Boolean);
    await remote.apply({ put, move, del: removed, dirs: addDirs, delDirs }, `ReadCraft: ${parts.join(", ") || "update folders"}`);
  }
  for (const f of put) (m.files[f.path] = f.hash), delete m.revs[f.path];
  for (const mv of move) (m.files[mv.to] = mv.hash), delete m.files[mv.from];
  for (const p of removed) delete m.files[p], delete m.revs[p];
  // Forget entries for files that are gone on both sides.
  for (const p of Object.keys(m.files)) if (!wanted.has(p) && !there.has(p)) delete m.files[p];
  m.dirs = [...new Set(folderDirs)];
}

// ---------- books that are only in storage ----------
// Download a book's PDF on first open; returns its bytes (or null).
export async function fetchBookFile(book) {
  if (!connected()) return null;
  const m = await loadManifest();
  const path = Object.keys(m.files).find((p) => m.files[p] === `pdf:${book.id}`) || book.source?.path;
  if (!path) return null;
  const remote = await openRemote();
  if (!current.listing) current.listing = await remote.list();
  const bytes = await remote.read(path);
  await local.putFile(book.id, bytes);
  return bytes;
}

// Google Drive: copy picked files into the library folder (on Drive's side) and
// add them as books. folderDir: e.g. "library/Physics".
export async function addFromDrivePicks(picks, folderId, folderDir) {
  const remote = await openRemote();
  if (!current.listing) current.listing = await remote.list();
  const m = await loadManifest();
  const taken = new Set(current.listing.files.map((f) => f.path.toLowerCase()));
  const ids = [];
  for (const p of picks) {
    const base = safeName(bookName(p.name));
    const ext = BOOK_RE.exec(p.name)?.[0] || ".pdf";
    let path = `${folderDir}/${base}${ext}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folderDir}/${base} (${n})${ext}`;
    taken.add(path.toLowerCase());
    const copy = await remote.copyIn(p.id, path);
    const id = `gdrive-${copy.id}`;
    await local.putBook({ ...newBook({ id, title: p.name, source: { type: "remote", path } }), openedAt: 0 }, { quiet: true });
    if (folderId && folderId !== "library") library.placements[`book:${id}`] = folderId;
    m.files[path] = `pdf:${id}`;
    m.revs[path] = copy.rev;
    ids.push(id);
  }
  await library.save();
  await local.putMeta(manifestKey(), m);
  return ids;
}

// ---------- connect / disconnect ----------
export function setTarget(target, patch = {}) {
  const s = structuredClone(getSettings());
  s.storage.target = target;
  if (target !== "local") Object.assign(s.storage[target], patch);
  saveSettings(s);
  forgetRemote();
  refreshTarget();
}
