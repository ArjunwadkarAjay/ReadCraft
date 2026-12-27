// Library: readcraft/ folder tree, breadcrumbs, grid of folders + items,
// drag-and-drop and "Move to…" between folders of the same section.
import { useEffect, useMemo, useRef, useState } from "react";
import { ROOTS } from "../features/library.js";
import { currentLocale, t } from "../i18n/index.js";
import { hue, timeAgo } from "../ui/dom.js";
import { app, ask, busy, confirmAsk, openMenu, toast, useStore } from "./store.js";
import { deleteItem, downloadBook, downloadFolder, library, openAdd, openBookById, openItem, openSettings } from "./actions.js";
import { openJobs } from "./Jobs.jsx";
import { openBookData } from "./BookData.jsx";
import { Btn, Cover, Empty, Icon, IconBtn } from "./ui.jsx";
import { loadThumb, onThumb, thumbOf } from "../features/thumbs.js";
import { HitList, HubTabs, KnowledgeHub, useSearch } from "./Search.jsx";

// Typing in the library search also looks inside books and notes.
function InsideBooks({ query }) {
  const state = useSearch(query, { limit: 5 });
  if (!state.q || (!state.hits.length && !state.loading)) return null;
  return (
    <section className="inside-books" id="inside-books">
      <header>
        <h3>{t("srch.inside")}</h3>
        <button type="button" className="link" id="inside-more" onClick={() => (app.set({ hubQuery: query, hubTab: "search" }), go("knowledge"))}>
          {t("srch.seeAll")}
        </button>
      </header>
      <HitList state={state} />
    </section>
  );
}

const KIND_ICON = { book: "book", knowledge: "bookmark", translation: "languages", story: "film" };
const rootMeta = (id) => ROOTS.find((r) => r.id === id);
const folderName = (id) => (rootMeta(id) ? t(rootMeta(id).label) : library.folders.find((f) => f.id === id)?.name || "");

const go = (folderId) => {
  app.set({ libFolder: folderId });
};
const setFolder = go;

async function moveItem(item, folderId) {
  if (!library.canMove(item, folderId)) return toast(t("lib.cantMove"), "error");
  await library.move(item, folderId);
  toast(t("lib.moved", { name: folderName(folderId) }), "success");
  app.set((s) => ({ libRev: s.libRev + 1 }));
}

async function newFolder(parent, thenMove) {
  const name = await ask({ title: t("lib.newFolder"), input: "", ok: t("common.create") });
  if (!name) return;
  const f = await library.createFolder(name, parent);
  if (thenMove) await library.move(thenMove, f.id);
  // Show where the folder went: its parent, or the folder itself after a move.
  app.set((s) => ({ libRev: s.libRev + 1, libFolder: thenMove ? f.id : parent }));
  toast(t(thenMove ? "lib.moved" : "lib.folderMade", { name: f.name }), "success");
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

// Drop target props for tree rows, crumbs and folder tiles.
function useDrop(folderId) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e) => {
        const types = e.dataTransfer.types;
        if (types.includes("text/rc-item") || types.includes("text/rc-folder")) {
          e.preventDefault();
          setOver(true);
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const key = e.dataTransfer.getData("text/rc-item");
        const fid = e.dataTransfer.getData("text/rc-folder");
        if (key) {
          const item = library.items().find((i) => i.key === key);
          if (item) await moveItem(item, folderId);
        } else if (fid) {
          if (await library.moveFolder(fid, folderId)) {
            toast(t("lib.moved", { name: folderName(folderId) }), "success");
            app.set((s) => ({ libRev: s.libRev + 1 }));
          } else toast(t("lib.cantMove"), "error");
        }
      },
    },
  };
}

function TreeNode({ id, depth, current, expanded, toggle }) {
  const kids = library.childrenOf(id);
  const isRoot = Boolean(rootMeta(id));
  const open = expanded.has(id);
  const drop = useDrop(id);
  return (
    <div className="tree-node" style={{ "--d": depth }}>
      <div
        className={`tree-row${current === id ? " active" : ""}${drop.over ? " drop-over" : ""}`}
        data-folder={id}
        draggable={!isRoot}
        onDragStart={isRoot ? undefined : (e) => e.dataTransfer.setData("text/rc-folder", id)}
        onClick={(e) => !e.target.closest("[data-toggle]") && go(id)}
        {...drop.props}
      >
        <button className={`tree-caret${kids.length ? "" : " leaf"}${open ? " open" : ""}`} data-toggle={id} tabIndex={-1} aria-label={folderName(id)} onClick={() => toggle(id)}>
          <Icon name="chevronRight" size={14} />
        </button>
        <Icon name={isRoot ? rootMeta(id).icon : "folder"} size={18} />
        <span className="tree-label">{folderName(id)}</span>
        <span className="count">{library.countIn(id) || ""}</span>
      </div>
      {open && kids.length > 0 && (
        <div className="tree-kids">
          {kids.map((k) => (
            <TreeNode key={k.id} id={k.id} depth={depth + 1} current={current} expanded={expanded} toggle={toggle} />
          ))}
        </div>
      )}
    </div>
  );
}

