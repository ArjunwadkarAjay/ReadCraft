// Minimal IndexedDB wrapper: "books" (metadata + knowledge) and "files" (PDF bytes).
const DB_NAME = "readcraft";
let dbPromise;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("books", { keyPath: "id" });
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

export const local = {
  listBooks: () => tx("books", "readonly", (s) => s.getAll()),
  getBook: (id) => tx("books", "readonly", (s) => s.get(id)),
  putBook: (book) => tx("books", "readwrite", (s) => s.put(book)),
  deleteBook: async (id) => {
    await tx("books", "readwrite", (s) => s.delete(id));
    await tx("files", "readwrite", (s) => s.delete(id));
  },
  getFile: (id) => tx("files", "readonly", (s) => s.get(id)),
  putFile: (id, bytes) => tx("files", "readwrite", (s) => s.put(bytes, id)),
};

export function newBook({ id, title, source }) {
  return {
    id,
    title,
    source, // { type: "local" | "github" | "gdrive" | "url", ref }
    addedAt: Date.now(),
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
