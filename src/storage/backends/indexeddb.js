// Browser storage backend (default). Implements the StorageBackend contract:
//   list(store) · get(store, key) · put(store, key, value) · delete(store, key) · keys(store) · clear(store)
// Stores: "books" (JSON), "files" (Uint8Array), "meta" (JSON).
const DB_NAME = "readcraft";
const DB_VERSION = 2;

export function createIndexedDbBackend() {
  let dbPromise;
  const db = () =>
    (dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        // v1 used an in-line keyPath for books; v2 keeps it for compatibility.
        if (!d.objectStoreNames.contains("books")) d.createObjectStore("books", { keyPath: "id" });
        if (!d.objectStoreNames.contains("files")) d.createObjectStore("files");
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));

  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r?.result);
      t.onerror = () => reject(t.error);
    });
  }
  const inline = (store) => store === "books";

  return {
    kind: "indexeddb",
    list: (store) => tx(store, "readonly", (s) => s.getAll()),
    keys: (store) => tx(store, "readonly", (s) => s.getAllKeys()),
    get: (store, key) => tx(store, "readonly", (s) => s.get(key)),
    put: (store, key, value) => tx(store, "readwrite", (s) => (inline(store) ? s.put(value) : s.put(value, key))),
    delete: (store, key) => tx(store, "readwrite", (s) => s.delete(key)),
    clear: (store) => tx(store, "readwrite", (s) => s.clear()),
    async usage() {
      const est = (await navigator.storage?.estimate?.()) || {};
      return { used: est.usage || 0, quota: est.quota || 0, persisted: (await navigator.storage?.persisted?.()) || false, location: null };
    },
    persist: () => navigator.storage?.persist?.() ?? Promise.resolve(false),
  };
}
