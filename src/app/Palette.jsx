// The search box (Ctrl+K, Cmd+K on Apple) and the reader's find bar (Ctrl/Cmd+F).
// The search box looks where the reader is: this book, or this folder of the
// library, and can be widened to everything. Results are listed by what they are.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { langName } from "../config.js";
import { t } from "../i18n/index.js";
import { ROOTS } from "../features/library.js";
import { GROUPS, find, groupOf } from "../search/find.js";
import * as A from "./actions.js";
import { Modal } from "./Overlays.jsx";
import { app, toast, useStore } from "./store.js";
import { Icon, IconBtn } from "./ui.jsx";

const APPLE = /Mac|iPhone|iPad|iPod/.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
export const keyLabel = (k) => (APPLE ? `⌘${k}` : `Ctrl ${k}`);

const ICONS = { all: "search", title: "library", page: "book", translation: "languages", explanation: "sparkles", summary: "file", rewrite: "wand", note: "bookmark", qa: "chat", story: "film", related: "sparkles" };
const PER_GROUP = 5;
const SHOWN = 100;
const RECENT = "readcraft.searches";
const recent = () => {
  try {
    return JSON.parse(localStorage.getItem(RECENT)) || [];
  } catch {
    return [];
  }
};
const remember = (q) => localStorage.setItem(RECENT, JSON.stringify([q, ...recent().filter((x) => x !== q)].slice(0, 6)));

export const openPalette = () => app.set({ palette: true, toolbar: null });