function Crumb({ id, current }) {
  const drop = useDrop(id);
  return (
    <>
      <span className="sep">/</span>
      <button className={`crumb${current ? " current" : ""}${drop.over ? " drop-over" : ""}`} data-folder={id} onClick={() => go(id)} {...drop.props}>
        {folderName(id)}
      </button>
    </>
  );
}

// A book's first page or cover, made in the background the first time.
function useThumb(book) {
  const [url, setUrl] = useState(() => (book ? thumbOf(book.id) : null));
  useEffect(() => {
    if (!book) return;
    let live = true;
    loadThumb(book).then((u) => live && setUrl(u));
    const off = onThumb((id, u) => id === book.id && live && setUrl(u));
    return () => {
      live = false;
      off();
    };
  }, [book?.id, book?.rotation]);
  return url;
}

function ItemCard({ item, index }) {
  const b = item.book;
  const thumb = useThumb(item.kind === "book" ? b : null);
  const [dragging, setDragging] = useState(false);
  const art =
    item.kind === "book" ? (
      <Cover title={b.title} thumb={thumb} />
    ) : item.kind === "story" && item.data.panels?.[0]?.image ? (
      <div className="cover img">
        <img src={item.data.panels[0].image} alt="" loading="lazy" />
      </div>
    ) : (
      <div className={`cover kind-${item.kind}`} style={{ "--h": hue(item.title) }}>
        {item.kind === "story" ? <span className="emoji">{item.data.panels?.[0]?.emoji || "✨"}</span> : <Icon name={KIND_ICON[item.kind]} size={34} />}
      </div>
    );
  const progress = item.kind === "book" && b.pages ? Math.round((b.lastPage / b.pages) * 100) : null;
  const meta =
    item.kind === "book" ? (b.pages ? t("lib.bookMeta", { page: b.lastPage, pages: b.pages, notes: b.notes.length }) : "") : item.kind === "knowledge" ? t("lib.notesCount", { n: item.count }) : item.sub;
  const open = () => busy(() => openItem(item)).catch(() => {});
  const menu = (e) => {
    const anchor = e.currentTarget;
    openMenu(anchor, [
      { icon: "eye", label: t("common.open"), action: open },
      { icon: "move", label: t("lib.moveTo"), action: () => moveMenu(anchor, item) },
      ...(item.kind === "book"
        ? [
            { icon: "download", label: t("dl.book"), action: () => downloadBook(item.book.id) },
            { icon: "layers", label: t("job.runOnBook"), action: () => busy(() => openBookById(item.book.id)).then(() => openJobs({}), () => {}) },
            { icon: "download", label: t("bd.menuExport"), action: () => openBookData("export", item.book.id) },
            { icon: "upload", label: t("bd.menuImport"), action: () => openBookData("import", item.book.id) },
          ]
        : []),
      { sep: true },
      {
        icon: "trash",
        label: t("common.delete"),
        danger: true,
        action: async () => {
          if (await confirmAsk({ title: t("lib.deleteTitle"), message: t(`lib.delete.${item.kind}`, { name: item.title }), ok: t("common.delete"), danger: true })) await deleteItem(item);
        },
      },
    ]);
  };
  return (
    <article
      className={`card${dragging ? " dragging" : ""}`}
      draggable
      data-key={item.key}
      tabIndex={0}
      style={{ "--i": index }}
      onClick={(e) => !e.target.closest(".card-menu") && open()}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open()}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/rc-item", item.key);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
        document.body.classList.add(`dragging-${item.root}`);
      }}
      onDragEnd={() => {
        setDragging(false);
        document.body.className = document.body.className.replace(/\bdragging-\w+/g, "");
      }}
    >
      {art}
      <div className="card-body">
        <h4 title={item.title}>{item.title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")}</h4>
        <p>{meta || ""}</p>
        {progress !== null && (
          <div className="bar">
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
        <small>{timeAgo(item.at || Date.now(), currentLocale())}</small>
      </div>
      <IconBtn className="card-menu" icon="more" size={18} tip={t("common.more")} onClick={menu} />
    </article>
  );
}

function FolderTile({ f, index }) {
  const drop = useDrop(f.id);
  const menu = (e) =>
    openMenu(e.currentTarget, [
      { icon: "eye", label: t("common.open"), action: () => go(f.id) },
      { icon: "download", label: t("dl.folder"), action: () => downloadFolder(f.id) },
      {
        icon: "pencil",
        label: t("common.rename"),
        action: async () => {
          const name = await ask({ title: t("common.rename"), input: f.name, ok: t("common.save") });
          if (name) await library.renameFolder(f.id, name), app.set((s) => ({ libRev: s.libRev + 1 }));
        },
      },
      { sep: true },
      {
        icon: "trash",
        label: t("lib.deleteFolder"),
        danger: true,
        action: async () => {
          if (await confirmAsk({ title: t("lib.deleteFolder"), message: t("lib.deleteFolderMsg", { name: f.name }), ok: t("common.delete"), danger: true })) {
            if (app.get().libFolder === f.id) setFolder(f.parent);
            await library.deleteFolder(f.id);
            app.set((s) => ({ libRev: s.libRev + 1 }));
          }
        },
      },
    ]);
  return (
    <article
      className={`card folder-card${drop.over ? " drop-over" : ""}`}
      data-folder={f.id}
      draggable
      tabIndex={0}
      style={{ "--i": index }}
      onClick={(e) => !e.target.closest(".card-menu") && go(f.id)}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && go(f.id)}
      onDragStart={(e) => e.dataTransfer.setData("text/rc-folder", f.id)}
      {...drop.props}
    >
      <div className="folder-art">
        <Icon name="folder" size={38} />
      </div>
      <div className="card-body">
        <h4>{f.name}</h4>
        <p>{t("lib.itemsCount", { n: library.countIn(f.id) })}</p>
      </div>
      <IconBtn className="card-menu" icon="more" size={18} tip={t("common.more")} onClick={menu} />
    </article>
  );
}

