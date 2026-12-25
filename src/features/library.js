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
import { slugify, toJson, toMarkdown } from "./knowledge.js";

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

  // Flatten to files for sync: [{ path, content: string | Uint8Array, mime }]
  async exportTree({ includePdfs = false } = {}) {
    const files = [];
    const dirOf = (it) => [it.root, ...this.pathOf(it.folder).map((f) => slugify(f.name))].join("/");
    for (const it of this.items()) {
      const slug = slugify(it.book.title);
      const dir = dirOf(it);
      if (it.kind === "book" && includePdfs && it.book.source.type !== "github") {
        const bytes = await local.getFile(it.book.id);
        if (bytes) files.push({ path: `${dir}/${slug}.pdf`, content: bytes, mime: "application/pdf" });
      }
      if (it.kind === "knowledge") {
        files.push({ path: `${dir}/${slug}.md`, content: toMarkdown(it.book), mime: "text/markdown" });
        files.push({ path: `${dir}/${slug}.json`, content: toJson(it.book), mime: "application/json" });
      }
      if (it.kind === "translation") {
        const t = it.data;
        files.push({ path: `${dir}/${slug}-p${t.page}-${t.lang}.md`, content: `# ${it.book.title} — page ${t.page} (${langName(t.lang)})\n\n${t.text}\n`, mime: "text/markdown" });
      }
      if (it.kind === "story") {
        const { panels, ...rest } = it.data;
        const clean = { ...rest, book: it.book.title, panels: panels.map(({ image, ...p }) => p) };
        files.push({ path: `${dir}/${slugify(it.data.title)}-${it.data.createdAt.slice(0, 10)}.json`, content: JSON.stringify(clean, null, 2), mime: "application/json" });
      }
    }
    files.push({
      path: "library.json",
      content: JSON.stringify({ format: "readcraft.library.v1", folders: this.folders, placements: this.placements, books: this.books.map((b) => ({ id: b.id, title: b.title, source: b.source, pages: b.pages })) }, null, 2),
      mime: "application/json",
    });
    return files;
  }
}