export function useSearchKeys() {
  useEffect(() => {
    const onKey = (e) => {
      const mod = APPLE ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (e.altKey) return;
      const k = e.key.toLowerCase();
      const s = app.get();
      if (mod && !e.shiftKey && k === "k") {
        if (s.palette) return e.preventDefault(), app.set({ palette: false });
        if (document.querySelector("dialog:modal")) return;
        e.preventDefault();
        openPalette();
      } else if (s.view === "reader" && s.book && !document.querySelector("dialog:modal")) {
        if (mod && !e.shiftKey && k === "f") {
          e.preventDefault();
          const picked = window.getSelection()?.toString().trim() || "";
          A.openFind(picked && picked.length < 80 ? picked : s.find?.q || "", { page: A.viewer?.currentPage });
          requestAnimationFrame(() => document.getElementById("find-input")?.select());
        } else if (s.find && (k === "f3" || (mod && k === "g"))) {
          e.preventDefault();
          A.stepFind(e.shiftKey ? -1 : 1);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

export function SearchButton() {
  return (
    <button type="button" className="search-btn" id="btn-search" aria-label={t("pal.open")} aria-keyshortcuts={APPLE ? "Meta+K" : "Control+K"} data-tip={`${t("pal.open")} (${keyLabel("K")})`} data-tip-pos="bottom" onClick={openPalette}>
      <Icon name="search" size={18} />
      <span>{t("pal.button")}</span>
      <kbd>{keyLabel("K")}</kbd>
    </button>
  );
}

// ---------- where to look ----------
const NOTES = new Set(["explanation", "summary", "rewrite", "note", "qa", "translation"]);
function scopes(s) {
  const lib = A.library;
  // The open book as it is now, not as last saved.
  const books = lib.books.map((b) => (b.id === s.book?.id ? s.book : b));
  const all = { id: "all", icon: "library", label: t("pal.everything"), books, folders: lib.folders, titles: true };
  if (s.view === "reader" && s.book) return [{ id: "book", icon: "book", label: s.book.title, books: [s.book], titles: false }, all];
  const folder = lib.rootOf(s.libFolder) ? s.libFolder : "library";
  if (folder === "library") return [all];
  const root = lib.rootOf(folder);
  const label = folder === root ? t(ROOTS.find((r) => r.id === root).label) : lib.folders.find((f) => f.id === folder).name;
  const items = lib.itemsIn(folder, { deep: true });
  const ids = new Set(items.map((i) => i.book.id));
  const inside = new Set(lib.descendants(folder));
  const here = { id: "folder", icon: folder === root ? ROOTS.find((r) => r.id === root).icon : "folder", label, root, books: books.filter((b) => ids.has(b.id)), folders: lib.folders.filter((f) => inside.has(f.id)), titles: root === "library" };
  if (root === "knowledge") here.accept = (h) => NOTES.has(h.group) && !/^(tr|chat):/.test(h.id || "");
  if (root === "translations" || root === "stories") {
    const keep = new Set(items.map((i) => `${i.book.id}|${i.kind === "story" ? `st:${i.data.createdAt}` : `tr:${i.data.page}:${i.data.lang}`}`));
    here.accept = (h) => keep.has(`${h.bookId}|${h.id}`);
  }
  return [here, all];
}

const NONE = { groups: {}, done: 0, total: 0, unread: 0 };
function useFind(query, scope, rev) {
  const [res, setRes] = useState({ ...NONE, q: "" });
  useEffect(() => {
    const q = query.trim();
    if (!q) return setRes({ ...NONE, q: "" });
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      find(q, { ...scope, signal: ctl.signal, onUpdate: (r) => setRes({ ...r, q }) })
        .then((r) => !ctl.signal.aborted && setRes({ ...r, q, finished: true }))
        .catch((e) => (console.warn("find", e), !ctl.signal.aborted && setRes({ ...NONE, q, finished: true })));
    }, 90);
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [query, scope, rev]);
  return res;
}

// When the exact words are rare, passages close to them (and by meaning, for
// books set up for it): the same search the knowledge page uses.
function useRelated(res, scope) {
  const [rel, setRel] = useState({ q: "", hits: [] });
  const { q, finished } = res;
  const few = finished && q.length > 2 && scope.root !== "translations" && scope.root !== "stories" && (res.groups.page?.n || 0) < 3;
  useEffect(() => {
    if (!few) return;
    let live = true;
    const timer = setTimeout(() => {
      const types = scope.root === "knowledge" ? ["note"] : ["page", "note"];
      A.searchLibrary(q, { books: scope.books.map((b) => b.id), types, limit: 12 })
        .then((r) => live && setRel({ q, hits: r.hits }))
        .catch(() => {});
    }, 450);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [few, q, scope]);
  if (!few || rel.q !== q) return [];
  const seen = new Set(Object.values(res.groups).flatMap((g) => g.hits.map((h) => h.key)));
  return rel.hits
    .filter((h) => !seen.has(`${h.bookId}|${h.type === "note" ? h.noteId : `p:${h.page}`}`))
    .slice(0, PER_GROUP)
    .map((h) => ({ key: `r:${h.bookId}|${h.key}`, group: "related", type: h.type === "note" ? "made" : "page", loose: true, id: h.noteId, kind: h.type === "note" ? h.kind : null, bookId: h.bookId, title: h.title, page: h.page, before: h.snippet, hit: "", after: "", count: 1 }));
}

const kindName = (h) => (h.type === "folder" ? t("pal.folder") : h.type === "book" ? t("pal.book") : h.type === "page" ? t("srch.bookText") : h.whole ? t("pal.pageTr") : h.kind === "chat" ? t("tab.ask") : h.kind === "story" ? t("tab.story") : t(`kind.${h.kind || "note"}`));

async function openHit(h, q) {
  app.set({ palette: false });
  try {
    if (h.type === "folder") {
      app.set({ libFolder: h.folderId });
      return A.showView("library");
    }
    const other = app.get().book?.id !== h.bookId;
    await A.openBookById(h.bookId);
    // A book just opened first goes to the page it was left on.
    if (other) await new Promise((r) => setTimeout(r, 160));
    if (h.type === "book") return;
    if (h.type === "page") return h.loose ? A.goTo(h.page) : A.openFind(q, { page: h.page, exact: true });
    A.closeFind();
    if (h.kind === "chat") return A.showTab("ask");
    if (h.kind === "story") {
      app.set({ story: app.get().book.stories.find((s) => `st:${s.createdAt}` === h.id) || null, storyStatus: null });
      A.goTo(h.page);
      return A.showTab("story");
    }
    if (h.kind === "highlight") return A.showHighlight(h.id);
    A.openOnPage(h.id);
  } catch (e) {
    toast(e.message, "error");
  }
}

function askAi(q, inBook) {
  app.set({ palette: false });
  if (inBook) {
    A.showTab("ask");
    return A.askQuestion(q)?.catch?.(() => {});
  }
  app.set({ hubTab: "ask", libFolder: "knowledge" });
  A.showView("library");
  A.askLibrary(q)?.catch?.(() => {});
}

function Row({ row, id, active, wide, onPick, onHover }) {
  const { h } = row;
  return (
    <div role="option" id={id} aria-selected={active} className={`pal-row${active ? " active" : ""}`} data-kind={h ? h.group : row.kind} onMouseMove={onHover} onClick={onPick}>
      <Icon name={h ? (h.type === "folder" ? "folder" : h.type === "book" ? "book" : ICONS[h.group === "related" ? (h.type === "page" ? "page" : groupOf(h.kind)) : h.group]) : row.icon} size={17} />
      <span className="pal-main">
        {h && wide && h.title && h.type !== "book" && <small className="pal-book">{h.title}</small>}
        <span className="pal-text">
          {h ? (
            <>
              {h.before}
              {h.hit && <mark>{h.hit}</mark>}
              {h.after}
            </>
          ) : (
            row.label
          )}
        </span>
      </span>
      {h && (
        <span className="pal-meta">
          <span className="tag soft">{kindName(h)}</span>
          {h.lang && (h.group === "translation" || h.group === "story") && <span>{langName(h.lang)}</span>}
          {h.page > 0 && <span>{t("pal.page", { n: h.page })}</span>}
          {h.type === "page" && h.count > 1 && <span className="pal-times">×{h.count}</span>}
        </span>
      )}
    </div>
  );
}

export function PaletteDialog() {
  const open = useStore((s) => s.palette);
  return (
    <Modal open={open} onClose={() => app.set({ palette: false })} className="modal palette" id="palette" closedby="any" aria-label={t("pal.open")}>
      <Palette />
    </Modal>
  );
}

function Palette() {
  const libRev = useStore((s) => s.libRev);
  const rev = useStore((s) => s.rev);
  const list = useMemo(() => scopes(app.get()), [libRev]);
  const [query, setQuery] = useState("");
  const [scopeId, setScopeId] = useState(list[0].id);
  const [group, setGroup] = useState("all");
  const [at, setAt] = useState(0);
  const scope = list.find((x) => x.id === scopeId) || list[0];
  const inBook = scope.id === "book";
  const res = useFind(useDeferredValue(query), scope, rev);
  const related = useRelated(res, scope);
  const q = query.trim();
  const present = GROUPS.filter((g) => res.groups[g]?.n);
  const chosen = group !== "all" && present.includes(group) ? group : "all";
  const box = useRef(null);
  const input = useRef(null);
  useEffect(() => input.current?.focus(), []);

  // What is listed: sections of rows; the arrow keys go through all of them.
  const sections = [];
  const pageNo = inBook && /^\d{1,5}$/.test(q) ? Number(q) : 0;
  if (pageNo && pageNo <= app.get().numPages) sections.push({ id: "go", rows: [{ key: "go", kind: "go", icon: "arrowRight", label: t("pal.goPage", { n: pageNo }), run: () => (app.set({ palette: false }), A.goTo(pageNo)) }] });
  if (!q) {
    const past = recent();
    if (past.length) sections.push({ id: "recent", label: t("pal.recent"), rows: past.map((x) => ({ key: `q:${x}`, kind: "recent", icon: "clock", label: x, run: () => (setQuery(x), input.current?.focus()) })) });
    if (scope.id === "all") {
      const last = [...scope.books].filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt).slice(0, 4);
      if (last.length) sections.push({ id: "books", label: t("pal.lastBooks"), rows: last.map((b) => ({ key: `o:${b.id}`, kind: "book", icon: "book", label: b.title, run: () => openHit({ type: "book", bookId: b.id }) })) });
    }
  } else {
    for (const g of chosen === "all" ? present : [chosen]) {
      const { hits, n } = res.groups[g];
      const max = chosen === "all" ? (present.length > 1 ? PER_GROUP : 12) : SHOWN;
      const rows = hits.slice(0, max).map((h) => ({ key: h.key, h, run: () => (remember(q), openHit(h, q)) }));
      if (chosen === "all" && hits.length > max) rows.push({ key: `more:${g}`, kind: "more", icon: "chevronDown", label: t("pal.more", { n: hits.length - max }), run: () => (setGroup(g), input.current?.focus()) });
      sections.push({ id: g, label: t(`pal.g.${g}`), n, rows, cut: chosen !== "all" && hits.length > max ? max : 0 });
    }
    if (chosen === "all" && related.length) sections.push({ id: "related", label: t("pal.g.related"), rows: related.map((h) => ({ key: h.key, h, run: () => (remember(q), openHit(h, q)) })) });
    if (q.length > 2 && !pageNo) sections.push({ id: "ask", rows: [{ key: "ask", kind: "ask", icon: "chat", label: t(inBook ? "pal.askBook" : "pal.askLib", { q }), run: () => (remember(q), askAi(q, inBook)) }] });
  }
  const rows = sections.flatMap((s) => s.rows);
  const cur = Math.min(at, rows.length - 1);
  useEffect(() => setAt(0), [query, scopeId, group]);
  useEffect(() => {
    box.current?.querySelector(".pal-row.active")?.scrollIntoView({ block: "nearest" });
  }, [cur]);

  const busy = Boolean(q) && (res.q !== q || !res.finished);
  const nothing = q && !busy && !present.length;
  const switchScope = () => (setScopeId(list[(list.indexOf(scope) + 1) % list.length].id), setGroup("all"));
  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setAt((cur + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Results of what was typed before aren't what Enter means.
      if (!q || res.q === q || rows[cur]?.kind) rows[cur]?.run();
    } else if (e.key === "Tab" && !e.shiftKey && list.length > 1 && e.target === input.current) {
      e.preventDefault();
      switchScope();
    }
  };
  let i = -1;
  return (
    <div className="pal" onKeyDown={(e) => e.target === input.current && onKeyDown(e)}>
      <div className="pal-head">
        <Icon name="search" size={20} />
        <input
          ref={input}
          id="pal-input"
          type="text"
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="pal-list"
          aria-autocomplete="list"
          aria-activedescendant={cur >= 0 ? `pal-${cur}` : undefined}
          autoComplete="off"
          spellCheck="false"
          enterKeyHint="search"
          placeholder={inBook ? t("pal.phBook") : t("pal.phIn", { name: scope.label })}
          aria-label={t("pal.open")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <IconBtn className="xs" id="pal-close" icon="x" size={16} tip={t("common.close")} onClick={() => app.set({ palette: false })} />
      </div>
      <div className="pal-scope" id="pal-scope" role="group" aria-label={t("pal.in")}>
        <span className="pal-in">{t("pal.in")}</span>
        {list.map((x) => (
          <button key={x.id} type="button" className={`chip${x === scope ? " active" : ""}`} aria-pressed={x === scope} data-scope={x.id} onClick={() => (setScopeId(x.id), setGroup("all"), input.current.focus())}>
            <Icon name={x.icon} size={14} />
            <span>{x.label}</span>
          </button>
        ))}
      </div>
      {q && present.length > 0 && (
        <div className="pal-kinds" id="pal-kinds" role="group" aria-label={t("pal.show")}>
          {["all", ...present].map((g) => (
            <button key={g} type="button" className={chosen === g ? "active" : ""} aria-pressed={chosen === g} data-group={g} onClick={() => (setGroup(g), input.current.focus())}>
              {t(`pal.g.${g}`)}
              {g !== "all" && <small>{res.groups[g].n}</small>}
            </button>
          ))}
        </div>
      )}
      <div className="pal-list" id="pal-list" role="listbox" aria-label={t("pal.results")} ref={box}>
        {!q && <p className="field-hint pal-what">{t(inBook ? "pal.whatBook" : scope.root && scope.root !== "library" ? `pal.what.${scope.root}` : "pal.whatLib")}</p>}
        {nothing && <p className="pal-none">{t("pal.none", { q, where: scope.label })}</p>}
        {sections.map((s) => (
          <div key={s.id} role="group" aria-label={s.label} className="pal-group" data-group={s.id}>
            {s.label && (
              <div className="pal-label" aria-hidden="true">
                {s.label}
                {s.n > 0 && <small>{s.n}</small>}
              </div>
            )}
            {s.rows.map((row) => {
              const n = ++i;
              return <Row key={row.key} row={row} id={`pal-${n}`} active={n === cur} wide={!inBook} onPick={row.run} onHover={() => n !== cur && setAt(n)} />;
            })}
            {s.cut > 0 && <p className="field-hint pal-cut">{t("pal.first", { n: s.cut })}</p>}
          </div>
        ))}
      </div>
      <footer className="pal-foot">
        <span role="status" id="pal-status">
          {busy ? (res.total > 1 && res.q === q ? t("pal.reading", { done: res.done, total: res.total }) : t("srch.searching")) : res.unread > 0 ? t("srch.unread", { n: res.unread }) : ""}
        </span>
        <span className="pal-keys" aria-hidden="true">
          <kbd>↑</kbd>
          <kbd>↓</kbd> {t("pal.k.move")} <kbd>↵</kbd> {t("pal.k.open")}
          {list.length > 1 && (
            <>
              {" "}
              <kbd>Tab</kbd> {t("pal.k.scope")}
            </>
          )}{" "}
          <kbd>Esc</kbd> {t("pal.k.close")}
        </span>
      </footer>
    </div>
  );
}

// ---------- find in the open book ----------
export function FindBar() {
  const f = useStore((s) => s.find);
  const input = useRef(null);
  const [q, setQ] = useState("");
  const isOpen = Boolean(f);
  useEffect(() => {
    if (f && f.q !== q.trim()) setQ(f.q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f?.n]);
  useEffect(() => {
    if (!isOpen) return;
    if (!app.get().find.q) input.current?.focus();
    const onKey = (e) => {
      if (e.key !== "Escape" || document.querySelector("dialog:modal")) return;
      const s = app.get();
      if (s.annot || s.toolbar) return; // those close first
      A.closeFind();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen]);
  if (!f) return null;
  const n = f.hits.length;
  return (
    <div className="find-bar glass" id="find-bar" role="search" aria-label={t("find.title")}>
      <Icon name="search" size={16} />
      <input
        ref={input}
        id="find-input"
        type="text"
        autoComplete="off"
        spellCheck="false"
        enterKeyHint="search"
        placeholder={t("find.title")}
        aria-label={t("find.title")}
        value={q}
        onChange={(e) => (setQ(e.target.value), A.typeFind(e.target.value))}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), A.stepFind(e.shiftKey ? -1 : 1))}
      />
      <span className="find-count" id="find-count" role="status">
        {f.loading ? "…" : f.q ? (n ? `${f.i + 1} / ${n}` : t("find.none")) : ""}
      </span>
      <IconBtn className="xs" id="find-prev" icon="chevronLeft" size={16} tip={t("find.prev")} tipPos="bottom" disabled={!n} onClick={() => A.stepFind(-1)} />
      <IconBtn className="xs" id="find-next" icon="chevronRight" size={16} tip={t("find.next")} tipPos="bottom" disabled={!n} onClick={() => A.stepFind(1)} />
      <IconBtn className="xs" id="find-close" icon="x" size={16} tip={t("common.close")} tipPos="bottom" onClick={A.closeFind} />
    </div>
  );
}
