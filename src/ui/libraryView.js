// Library view: readcraft/ folder tree, breadcrumbs, grid of folders + items,
// drag-and-drop and "Move to…" between folders of the same section.
import { ROOTS } from "../features/library.js";
import { currentLocale, t } from "../i18n/index.js";
import { $, $$, cover, esc, hue, timeAgo, toast } from "./dom.js";
import { ask, confirmAsk, openMenu } from "./dialogs.js";
import { icon } from "./icons.js";

const KIND_ICON = { book: "book", knowledge: "bookmark", translation: "languages", story: "film" };

export function createLibraryView({ library, onOpen, onAdd, onDelete, onConnect }) {
  const view = { folder: "library", query: "", sort: "recent", expanded: new Set(ROOTS.map((r) => r.id)) };
  const el = {
    tree: $("#lib-tree"),
    crumbs: $("#lib-crumbs"),
    grid: $("#lib-grid"),
    hero: $("#lib-hero"),
    search: $("#lib-search"),
    add: $("#lib-add"),
    newFolder: $("#lib-newfolder"),
    sort: $("#lib-sort"),
    roots: $("#lib-roots"),
  };

  const rootMeta = (id) => ROOTS.find((r) => r.id === id);
  const folderName = (id) => (rootMeta(id) ? t(rootMeta(id).label) : library.folders.find((f) => f.id === id)?.name || "");

  // ----- tree -----
  function treeNode(id, depth) {
    const kids = library.childrenOf(id);
    const isRoot = Boolean(rootMeta(id));
    const open = view.expanded.has(id);
    const active = view.folder === id;
    return `<div class="tree-node" style="--d:${depth}">
      <div class="tree-row ${active ? "active" : ""}" data-folder="${id}" ${isRoot ? "" : 'draggable="true"'}>
        <button class="tree-caret ${kids.length ? "" : "leaf"} ${open ? "open" : ""}" data-toggle="${id}" tabindex="-1">${icon("chevronRight", 14)}</button>
        ${icon(isRoot ? rootMeta(id).icon : "folder", 18)}
        <span class="tree-label">${esc(folderName(id))}</span>
        <span class="count">${library.countIn(id) || ""}</span>
      </div>
      ${open && kids.length ? `<div class="tree-kids">${kids.map((k) => treeNode(k.id, depth + 1)).join("")}</div>` : ""}
    </div>`;
  }

  function renderTree() {
    el.tree.innerHTML = ROOTS.map((r) => treeNode(r.id, 0)).join("");
    $$(".tree-row", el.tree).forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-toggle]")) return;
        go(row.dataset.folder);
      });
      bindDrop(row, row.dataset.folder);
      if (row.draggable) row.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/rc-folder", row.dataset.folder));
    });
    $$("[data-toggle]", el.tree).forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.toggle;
        view.expanded.has(id) ? view.expanded.delete(id) : view.expanded.add(id);
        renderTree();
      }),
    );
  }

  // ----- drag and drop -----
  function bindDrop(target, folderId) {
    target.addEventListener("dragover", (e) => {
      const types = e.dataTransfer.types;
      if (types.includes("text/rc-item") || types.includes("text/rc-folder")) {
        e.preventDefault();
        target.classList.add("drop-over");
      }
    });
    target.addEventListener("dragleave", () => target.classList.remove("drop-over"));
    target.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      target.classList.remove("drop-over");
      const key = e.dataTransfer.getData("text/rc-item");
      const fid = e.dataTransfer.getData("text/rc-folder");
      if (key) {
        const item = library.items().find((i) => i.key === key);
        if (item) await moveItem(item, folderId);
      } else if (fid) {
        if (await library.moveFolder(fid, folderId)) {
          toast(t("lib.moved", { name: folderName(folderId) }), "success");
          render();
        } else toast(t("lib.cantMove"), "error");
      }
    });
  }

  async function moveItem(item, folderId) {
    if (!library.canMove(item, folderId)) return toast(t("lib.cantMove"), "error");
    await library.move(item, folderId);
    toast(t("lib.moved", { name: folderName(folderId) }), "success");
    render();
  }

  function moveMenu(anchor, item) {
    const opts = [];
    const walk = (id, depth) => {
      opts.push({ icon: depth ? "folder" : rootMeta(id).icon, label: `${"  ".repeat(depth)}${folderName(id)}`, disabled: item.folder === id, action: () => moveItem(item, id) });
      library.childrenOf(id).forEach((c) => walk(c.id, depth + 1));
    };
    walk(item.root, 0);
    openMenu(anchor, [{ header: t("lib.moveTo") }, ...opts, { sep: true }, { icon: "folderPlus", label: t("lib.newFolderHere"), action: () => newFolder(item.root, item) }]);
  }

  async function newFolder(parent = view.folder, thenMove) {
    const name = await ask({ title: t("lib.newFolder"), input: "", ok: t("common.create") });
    if (!name) return;
    const f = await library.createFolder(name, parent);
    view.expanded.add(parent);
    if (thenMove) await library.move(thenMove, f.id);
    render();
  }

  // ----- grid -----
  function card(item) {
    const b = item.book;
    const art =
      item.kind === "book"
        ? cover(b.title)
        : item.kind === "story" && item.data.panels?.[0]?.image
          ? `<div class="cover img"><img src="${esc(item.data.panels[0].image)}" alt="" loading="lazy" /></div>`
          : `<div class="cover kind-${item.kind}" style="--h:${hue(item.title)}">${item.kind === "story" ? `<span class="emoji">${esc(item.data.panels?.[0]?.emoji || "✨")}</span>` : icon(KIND_ICON[item.kind], 34)}</div>`;
    const progress = item.kind === "book" && b.pages ? Math.round((b.lastPage / b.pages) * 100) : null;
    const meta =
      item.kind === "book"
        ? b.pages ? t("lib.bookMeta", { page: b.lastPage, pages: b.pages, notes: b.notes.length }) : ""
        : item.kind === "knowledge"
          ? t("lib.notesCount", { n: item.count })
          : item.sub;
    return `<article class="card" draggable="true" data-key="${esc(item.key)}" tabindex="0">
      ${art}
      <div class="card-body">
        <h4 title="${esc(item.title)}">${esc(item.title.replace(/\.pdf$/i, ""))}</h4>
        <p>${esc(meta || "")}</p>
        ${progress !== null ? `<div class="bar"><span style="width:${progress}%"></span></div>` : ""}
        <small>${esc(timeAgo(item.at || Date.now(), currentLocale()))}</small>
      </div>
      <button class="icon-btn card-menu" data-menu="${esc(item.key)}" data-i18n-tip="common.more" data-tip="${esc(t("common.more"))}" aria-label="${esc(t("common.more"))}">${icon("more", 18)}</button>
    </article>`;
  }

  function folderTile(f) {
    return `<article class="card folder-card" data-folder="${f.id}" draggable="true" tabindex="0">
      <div class="folder-art">${icon("folder", 38)}</div>
      <div class="card-body"><h4>${esc(f.name)}</h4><p>${t("lib.itemsCount", { n: library.countIn(f.id) })}</p></div>
      <button class="icon-btn card-menu" data-fmenu="${f.id}" data-tip="${esc(t("common.more"))}" aria-label="${esc(t("common.more"))}">${icon("more", 18)}</button>
    </article>`;
  }

  function emptyState(root) {
    const r = rootMeta(root);
    return `<div class="empty big">
      <div class="empty-orb">${icon(r.icon, 30)}</div>
      <h3>${esc(view.query ? t("lib.noMatch") : t(`lib.empty.${root}`))}</h3>
      <p>${esc(view.query ? "" : t(r.hint))}</p>
      ${root === "library" && !view.query ? `<button class="btn primary" data-cta="add">${icon("upload", 18)}<span>${esc(t("lib.addBook"))}</span></button>` : ""}
    </div>`;
  }

  function renderGrid() {
    const root = library.rootOf(view.folder);
    let items = view.query
      ? library.itemsIn(root, { deep: true }).filter((i) => `${i.title} ${i.sub || ""}`.toLowerCase().includes(view.query))
      : library.itemsIn(view.folder);
    items.sort(view.sort === "name" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => (b.at || 0) - (a.at || 0));
    const folders = view.query ? [] : library.childrenOf(view.folder);
    el.grid.innerHTML = folders.length || items.length ? folders.map(folderTile).join("") + items.map(card).join("") : emptyState(root);

    $$(".card[data-key]", el.grid).forEach((c, i) => {
      c.style.setProperty("--i", i + folders.length);
      const item = items.find((x) => x.key === c.dataset.key);
      c.addEventListener("click", (e) => !e.target.closest(".card-menu") && onOpen(item));
      c.addEventListener("keydown", (e) => e.key === "Enter" && onOpen(item));
      c.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/rc-item", item.key);
        e.dataTransfer.effectAllowed = "move";
        c.classList.add("dragging");
        document.body.classList.add(`dragging-${item.root}`);
      });
      c.addEventListener("dragend", () => {
        c.classList.remove("dragging");
        document.body.className = document.body.className.replace(/\bdragging-\w+/g, "");
      });
    });
    $$(".folder-card", el.grid).forEach((c, i) => {
      c.style.setProperty("--i", i);
      c.addEventListener("click", (e) => !e.target.closest(".card-menu") && go(c.dataset.folder));
      c.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/rc-folder", c.dataset.folder));
      bindDrop(c, c.dataset.folder);
    });
    $$("[data-menu]", el.grid).forEach((b) =>
      b.addEventListener("click", () => {
        const item = items.find((x) => x.key === b.dataset.menu);
        openMenu(b, [
          { icon: "eye", label: t("common.open"), action: () => onOpen(item) },
          { icon: "move", label: t("lib.moveTo"), action: () => moveMenu(b, item) },
          { sep: true },
          { icon: "trash", label: t("common.delete"), danger: true, action: async () => {
            if (await confirmAsk({ title: t("lib.deleteTitle"), message: t(`lib.delete.${item.kind}`, { name: item.title }), ok: t("common.delete"), danger: true })) {
              await onDelete(item);
              render();
            }
          } },
        ]);
      }),
    );
    $$("[data-fmenu]", el.grid).forEach((b) =>
      b.addEventListener("click", () => {
        const f = library.folders.find((x) => x.id === b.dataset.fmenu);
        openMenu(b, [
          { icon: "eye", label: t("common.open"), action: () => go(f.id) },
          { icon: "pencil", label: t("common.rename"), action: async () => {
            const name = await ask({ title: t("common.rename"), input: f.name, ok: t("common.save") });
            if (name) await library.renameFolder(f.id, name), render();
          } },
          { sep: true },
          { icon: "trash", label: t("lib.deleteFolder"), danger: true, action: async () => {
            if (await confirmAsk({ title: t("lib.deleteFolder"), message: t("lib.deleteFolderMsg", { name: f.name }), ok: t("common.delete"), danger: true })) {
              if (view.folder === f.id) view.folder = f.parent;
              await library.deleteFolder(f.id);
              render();
            }
          } },
        ]);
      }),
    );
    $("[data-cta=add]", el.grid)?.addEventListener("click", () => onAdd(view.folder));
  }

  // Phones have no sidebar: sections become a scrolling chip row.
  function renderRoots() {
    const cur = library.rootOf(view.folder);
    el.roots.innerHTML =
      ROOTS.map((r) => {
        const n = library.countIn(r.id);
        return `<button class="root-chip ${cur === r.id ? "active" : ""}" data-root="${r.id}">${icon(r.icon, 16)}<span>${esc(t(r.label))}</span>${n ? `<small>${n}</small>` : ""}</button>`;
      }).join("") + `<button class="root-chip ghost" data-newfolder aria-label="${esc(t("lib.newFolder"))}">${icon("folderPlus", 16)}<span>${esc(t("lib.newFolder"))}</span></button>`;
    $$("[data-root]", el.roots).forEach((b) => b.addEventListener("click", () => go(b.dataset.root)));
    $("[data-newfolder]", el.roots).addEventListener("click", () => newFolder());
    $(".root-chip.active", el.roots)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function renderCrumbs() {
    const root = library.rootOf(view.folder);
    const chain = [root, ...library.pathOf(view.folder).map((f) => f.id)];
    el.crumbs.innerHTML =
      `<span class="mono">readcraft</span>` +
      chain.map((id, i) => `<span class="sep">/</span><button class="crumb ${i === chain.length - 1 ? "current" : ""}" data-folder="${id}">${esc(folderName(id))}</button>`).join("");
    $$(".crumb", el.crumbs).forEach((b) => {
      b.addEventListener("click", () => go(b.dataset.folder));
      bindDrop(b, b.dataset.folder);
    });
    el.add.hidden = root !== "library";
  }

  function renderHero() {
    const show = library.books.length === 0 && view.folder === "library" && !view.query;
    el.hero.hidden = !show;
    $(".lib-view-body").hidden = show;
    if (!show) return;
    el.hero.innerHTML = `
      <div class="hero-aurora" aria-hidden="true"></div>
      <div class="hero-content">
        <span class="eyebrow">${icon("zap", 14)} ${esc(t("hero.eyebrow"))}</span>
        <h1>${esc(t("hero.title1"))}<br /><span class="grad">${esc(t("hero.title2"))}</span></h1>
        <p>${esc(t("hero.sub"))}</p>
        <div class="hero-actions">
          <button class="btn primary lg" data-hero="add">${icon("upload", 18)}<span>${esc(t("hero.open"))}</span></button>
          <button class="btn ghost lg" data-hero="connect">${icon("key", 18)}<span>${esc(t("hero.connect"))}</span></button>
        </div>
        <ul class="feature-pills">
          ${[["sparkles", "hero.f.explain"], ["languages", "hero.f.translate"], ["headphones", "hero.f.listen"], ["bookmark", "hero.f.notes"], ["film", "hero.f.story"]]
            .map(([ic, k], i) => `<li style="--i:${i}">${icon(ic, 16)}<span>${esc(t(k))}</span></li>`)
            .join("")}
        </ul>
      </div>
      <div class="hero-sections">
        <p class="section-title"><span class="mono">readcraft/</span> · ${esc(t("hero.howTitle"))}</p>
        <div class="hero-sections-grid">
          ${ROOTS.map((r, i) => `<button class="hero-section" data-root="${r.id}" style="--i:${i}">${icon(r.icon, 20)}<strong>${esc(t(r.label))}</strong><small>${esc(t(r.hint))}</small></button>`).join("")}
        </div>
      </div>`;
    $("[data-hero=add]", el.hero).addEventListener("click", () => onAdd("library"));
    $("[data-hero=connect]", el.hero).addEventListener("click", onConnect);
    $$("[data-root]", el.hero).forEach((b) => b.addEventListener("click", () => (b.dataset.root === "library" ? onAdd("library") : go(b.dataset.root))));
  }

  function go(folderId) {
    view.folder = folderId;
    view.query = "";
    el.search.value = "";
    const root = library.rootOf(folderId);
    view.expanded.add(root);
    library.pathOf(folderId).forEach((f) => view.expanded.add(f.parent));
    render();
  }

  function render() {
    if (!library.rootOf(view.folder)) view.folder = "library";
    renderHero();
    renderTree();
    renderRoots();
    renderCrumbs();
    renderGrid();
    $$("button", el.sort).forEach((b) => b.classList.toggle("active", b.dataset.sort === view.sort));
  }

  el.search.addEventListener("input", () => {
    view.query = el.search.value.trim().toLowerCase();
    renderGrid();
  });
  el.newFolder.addEventListener("click", () => newFolder());
  el.add.addEventListener("click", () => onAdd(view.folder));
  $$("button", el.sort).forEach((b) => b.addEventListener("click", () => ((view.sort = b.dataset.sort), render())));

  return {
    render,
    go,
    get folder() {
      return view.folder;
    },
    async reload() {
      await library.load();
      render();
    },
  };
}
