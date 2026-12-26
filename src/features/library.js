// The readcraft/ asset tree.
//
//   readcraft/
//     library/        reading material (PDFs) — user folders allowed
//     knowledge/      notes, highlights, explanations, summaries (one set per book)
//     translations/   saved page translations
//     stories/        visual stories
//
// Users can create folders under any root and move items between folders of the
// same root. The same tree is used when syncing to GitHub or Google Drive.
import { langName } from "../config.js";
import { local } from "../storage/local.js";
import { toMarkdown } from "./knowledge.js";
import { bookName, extOf, mimeOf } from "../formats/types.js";

export const ROOTS = [
  { id: "library", icon: "library", label: "lib.root.library", hint: "lib.root.library.hint" },
  { id: "knowledge", icon: "bookmark", label: "lib.root.knowledge", hint: "lib.root.knowledge.hint" },
  { id: "translations", icon: "languages", label: "lib.root.translations", hint: "lib.root.translations.hint" },
  { id: "stories", icon: "film", label: "lib.root.stories", hint: "lib.root.stories.hint" },
];
const ROOT_IDS = new Set(ROOTS.map((r) => r.id));

export class Library {
  constructor() {
    this.folders = []; // { id, name, root, parent }
    this.placements = {}; // assetKey -> folderId
    this.books = [];
  }

  async load() {
    [this.folders, this.placements, this.books] = await Promise.all([
      local.getMeta("folders").then((v) => v || []),
      local.getMeta("placements").then((v) => v || {}),
      local.listBooks(),
    ]);
    return this;
  }

  save() {
    return Promise.all([local.putMeta("folders", this.folders), local.putMeta("placements", this.placements)]);
  }

  // ----- folders -----
  rootOf(folderId) {
    if (ROOT_IDS.has(folderId)) return folderId;
    return this.folders.find((f) => f.id === folderId)?.root;
  }
  childrenOf(folderId) {
    return this.folders.filter((f) => f.parent === folderId).sort((a, b) => a.name.localeCompare(b.name));
  }
  pathOf(folderId) {
    const chain = [];
    let cur = this.folders.find((f) => f.id === folderId);
    while (cur) {
      chain.unshift(cur);
      cur = this.folders.find((f) => f.id === cur.parent);
    }
    return chain; // excludes the root
  }
  descendants(folderId) {
    const out = [];
    const walk = (id) => this.childrenOf(id).forEach((c) => (out.push(c.id), walk(c.id)));
    walk(folderId);
    return out;
  }
  async createFolder(name, parent) {
    const folder = { id: crypto.randomUUID().slice(0, 8), name: name.trim() || "New folder", root: this.rootOf(parent), parent };
    this.folders.push(folder);
    await this.save();
    return folder;
  }
  async renameFolder(id, name) {
    const f = this.folders.find((x) => x.id === id);
    if (f && name.trim()) f.name = name.trim();
    await this.save();
  }
  async deleteFolder(id) {
    const f = this.folders.find((x) => x.id === id);
    if (!f) return;
    // Items and sub-folders move up to the parent; nothing is deleted.
    for (const [k, v] of Object.entries(this.placements)) if (v === id) this.placements[k] = f.parent;
    for (const c of this.folders) if (c.parent === id) c.parent = f.parent;
    this.folders = this.folders.filter((x) => x.id !== id);
    await this.save();
  }
  canMove(item, folderId) {
    return this.rootOf(folderId) === item.root;
  }
  async move(item, folderId) {
    if (!this.canMove(item, folderId)) return false;
    if (folderId === item.root) delete this.placements[item.key];
    else this.placements[item.key] = folderId;
    await this.save();
    return true;
  }
  async moveFolder(id, parent) {
    const f = this.folders.find((x) => x.id === id);
    if (!f || id === parent || this.descendants(id).includes(parent) || this.rootOf(parent) !== f.root) return false;
    f.parent = parent;
    await this.save();
    return true;
  }

  // ----- items -----
  items() {
    const out = [];
    for (const b of this.books) {
      out.push({ key: `book:${b.id}`, root: "library", kind: "book", book: b, title: b.title, at: b.openedAt || b.addedAt });
      if (b.notes.length) out.push({ key: `knowledge:${b.id}`, root: "knowledge", kind: "knowledge", book: b, title: b.title, count: b.notes.length, at: Date.parse(b.notes.at(-1).createdAt) });
      for (const t of b.translations) {
        out.push({ key: `translation:${b.id}:${t.page}:${t.lang}`, root: "translations", kind: "translation", book: b, data: t, title: `${b.title}`, sub: `p.${t.page} · ${langName(t.lang)}`, at: Date.parse(t.createdAt) });
      }
      for (const s of b.stories) {
        out.push({ key: `story:${b.id}:${s.createdAt}`, root: "stories", kind: "story", book: b, data: s, title: s.title, sub: b.title, at: Date.parse(s.createdAt) });
      }
    }
    for (const it of out) {
      const f = this.placements[it.key];
      it.folder = f && this.folders.some((x) => x.id === f) ? f : it.root;
    }
    return out;
  }
  itemsIn(folderId, { deep = false } = {}) {
    const ids = new Set([folderId, ...(deep ? this.descendants(folderId) : [])]);
    return this.items().filter((i) => ids.has(i.folder));
  }
  countIn(folderId) {
    return this.itemsIn(folderId, { deep: true }).length;
  }

