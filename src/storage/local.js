// App-facing storage API. It runs on a pluggable backend:
//   • web     → IndexedDB in this browser (default, no account needed)
//   • desktop → the host's file system, via window.readcraftHost.storage (same contract)
import { host } from "../platform.js";
import { createIndexedDbBackend } from "./backends/indexeddb.js";
import { protectBackend, vaultHooks } from "./vault.js";

// With a passphrase set (storage/vault.js), everything is encrypted on its way in.
const rawBackend = host?.storage ?? createIndexedDbBackend();
const backend = protectBackend(rawBackend);
vaultHooks({ raw: rawBackend });
export const storageKind = backend.kind || (host ? "desktop" : "indexeddb");

// Change notifications for the sync engine: fn({ type: "book" | "library", id }).
const changeListeners = new Set();
export const onLocalChange = (fn) => (changeListeners.add(fn), () => changeListeners.delete(fn));
const changed = (e) => changeListeners.forEach((fn) => fn(e));

// What makes a book "changed" for syncing. The reading position is left out, so
// turning pages never causes an upload.
const contentOf = (b) => JSON.stringify([b.title, b.notes, b.translations, b.stories, b.chat, b.talk, b.marks, b.rotation]);
const LIBRARY_META = new Set(["folders", "placements"]);

export const local = {
  listBooks: () => backend.list("books"),
  getBook: (id) => backend.get("books", id),
  // quiet: write without marking a change (used when applying remote data).
  async putBook(book, { quiet = false } = {}) {
    if (!quiet) {
      const prev = await backend.get("books", book.id);
      if (!prev || contentOf(prev) !== contentOf(book)) {
        book.updatedAt = Date.now();
        await backend.put("books", book.id, book);
        return changed({ type: "book", id: book.id });
      }
    }
    return backend.put("books", book.id, book);
  },
  deleteBook: async (id, { quiet = false } = {}) => {
    await backend.delete("books", id);
    await backend.delete("files", id);
    if (!quiet) changed({ type: "book", id, deleted: true });
  },
  getFile: (id) => backend.get("files", id),
  putFile: (id, bytes) => backend.put("files", id, bytes),
  getMeta: (key) => backend.get("meta", key),
  async putMeta(key, value, { quiet = false } = {}) {
    await backend.put("meta", key, value);
    if (LIBRARY_META.has(key) && !quiet) {
      await backend.put("meta", "libraryUpdatedAt", Date.now());
      changed({ type: "library" });
    }
  },
  usage: () => backend.usage?.() ?? Promise.resolve({ used: 0, quota: 0, persisted: true, location: null }),
  persist: () => backend.persist?.() ?? Promise.resolve(true),

  // ----- backup (works the same on every backend) -----
  async exportAll({ settings } = {}) {
    const [books, fileKeys, metaKeys] = await Promise.all([backend.list("books"), backend.keys("files"), backend.keys("meta")]);
    const files = {};
    for (const k of fileKeys) files[k] = bytesToBase64(await backend.get("files", k));
    const meta = {};
    // Search text and vectors are rebuilt from the books, so they stay out of backups.
    for (const k of metaKeys) if (!/^(text|vec)-/.test(k)) meta[k] = await backend.get("meta", k);
    return { format: "readcraft.backup.v1", exportedAt: new Date().toISOString(), books, files, meta, settings };
  },

  async importAll(data, { replace = false } = {}) {
    if (data?.format !== "readcraft.backup.v1") throw new Error("Not a ReadCraft backup file");
    if (replace) await this.clear();
    for (const b of data.books || []) await this.putBook(b);
    for (const [k, v] of Object.entries(data.files || {})) await this.putFile(k, base64ToBytes(v));
    for (const [k, v] of Object.entries(data.meta || {})) {
      if (!replace && k === "folders") {
        const existing = (await this.getMeta("folders")) || [];
        const ids = new Set(existing.map((f) => f.id));
        await this.putMeta(k, [...existing, ...v.filter((f) => !ids.has(f.id))]);
      } else if (!replace && k === "placements") {
        await this.putMeta(k, { ...((await this.getMeta(k)) || {}), ...v });
      } else await this.putMeta(k, v);
    }
    return { books: data.books?.length || 0 };
  },

  async clear() {
    for (const s of ["books", "files", "meta"]) await backend.clear(s);
  },
};

export function newBook({ id, title, source }) {
  return {
    id,
    title,
    source, // { type: "local" | "github" | "gdrive" | "url", ref }
    addedAt: Date.now(),
    openedAt: Date.now(),
    pages: 0,
    lastPage: 1,
    notes: [], // knowledge items
    translations: [], // { page, lang, text, createdAt }
    stories: [], // { title, panels, createdAt }
  };
}

export async function hashBytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