function Hero() {
  return (
    <div id="lib-hero" className="hero">
      <div className="hero-content">
        <span className="eyebrow">
          <Icon name="zap" size={14} /> {t("hero.eyebrow")}
        </span>
        <h1>
          {t("hero.title1")}
          <br />
          <span className="grad">{t("hero.title2")}</span>
        </h1>
        <p>{t("hero.sub")}</p>
        <div className="hero-actions">
          <Btn className="primary lg" icon="upload" label={t("hero.open")} onClick={() => openAdd("library")} />
          <Btn className="ghost lg" icon="key" label={t("hero.connect")} onClick={() => openSettings("providers")} />
          <Btn className="ghost lg" id="hero-newfolder" icon="folderPlus" label={t("lib.newFolder")} onClick={() => newFolder("library")} />
        </div>
        <ul className="feature-pills">
          {[["sparkles", "hero.f.explain"], ["languages", "hero.f.translate"], ["headphones", "hero.f.listen"], ["bookmark", "hero.f.notes"], ["film", "hero.f.story"]].map(([ic, k], i) => (
            <li key={k} style={{ "--i": i }}>
              <Icon name={ic} size={16} />
              <span>{t(k)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="hero-sections">
        <p className="section-title">
          <span className="mono">readcraft/</span> · {t("hero.howTitle")}
        </p>
        <div className="hero-sections-grid">
          {ROOTS.map((r, i) => (
            <button key={r.id} className="hero-section" style={{ "--i": i }} onClick={() => (r.id === "library" ? openAdd("library") : go(r.id))}>
              <Icon name={r.icon} size={20} />
              <strong>{t(r.label)}</strong>
              <small>{t(r.hint)}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LibraryView({ hidden }) {
  const libRev = useStore((s) => s.libRev);
  const stored = useStore((s) => s.libFolder);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [expanded, setExpanded] = useState(() => new Set(ROOTS.map((r) => r.id)));
  const rootsRef = useRef(null);
  const folder = library.rootOf(stored) ? stored : "library";
  const root = library.rootOf(folder);

  // Opening a folder clears the search and expands its ancestors.
  useEffect(() => {
    setQuery("");
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(root);
      next.add(folder); // so its sub-folders show in the tree
      library.pathOf(folder).forEach((f) => next.add(f.parent));
      return next;
    });
  }, [folder, root]);
  useEffect(() => {
    rootsRef.current?.querySelector(".root-chip.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [root]);

  const toggle = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const q = root === "knowledge" && folder === "knowledge" ? "" : query.trim().toLowerCase();
  const items = useMemo(() => {
    const list = q ? library.itemsIn(root, { deep: true }).filter((i) => `${i.title} ${i.sub || ""}`.toLowerCase().includes(q)) : library.itemsIn(folder);
    return list.sort(sort === "name" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => (b.at || 0) - (a.at || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, folder, root, sort, libRev]);
  const folders = q ? [] : library.childrenOf(folder);
  // The welcome screen is only for a brand-new library: once there is a book or
  // a folder anywhere, show the grid so new folders are visible.
  const showHero = library.books.length === 0 && library.folders.length === 0 && folder === "library" && !q;
  const chain = [root, ...library.pathOf(folder).map((f) => f.id)];
  const r = rootMeta(root);
  // The knowledge page searches and asks by itself (see KnowledgeHub).
  const hub = root === "knowledge" && folder === "knowledge";

  return (
    <section className="view library-view" id="view-library" hidden={hidden}>
      <aside className="lib-side">
        <div className="lib-side-head">
          <span className="mono">readcraft/</span>
          <IconBtn className="sm" id="lib-newfolder" icon="folderPlus" size={18} tip={t("lib.newFolder")} onClick={() => newFolder(folder)} />
        </div>
        <nav id="lib-tree" className="tree">
          {ROOTS.map((x) => (
            <TreeNode key={x.id} id={x.id} depth={0} current={folder} expanded={expanded} toggle={toggle} />
          ))}
        </nav>
      </aside>
      <div className="lib-main">
        {showHero ? (
          <Hero />
        ) : (
          <div className="lib-view-body">
            <nav className="lib-roots" id="lib-roots" ref={rootsRef}>
              {ROOTS.map((x) => {
                const n = library.countIn(x.id);
                return (
                  <button key={x.id} className={`root-chip${root === x.id ? " active" : ""}`} data-root={x.id} onClick={() => go(x.id)}>
                    <Icon name={x.icon} size={16} />
                    <span>{t(x.label)}</span>
                    {n > 0 && <small>{n}</small>}
                  </button>
                );
              })}
              <button className="root-chip ghost" data-newfolder aria-label={t("lib.newFolder")} onClick={() => newFolder(folder)}>
                <Icon name="folderPlus" size={16} />
                <span>{t("lib.newFolder")}</span>
              </button>
            </nav>
            <header className="lib-head">
              <nav className="crumbs" id="lib-crumbs">
                <span className="mono">readcraft</span>
                {chain.map((id, i) => (
                  <Crumb key={id} id={id} current={i === chain.length - 1} />
                ))}
              </nav>
              <span className="spacer" />
              {hub && <HubTabs />}
              <label className="search" hidden={hub}>
                <Icon name="search" size={18} />
                <input id="lib-search" type="search" placeholder={t("lib.search")} aria-label={t("lib.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <div className="seg sm" id="lib-sort" hidden={hub && items.length < 2}>
                <button className={sort === "recent" ? "active" : ""} data-sort="recent" data-tip={t("lib.sortRecent")} aria-label={t("lib.sortRecent")} onClick={() => setSort("recent")}>
                  <Icon name="refresh" size={16} />
                </button>
                <button className={sort === "name" ? "active" : ""} data-sort="name" data-tip={t("lib.sortName")} aria-label={t("lib.sortName")} onClick={() => setSort("name")}>
                  <span className="az">A–Z</span>
                </button>
              </div>
              {!hub && <Btn className="ghost" id="lib-ask" icon="chat" label={t("hub.askShort")} onClick={() => (app.set({ hubTab: "ask" }), go("knowledge"))} />}
              {root === "library" && <Btn className="primary" id="lib-add" icon="plus" label={t("lib.addBook")} onClick={() => openAdd(folder)} />}
            </header>
            {hub && <KnowledgeHub key={app.get().hubQuery || ""} initialQuery={app.get().hubQuery || ""} />}
            <div id="lib-grid" className="lib-grid" key={`${folder}:${q}`}>
              {folders.length || items.length ? (
                <>
                  {folders.map((f, i) => (
                    <FolderTile key={f.id} f={f} index={i} />
                  ))}
                  {items.map((item, i) => (
                    <ItemCard key={item.key} item={item} index={i + folders.length} />
                  ))}
                </>
              ) : hub ? (
                <p className="field-hint hub-none">{t("hub.none")}</p>
              ) : (
                <Empty icon={r.icon} size={30} className="big">
                  <h3>{q ? t("lib.noMatch") : t(`lib.empty.${root}`)}</h3>
                  <p>{q ? "" : t(r.hint)}</p>
                  {root === "library" && !q && <Btn className="primary" icon="upload" label={t("lib.addBook")} onClick={() => openAdd(folder)} />}
                </Empty>
              )}
            </div>
            {root === "library" && q.length > 1 && <InsideBooks query={query} />}
          </div>
        )}
      </div>
    </section>
  );
}