  // The library as files, for connected storage. Each entry: { path, mime, hash, kind,
  // bookId?, content? | load() }. `hash` changes only when the file's content does,
  // so unchanged files are never uploaded again. PDFs use the book id (a content
  // hash) and load their bytes only when they have to be uploaded.
  exportFiles({ updatedAt = 0 } = {}) {
    const files = [];
    const used = new Set();
    const unique = (dir, base, ext) => {
      let path = `${dir}/${base}${ext}`;
      for (let n = 2; used.has(path.toLowerCase()); n++) path = `${dir}/${base} (${n})${ext}`;
      used.add(path.toLowerCase());
      return path;
    };
    const text = (path, content, mime, extra) => files.push({ path, content, mime, hash: hashText(content), ...extra });
    const dirOf = (it) => [it.root, ...this.pathOf(it.folder).map((f) => safeName(f.name))].join("/");
    const pdfPaths = {};
    const storyImages = {}; // `${bookId}:${createdAt}:${i}` -> path

    for (const it of this.items()) {
      const b = it.book;
      const base = safeName(bookName(b.title));
      const dir = dirOf(it);
      if (it.kind === "book") {
        const path = unique(dir, base, `.${extOf(b.format)}`);
        pdfPaths[b.id] = path;
        files.push({ path, mime: mimeOf(b.format || "pdf"), hash: `pdf:${b.id}`, kind: "pdf", bookId: b.id, load: () => local.getFile(b.id) });
      } else if (it.kind === "knowledge") {
        text(unique(dir, base, ".md"), toMarkdown(b, { stamp: false }), "text/markdown", { kind: "knowledge", bookId: b.id });
      } else if (it.kind === "translation") {
        const tr = it.data;
        const path = unique(dir, `${base} – p${tr.page} – ${safeName(langName(tr.lang))}`, ".md");
        text(path, `# ${b.title} — page ${tr.page} (${langName(tr.lang)})\n\n${tr.text}\n`, "text/markdown", { kind: "translation", bookId: b.id });
      } else if (it.kind === "story") {
        const st = it.data;
        const folder = unique(dir, `${safeName(st.title)} (${st.createdAt.slice(0, 10)})`, "");
        const lines = [`# ${st.title}`, "", `From *${b.title}*, pages ${st.from}–${st.to}${st.style ? ` · ${st.style}` : ""}.`, ""];
        st.panels.forEach((p, i) => {
          const img = dataUrlBytes(p.image);
          if (img) {
            const path = `${folder}/panel-${i + 1}.${img.ext}`;
            storyImages[`${b.id}:${st.createdAt}:${i}`] = path;
            files.push({ path, mime: img.mime, hash: `img:${hashText(p.image)}`, kind: "image", bookId: b.id, load: img.load });
            lines.push(`![Panel ${i + 1}](panel-${i + 1}.${img.ext})`, "");
          }
          lines.push(`**${i + 1}. ${p.caption || ""}**`, "", p.narration || "", "");
        });
        text(`${folder}/story.md`, lines.join("\n"), "text/markdown", { kind: "story", bookId: b.id });
      }
    }

    // App data, so another device (or a fresh install) gets everything back.
    for (const b of this.books) {
      const record = remoteRecord(b, (createdAt, i) => storyImages[`${b.id}:${createdAt}:${i}`]);
      text(`${DATA_DIR}/books/${b.id}.json`, JSON.stringify(record, null, 2), "application/json", { kind: "data", bookId: b.id });
    }
    const index = {
      format: "readcraft.library.v2",
      updatedAt,
      folders: this.folders,
      placements: this.placements,
      books: this.books.map((b) => ({ id: b.id, title: b.title, pdf: pdfPaths[b.id] })),
    };
    text(`${DATA_DIR}/library.json`, JSON.stringify(index, null, 2), "application/json", { kind: "index" });
    return files;
  }

  // Folder for a remote directory ("library/Physics/Optics"), created if missing.
  async folderForDir(dir) {
    const [root, ...names] = dir.split("/");
    if (!ROOT_IDS.has(root)) return null;
    let cur = root;
    let made = false;
    for (const name of names) {
      let f = this.childrenOf(cur).find((x) => safeName(x.name) === name);
      if (!f) {
        f = { id: crypto.randomUUID().slice(0, 8), name, root, parent: cur };
        this.folders.push(f);
        made = true;
      }
      cur = f.id;
    }
    if (made) await this.save();
    return cur;
  }
}

export const DATA_DIR = ".readcraft";

// What a book looks like in connected storage: no reading position (it changes
// on every scroll and stays per device), story pictures as separate files.
export function remoteRecord(b, imagePath = () => null) {
  const { lastPage, openedAt, ...rest } = b;
  return {
    format: "readcraft.book.v2",
    ...rest,
    stories: b.stories.map((st) => ({
      ...st,
      panels: st.panels.map(({ loading, ...p }, i) => {
        const path = imagePath(st.createdAt, i);
        return path ? { ...p, image: undefined, imageFile: path } : p;
      }),
    })),
  };
}

// File and folder names that work on Drive, GitHub, Windows, macOS and Linux.
export function safeName(name) {
  const s = String(name)
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return s && !/^\.+$/.test(s) ? s : "Untitled";
}

// Short, fast content fingerprint (FNV-1a) for change detection only.
export function hashText(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}:${str.length}`;
}

// Story pictures generated as data: URLs become image files (decoded only on upload).
function dataUrlBytes(url) {
  const m = typeof url === "string" && url.match(/^data:(image\/(png|jpe?g|webp|gif));base64,/);
  if (!m) return null;
  const load = () => {
    const bin = atob(url.slice(m[0].length));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };
  return { mime: m[1], ext: m[2] === "jpeg" ? "jpg" : m[2], load };
}
