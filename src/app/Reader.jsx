// Reader: pdf.js stage, page dock, selection toolbar, tool panel (side panel on
// desktop, draggable bottom sheet on phones) and the tab rail / tab bar.
import { FindBar } from "./Palette.jsx";
import { useEffect, useLayoutEffect, useRef } from "react";
import { LEVELS } from "../features/prompts.js";
import { t } from "../i18n/index.js";
import { app, ask, confirmAsk, openMenu, toast, useStore } from "./store.js";
import { PHONE, useMedia, useSettings } from "./hooks.js";
import { DRAW_COLORS, rotateBook, setDraw, undoMark, clearMarksOnPage, downloadEditedPdf, ocrPage, readWithDocAi, readUnclear, betterReader, readWithLabel, openSettings, dismissScan } from "./actions.js";
import { candidates } from "../reader/docai.js";
import { chooseModelFor, hideJob, pauseJob, resumeJob } from "./jobs.js";
import { openJobs } from "./Jobs.jsx";
import { findNote, addNote, attachViewer, backToVoice, deleteNote, showOnPage, showsChanged, displayLang, goTo, stepPage, runExplain, runListen, runRewrite, runStory, runTranslate, setAnnotationsOn, setPanel, setPref, setZoom, showTab, stopListening, updateNote, viewer } from "./actions.js";
import { REWRITE_STYLES } from "../features/prompts.js";
import { Icon, IconBtn, Markdown, LangOptions } from "./ui.jsx";
import { AskTab, ExplainTab, KnowledgeTab, ListenTab, StoryTab, TranslateTab } from "./Tabs.jsx";

export const TABS = [
  ["explain", "sparkles"],
  ["translate", "languages"],
  ["listen", "headphones"],
  ["ask", "chat"],
  ["knowledge", "bookmark"],
  ["story", "film"],
];

function Dock() {
  const page = useStore((s) => s.page);
  const numPages = useStore((s) => s.numPages);
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.zoomFit);
  const fitTip = fit === "page" ? t("tip.fitPageOn") : fit ? t("tip.fitOn") : t("tip.zoomMenu");
  const annotsOn = useStore((s) => s.annotsOn);
  const draw = useStore((s) => s.draw);
  const flow = useStore((s) => Boolean(s.book?.format && s.book.format !== "pdf"));
  const scan = useStore((s) => s.scan);
  const unread = scan ? candidates(scan.check, Object.fromEntries(scan.read.map((n) => [n, 1]))).length : 0;
  return (
    <div className="dock glass" id="dock">
      <IconBtn className="sm" id="prev" icon="chevronLeft" size={18} tip={t("tip.prev")} onClick={() => stepPage(-1)} />
      <span className="pageinfo">
        <input id="page-input" type="number" min="1" max={numPages} aria-label="Page" key={page} defaultValue={page} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onBlur={(e) => Number(e.target.value) !== page && goTo(Number(e.target.value))} />
        <span id="page-count">/ {numPages}</span>
      </span>
      <IconBtn className="sm" id="next" icon="chevronRight" size={18} tip={t("tip.next")} onClick={() => stepPage(1)} />
      <span className="dock-sep" />
      <IconBtn className="sm" id="zoom-out" icon="minus" size={18} tip={t("tip.zoomOut")} onClick={() => setZoom(zoom / 1.2)} />
      <button
        id="zoom-label"
        className={`zoom-label${fit ? " fit" : ""}`}
        data-tip={fitTip}
        aria-label={`${Math.round(zoom * 100)}% · ${fitTip}`}
        aria-haspopup="menu"
        onClick={(e) =>
          openMenu(e.currentTarget, [
            { label: t("zoom.fitWidth"), icon: "fitWidth", active: fit === "width", action: () => setZoom("fit") },
            { label: t("zoom.fitPage"), icon: "fitPage", active: fit === "page", action: () => setZoom("page") },
            { sep: true },
            ...(flow
              ? []
              : [
                  { label: t("rotate.right"), icon: "rotateCw", action: () => rotateBook(1) },
                  { label: t("rotate.left"), icon: "rotateCcw", action: () => rotateBook(-1) },
                  { sep: true },
                  { label: t("docai.readPage"), icon: "scan", action: () => ocrPage(page) },
                  ...(unread ? [{ label: t("docai.readAll", { n: unread }), icon: "scan", action: () => readWithDocAi() }] : []),
                  { sep: true },
                ]),
            ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => ({ label: `${z * 100}%`, active: !fit && Math.abs(zoom - z) < 0.005, action: () => setZoom(z) })),
          ])
        }
      >
        {Math.round(zoom * 100)}%
      </button>
      <IconBtn className="sm" id="zoom-in" icon="plus" size={18} tip={t("tip.zoomIn")} onClick={() => setZoom(zoom * 1.2)} />
      {/* One button for both fits: shows the fit it switches to. */}
      <IconBtn
        className={`sm fit-toggle${fit ? " on" : ""}`}
        id="fit-toggle"
        icon={fit === "page" ? "fitWidth" : "fitPage"}
        size={18}
        tip={t(fit === "page" ? "zoom.toWidth" : "zoom.toPage")}
        onClick={() => setZoom(fit === "page" ? "fit" : "page")}
      />
      <span className="dock-sep" />
      {!flow && <IconBtn className="sm" id="rotate" icon="rotateCw" size={18} tip={t("rotate.right")} onClick={() => rotateBook(1)} />}
      <IconBtn className={`sm draw-toggle${draw ? " on" : ""}`} id="draw-toggle" icon="scribble" size={18} tip={t(draw ? "draw.done" : "draw.start")} aria-pressed={Boolean(draw)} onClick={() => setDraw(draw ? null : {})} />
      <IconBtn className={`sm annots-toggle${annotsOn ? " on" : ""}`} id="annots-toggle" icon="eye" size={18} tip={t(annotsOn ? "annot.hide" : "annot.show")} aria-pressed={annotsOn} onClick={() => setAnnotationsOn(!annotsOn)} />
    </div>
  );
}

const SEL_ACTIONS = [
  ["explain", "sparkles", "sel.explain"],
  ["translate", "languages", "sel.translate"],
  ["rewrite", "wand", "sel.rewrite"],
  ["listen", "headphones", "sel.listen"],
  null,
  ["highlight", "highlighter", "sel.highlight"],
  ["note", "pencil", "sel.note"],
  ["story", "film", "sel.story"],
];

function SelectionToolbar({ stageRef, panelRef }) {
  const toolbar = useStore((s) => s.toolbar);
  const ref = useRef(null);
  const phone = useMedia(PHONE);
  const coarse = useMedia("(pointer: coarse)");
  const pressing = useRef(false);
  const tapped = useRef(0);

  // Position from the current selection; phones centre the bar above the sheet.
  useLayoutEffect(() => {
    const el = ref.current;
    const sel = app.get().selection;
    if (!toolbar || !el || !sel) return;
    const stage = stageRef.current.getBoundingClientRect();
    if (phone) {
      const limit = app.get().panelOpen ? panelRef.current.getBoundingClientRect().top : stage.bottom - 72;
      let top = limit - stage.top - el.offsetHeight - 12;
      if (sel.bounds.bottom > stage.top + top - 8) top = 10;
      el.style.left = "";
      el.style.top = `${Math.max(10, top)}px`;
      return;
    }
    const w = el.offsetWidth;
    const x = Math.min(stage.width - w - 12, Math.max(12, sel.bounds.left + sel.bounds.width / 2 - stage.left - w / 2));
    const above = sel.bounds.top - stage.top - 56;
    el.style.left = `${x}px`;
    el.style.top = `${above > 8 ? above : sel.bounds.bottom - stage.top + 10}px`;
  }, [toolbar, phone, stageRef, panelRef]);

  useEffect(() => {
    let timer;
    const place = () => {
      const sel = viewer?.getSelection();
      app.set(sel?.text ? { selection: sel, toolbar: { at: Date.now() } } : { toolbar: null });
    };
    const onChange = () => {
      clearTimeout(timer);
      const s = window.getSelection();
      // A tap on the toolbar can clear the selection first (phones): keep the bar for that tap.
      if (!s?.toString().trim()) return (timer = setTimeout(() => !pressing.current && app.set({ toolbar: null }), 120));
      // Touch selection has no mouseup: wait for the handles to settle.
      if (coarse && document.getElementById("viewer")?.contains(s.anchorNode)) timer = setTimeout(place, 400);
    };
    const onUp = () => setTimeout(place);
    const v = document.getElementById("viewer");
    document.addEventListener("selectionchange", onChange);
    v.addEventListener("mouseup", onUp);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onChange);
      v.removeEventListener("mouseup", onUp);
    };
  }, [coarse]);

  const act = async (a, btn) => {
    const sel = app.get().selection;
    if (!sel) return;
    const at = btn?.getBoundingClientRect();
    app.set({ toolbar: null });
    window.getSelection().removeAllRanges();
    const quiet = (p) => p.catch(() => {});
    if (a === "explain") showTab("explain"), quiet(runExplain(sel.text, sel.page, sel.rects));
    if (a === "translate") showTab("translate"), quiet(runTranslate(sel.text, sel.page, sel.rects));
    if (a === "rewrite") rewriteMenu(at, sel);
    if (a === "listen") runListen(sel.text, { continuePages: false });
    if (a === "highlight") addNote({ page: sel.page, quote: sel.text, kind: "highlight", rects: sel.rects });
    if (a === "note") {
      const note = await ask({ title: t("note.title"), quote: sel.text, textarea: "", ok: t("note.save") });
      if (note !== null) addNote({ page: sel.page, quote: sel.text, note, kind: "note", rects: sel.rects });
    }
    if (a === "story") showTab("story"), quiet(runStory(sel.text, sel.page, sel.page));
  };

  return (
    <div
      id="sel-toolbar"
      ref={ref}
      className="sel-toolbar glass"
      role="toolbar"
      aria-label={t("sel.explain")}
      hidden={!toolbar}
      onPointerDown={(e) => {
        e.preventDefault();
        pressing.current = true;
      }}
      onPointerUp={() => (pressing.current = false)}
      onPointerCancel={() => (pressing.current = false)}
      onMouseDown={(e) => e.preventDefault()}
    >
      {SEL_ACTIONS.map((x, i) =>
        x ? (
          <button
            key={x[0]}
            data-act={x[0]}
            data-tip={t(x[2])}
            aria-label={t(x[2])}
            // Touch: act on release. On iPhones a tap that dismisses the selection may never become a click.
            onPointerUp={(e) => {
              pressing.current = false;
              if (e.pointerType === "mouse") return;
              e.preventDefault();
              tapped.current = Date.now();
              act(x[0], e.currentTarget);
            }}
            onClick={(e) => Date.now() - tapped.current > 800 && act(x[0], e.currentTarget)}
          >
            <Icon name={x[1]} size={18} />
          </button>
        ) : (
          <span key={i} className="dock-sep" />
        ),
      )}
    </div>
  );
}

// Pick how to rewrite a passage; the result appears over it on the page.
function rewriteMenu(at, sel, { replace } = {}) {
  const run = (style, instruction) =>
    runRewrite(sel, style, instruction, { again: Boolean(replace) })
      .then((made) => replace && made && made.id !== replace && findNote(replace) && deleteNote(replace))
      .catch(() => {});
  const anchor = { getBoundingClientRect: () => at || new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0) };
  // Open after the tap ends: a menu shown during the finger's lift counts that
  // lift as a tap outside it and closes at once.
  setTimeout(() => openMenu(anchor, [
    ...Object.keys(REWRITE_STYLES).map((k) => ({ label: t(`rw.${k}`), icon: RW_ICON[k], action: () => run(k) })),
    {
      label: t("rw.custom"),
      icon: "pencil",
      action: async () => {
        const how = await ask({ title: t("rw.customTitle"), quote: sel.text, input: "", placeholder: t("rw.customHint"), ok: t("sel.rewrite") });
        if (how?.trim()) run("custom", how.trim());
      },
    },
  ]));
}
const RW_ICON = { simpler: "sparkles", shorter: "minus", clearer: "check", formal: "file", casual: "chat", bullets: "grid" };
const PIN_ICON = { note: "pencil", explanation: "sparkles", translation: "languages", qa: "chat", rewrite: "wand", summary: "bookmark" };

// The card that opens when an icon or overlay on the page is tapped.
function AnnotationCard({ stageRef }) {
  const annot = useStore((s) => s.annot);
  useStore((s) => s.rev); // re-render when the note changes
  const ref = useRef(null);
  const phone = useMedia(PHONE);
  const n = annot && findNote(annot.id);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !annot || phone) return;
    const stage = stageRef.current.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = Math.min(stage.width - w - 12, Math.max(12, annot.at.left - stage.left - w / 2));
    const below = annot.at.bottom - stage.top + 8;
    el.style.left = `${x}px`;
    el.style.top = `${below + h < stage.height - 80 ? below : Math.max(12, annot.at.top - stage.top - h - 8)}px`;
  }, [annot, phone, stageRef]);
  useEffect(() => {
    if (!annot) return;
    const away = (e) => !e.target.closest("#annot-card, .annot-pin, .annot-over, .menu, dialog") && app.set({ annot: null });
    const esc = (e) => e.key === "Escape" && app.set({ annot: null });
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", esc));
  }, [annot]);
  if (!n) return null;
  const close = () => app.set({ annot: null });
  const canOverlay = n.kind === "translation" || n.kind === "rewrite";
  const on = showsChanged(n);
  const label = n.kind === "rewrite" && n.style ? `${t("kind.rewrite")} · ${t(`rw.${n.style}`) === `rw.${n.style}` ? n.style : t(`rw.${n.style}`)}` : t(`kind.${n.kind}`);
  return (
    <div id="annot-card" ref={ref} className={`annot-card glass kind-${n.kind}`} role="dialog" aria-label={label}>
      <header>
        <span className="annot-card-icon">
          <Icon name={PIN_ICON[n.kind] || "pencil"} size={16} />
        </span>
        <strong>{label}</strong>
        <small>{t("annot.page", { page: n.page })}</small>
        <IconBtn className="xs" icon="x" size={16} tip={t("common.close")} onClick={close} />
      </header>
      {canOverlay && !n.rects?.length && <p className="field-hint">{t("annot.wholePage")}</p>}
      {n.quote && n.kind !== "note" && <blockquote className="source">{n.quote.length > 220 ? `${n.quote.slice(0, 220)}…` : n.quote}</blockquote>}
      {n.kind === "note" && n.quote && <blockquote className="source">{n.quote.length > 160 ? `${n.quote.slice(0, 160)}…` : n.quote}</blockquote>}
      <div className="annot-card-body">{n.note ? <Markdown text={n.note} /> : <p className="field-hint">{t("annot.empty")}</p>}</div>
      <footer>
        {canOverlay && (
          // What the page shows at this passage: the changed text, or the original.
          <div className="seg sm" role="group" aria-label={t("annot.onPage")} id="annot-overlay">
            <button type="button" className={on ? "active" : ""} aria-pressed={on} data-show="changed" onClick={() => showOnPage(n.id, true)}>
              {t(n.kind === "rewrite" ? "annot.changed" : "annot.translated")}
            </button>
            <button type="button" className={on ? "" : "active"} aria-pressed={!on} data-show="original" onClick={() => showOnPage(n.id, false)}>
              {t("annot.original")}
            </button>
          </div>
        )}
        {n.kind === "rewrite" && <IconBtn className="sm" id="annot-again" icon="refresh" size={16} tip={t("rw.again")} onClick={(e) => (close(), rewriteMenu(e.currentTarget.getBoundingClientRect(), { text: n.quote, page: n.page, rects: n.rects }, { replace: n.id }))} />}
        {n.kind === "note" && (
          <IconBtn
            className="sm"
            icon="pencil"
            size={16}
            tip={t("annot.edit")}
            onClick={async () => {
              const note = await ask({ title: t("note.title"), quote: n.quote, textarea: n.note, ok: t("note.save") });
              if (note !== null) updateNote(n.id, { note });
            }}
          />
        )}
        <IconBtn className="sm" icon="headphones" size={16} tip={t("act.listen")} onClick={() => runListen(n.note.replace(/[*_`#>-]/g, ""), { continuePages: false, lang: n.lang })} />
        <IconBtn className="sm" icon="copy" size={16} tip={t("common.copy")} onClick={() => navigator.clipboard.writeText(n.note).then(() => toast(t("common.copied"), "success"))} />
        <span className="spacer" />
        <IconBtn
          className="sm danger"
          id="annot-delete"
          icon="trash"
          size={16}
          tip={t("common.delete")}
          onClick={async () => {
            if (await confirmAsk({ title: t("annot.deleteTitle"), message: t("annot.deleteMsg"), ok: t("common.delete"), danger: true })) close(), deleteNote(n.id);
          }}
        />
      </footer>
    </div>
  );
}

// Phones: drag the sheet down to close, up to expand; tap the handle to toggle.
function useSheetGestures(panelRef, handles) {
  const phone = useMedia(PHONE);
  useEffect(() => {
    const panel = panelRef.current;
    let start = null;
    const begin = (e) => {
      if (!phone || e.target.closest("select, input, button:not(#sheet-handle)")) return;
      start = { y: e.clientY, t: performance.now(), moved: false };
      panel.classList.add("dragging");
      e.target.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!start) return;
      const dy = e.clientY - start.y;
      if (Math.abs(dy) > 4) start.moved = true;
      panel.style.setProperty("--drag", `${Math.max(dy, -120)}px`);
    };
    const end = (e) => {
      if (!start) return;
      const dy = e.clientY - start.y;
      const fast = Math.abs(dy) / (performance.now() - start.t) > 0.5;
      panel.classList.remove("dragging");
      panel.style.removeProperty("--drag");
      const full = app.get().panelFull;
      if (!start.moved) app.set({ panelFull: !full });
      else if (dy > 80 || (fast && dy > 20)) full && dy < 260 ? app.set({ panelFull: false }) : setPanel(false);
      else if (dy < -50) app.set({ panelFull: true });
      start = null;
    };
    const els = handles.map((r) => r.current).filter(Boolean);
    for (const h of els) {
      h.addEventListener("pointerdown", begin);
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", end);
      h.addEventListener("pointercancel", end);
    }
    return () => {
      for (const h of els) {
        h.removeEventListener("pointerdown", begin);
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", end);
        h.removeEventListener("pointercancel", end);
      }
    };
  }, [phone, panelRef, handles]);
}

function LangSelect({ id, value, onChange }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <LangOptions none={t("lang.same")} />
    </select>
  );
}

function Panel({ panelRef }) {
  const tab = useStore((s) => s.tab);
  const full = useStore((s) => s.panelFull);
  const { reading } = useSettings();
  const handle = useRef(null);
  const head = useRef(null);
  const handles = useRef([handle, head]).current;
  useSheetGestures(panelRef, handles);
  const Tab = { explain: ExplainTab, translate: TranslateTab, listen: ListenTab, ask: AskTab, knowledge: KnowledgeTab, story: StoryTab };
  return (
    <aside className={`panel${full ? " full" : ""}`} id="panel" data-tab={tab} ref={panelRef} aria-label={t(`tab.${tab}`)}>
      <div className="panel-inner">
        <button className="sheet-handle" id="sheet-handle" ref={handle} aria-label="Resize panel">
          <span />
        </button>
        <header className="panel-head" ref={head}>
          <h2 id="panel-title">{t(`tab.${tab}`)}</h2>
          <div className="panel-prefs">
            {/* Translate has its own two, from and to (this is hidden there). */}
            <label className="chip-select" data-tip={t("tip.language")}>
              <Icon name="globe" size={16} />
              <LangSelect id="pref-lang" value={reading.targetLang} onChange={(v) => setPref("targetLang", v)} />
            </label>
            <label className="chip-select level-pref" data-tip={t("tip.level")}>
              <select id="pref-level" value={reading.level} aria-label={t("tip.level")} onChange={(e) => setPref("level", e.target.value)}>
                {Object.keys(LEVELS).map((l) => (
                  <option key={l} value={l}>
                    {t(`level.${l}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <IconBtn className="sm" id="panel-close" icon="x" size={18} tip={t("common.close")} onClick={() => setPanel(false)} />
        </header>
        <div className="panel-body">
          {TABS.map(([id]) => {
            const C = Tab[id];
            return (
              <section key={id} className={`tab${id === "ask" ? " chat-tab" : ""}`} data-tab={id} hidden={tab !== id}>
                <C active={tab === id} />
              </section>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

function Rail() {
  const tab = useStore((s) => s.tab);
  const open = useStore((s) => s.panelOpen);
  const notes = useStore((s) => s.book?.notes.length || 0);
  useStore((s) => s.rev);
  return (
    <nav className={`rail${open ? "" : " collapsed"}`} id="rail" style={{ "--ti": TABS.findIndex(([id]) => id === tab) }} aria-label={t("nav.reader")}>
      {TABS.map(([id, ic]) => (
        <button
          key={id}
          data-tab={id}
          className={id === tab ? "active" : ""}
          data-tip={t(`tab.${id}`)}
          data-tip-pos="left"
          aria-label={t(`tab.${id}`)}
          aria-pressed={id === tab && open}
          onClick={() => (tab === id && open ? setPanel(false) : showTab(id))}
        >
          <Icon name={ic} />
          <span className="rail-label">{t(`tab.${id}`)}</span>
          {id === "knowledge" && notes > 0 && <span className="badge">{notes > 99 ? "99+" : notes}</span>}
        </button>
      ))}
      <span className="rail-indicator" aria-hidden="true" />
    </nav>
  );
}

const DRAW_TOOLS = [
  ["pen", "pencil", "draw.pen"],
  ["marker", "highlighter", "draw.marker"],
  ["text", "textT", "draw.text"],
  ["eraser", "eraser", "draw.eraser"],
];
const SIZES = { pen: [1, 2, 4], marker: [2, 4, 7], text: [10, 14, 22], eraser: [] };

// Drawing and typing on the page: pick a tool, a colour and a size.
function DrawBar() {
  const draw = useStore((s) => s.draw);
  const canUndo = useStore((s) => s.canUndo);
  const flow = useStore((s) => Boolean(s.book?.format && s.book.format !== "pdf"));
  useEffect(() => {
    if (!draw) return;
    const onKey = (e) => {
      if (e.target.closest?.("input, textarea, [contenteditable], dialog")) return;
      if (e.key === "Escape") setDraw(null);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") e.preventDefault(), undoMark();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [Boolean(draw)]);
  if (!draw) return null;
  const sizeKey = draw.tool === "text" ? "size" : "width";
  const sizes = SIZES[draw.tool];
  return (
    <div className="draw-bar glass" id="draw-bar" role="toolbar" aria-label={t("draw.start")}>
      {DRAW_TOOLS.map(([tool, ic, label]) => (
        <IconBtn key={tool} className={`sm${draw.tool === tool ? " on" : ""}`} data-tool={tool} icon={ic} size={18} tip={t(label)} aria-pressed={draw.tool === tool} onClick={() => setDraw({ tool })} />
      ))}
      {draw.tool !== "eraser" && (
        <>
          <span className="seg-sep" />
          {DRAW_COLORS.map((c) => (
            <button key={c} type="button" className={`swatch${draw.color === c ? " on" : ""}`} style={{ "--c": c }} data-color={c} aria-label={c} aria-pressed={draw.color === c} onClick={() => setDraw({ color: c })} />
          ))}
          <span className="seg-sep" />
          {sizes.map((z, i) => (
            <button key={z} type="button" className={`size-dot${draw[sizeKey] === z ? " on" : ""}`} data-size={z} data-tip={t(["draw.small", "draw.medium", "draw.large"][i])} aria-label={t(["draw.small", "draw.medium", "draw.large"][i])} onClick={() => setDraw({ [sizeKey]: z })}>
              <i style={{ width: 5 + i * 4, height: 5 + i * 4 }} />
            </button>
          ))}
        </>
      )}
      <span className="seg-sep" />
      <IconBtn className="sm" id="draw-undo" icon="undo" size={18} tip={t("draw.undo")} disabled={!canUndo} onClick={undoMark} />
      <IconBtn
        className="sm"
        id="draw-more"
        icon="more"
        size={18}
        tip={t("common.more")}
        onClick={(e) =>
          openMenu(e.currentTarget, [
            ...(flow ? [] : [{ label: t("draw.download"), icon: "download", action: () => downloadEditedPdf() }]),
            { label: t("draw.clearPage"), icon: "trash", danger: true, action: async () => (await confirmAsk({ title: t("draw.clearPage"), message: t("draw.clearPageQ"), ok: t("common.delete"), danger: true })) && clearMarksOnPage() },
          ])
        }
      />
      <button type="button" className="btn primary sm done" id="draw-done" onClick={() => setDraw(null)}>
        {t("draw.done")}
      </button>
    </div>
  );
}

// Pages without usable text (scans, old fonts, pictures): how reading them is going, or an offer to read them.
const LIVE = ["queued", "running", "paused", "error"];
function ScanNotice() {
  const scan = useStore((s) => s.scan);
  const bookId = useStore((s) => s.book?.id);
  const rd = useStore((s) => s.reading[bookId]);
  const job = useStore((s) => s.jobs.find((j) => j.kind === "read" && j.bookId === bookId && LIVE.includes(j.status)));
  // Each page says whether it has been read: the reader stays usable meanwhile.
  useEffect(() => {
    if (!viewer) return;
    if (!scan?.check || scan.bookId !== bookId) return viewer.setReadStates({});
    const read = new Set(scan.read);
    const wanted = job?.opts.pages || [...scan.check.scan, ...scan.check.garbled, ...(job && job.opts.engine !== "device" ? scan.check.figure : [])];
    const states = {};
    for (const n of [...scan.check.scan, ...scan.check.garbled]) states[n] = "todo";
    for (const n of scan.unclear || []) states[n] = "unclear";
    for (const n of read) states[n] = "done";
    if (job && job.status !== "error") for (const n of wanted) if (!read.has(n)) states[n] = "wait";
    if (rd?.phase === "read" && rd.page) states[rd.page] = "busy";
    viewer.setReadStates(states, { done: t("read.chipOriginal"), busy: t("read.pageBusy"), wait: t("read.pageWait"), todo: t("read.pageTodo"), unclear: t("read.pageUnclear"), "view.text": t("read.chipText") });
  }, [scan, bookId, rd?.page, rd?.phase, job?.status, job?.id]);
  if (rd || job) {
    // Closed by the reader: the work carries on, and the Jobs button shows how it's going.
    if (!job || job.hidden) return null;
    const msg =
      rd?.phase === "check"
        ? t("read.checking", { done: rd.done, total: rd.total || "…" })
        : rd?.phase === "read"
          ? rd.dl != null && rd.done === 0
            ? t("read.downloading", { pct: rd.dl })
            : t(rd.engine === "sarvam" ? "docai.reading" : "read.readingWith", { done: rd.done, total: rd.total, name: rd.name })
          : job.status === "paused"
            ? t("read.paused", { done: job.next || 0, total: job.total })
            : job.status === "error"
              ? `${t("job.status.error")}: ${job.error}`
              : t("read.waiting");
    return (
      <div className="scan-notice glass" id="scan-notice" role="status">
        <Icon name="scan" size={16} />
        <div className="grow">
          <strong>{msg}</strong>
          {rd && rd.total > 0 && <progress max={rd.total} value={rd.done} />}
          {rd?.phase === "read" && <small className="field-hint">{t("read.keepReading")}</small>}
          {job.status === "error" && (
            <button type="button" className="link" id="scan-features" onClick={() => chooseModelFor(job.id)}>
              {t("mdl.pick")}
            </button>
          )}
        </div>
        <div className="scan-actions">
          {(job.status === "paused" || job.status === "error") ? (
            <IconBtn className="xs" id="scan-resume" icon="play" size={15} tip={t("job.resume")} onClick={() => resumeJob(job.id)} />
          ) : (
            <IconBtn className="xs" id="scan-pause" icon="pause" size={15} tip={t("job.pause")} onClick={() => pauseJob(job.id)} />
          )}
          <IconBtn className="xs" id="scan-jobs" icon="layers" size={15} tip={t("read.inJobs")} onClick={() => openJobs()} />
          <IconBtn className="xs" id="scan-hide" icon="x" size={15} tip={t(job.status === "error" ? "common.close" : "read.minimize")} onClick={() => hideJob(job.id)} />
        </div>
      </div>
    );
  }
  if (!scan || scan.bookId !== bookId || !scan.check) return null;
  const unclear = (scan.unclear || []).filter((n) => !scan.read.includes(n));
  // Pages read too unclearly on this device: shown as they are; offer a better reader.
  if (unclear.length && !scan.dismissed) {
    const better = betterReader();
    return (
      <div className="scan-notice glass" id="scan-notice" data-kind="unclear" role="status">
        <Icon name="scan" size={16} />
        <p className="grow">{t(better.engine === "sarvam" ? "read.unclearNotice" : "read.unclearOther", { n: unclear.length, name: better.name })}</p>
        <button type="button" className="btn primary sm" id="scan-sarvam" onClick={readUnclear}>
          {readWithLabel(better, unclear.length)}
        </button>
        <IconBtn className="xs" id="scan-dismiss" icon="x" size={15} tip={t("docai.notNow")} onClick={dismissScan} />
      </div>
    );
  }
  const left = candidates(scan.check, Object.fromEntries([...scan.read, ...unclear].map((n) => [n, 1])));
  if (!left.length || scan.dismissed) return null;
  const figures = left.filter((n) => scan.check.figure.includes(n)).length;
  const garbled = left.filter((n) => scan.check.garbled.includes(n)).length;
  const scans = left.length - figures - garbled;
  return (
    <div className="scan-notice glass" id="scan-notice" role="status">
      <Icon name="scan" size={16} />
      <p className="grow">{[scans && t("docai.noticeScan", { n: scans }), garbled && t("docai.noticeGarbled", { n: garbled }), figures && t("docai.noticeFigure", { n: figures })].filter(Boolean).join(" · ")}</p>
      <button type="button" className="btn primary sm" id="scan-read" onClick={() => readWithDocAi()}>
        {t("docai.read")}
      </button>
      <IconBtn className="xs" id="scan-dismiss" icon="x" size={15} tip={t("docai.notNow")} onClick={dismissScan} />
    </div>
  );
}

// What is being read aloud, when the Listen panel isn't there to say it or the
// reader has moved to another place in the book.
function NowReading() {
  const listening = useStore((s) => s.listening);
  const page = useStore((s) => s.listenPage);
  const away = useStore((s) => s.listenAway);
  const panel = useStore((s) => s.panelOpen && s.tab === "listen");
  if (!listening || (panel && !away)) return null;
  return (
    <div className="now-reading glass" id="now-reading" role="status">
      <button type="button" className="now-reading-main" id="now-reading-go" onClick={() => (away ? backToVoice() : showTab("listen"))}>
        <Icon name="headphones" size={16} />
        <span>{page ? t("listen.nowPage", { page }) : t("listen.now")}</span>
        {away && <strong>{t("listen.back")}</strong>}
      </button>
      <IconBtn className="xs" id="now-reading-stop" icon="stop" size={15} tip={t("listen.stop")} tipPos="bottom" onClick={stopListening} />
    </div>
  );
}

export function ReaderView({ hidden }) {
  const open = useStore((s) => s.panelOpen);
  const stageRef = useRef(null);
  const viewerRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!viewer) attachViewer(viewerRef.current);
  }, []);

  // Keyboard page turns (not while typing or inside dialogs/the storyboard).
  useEffect(() => {
    const onKey = (e) => {
      if (app.get().view !== "reader" || e.target.closest("input, textarea, select, [contenteditable], dialog, .storyboard")) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") goTo(viewer.currentPage + 1);
      if (e.key === "ArrowLeft" || e.key === "PageUp") goTo(viewer.currentPage - 1);
      if (e.key === "Escape") app.set({ toolbar: null });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section className={`view reader-view${open ? "" : " panel-closed"}`} id="view-reader" hidden={hidden}>
      <div className="stage" id="stage" ref={stageRef}>
        <div id="viewer" className="viewer" ref={viewerRef} />
        <ScanNotice />
        <FindBar />
        <NowReading />
        <Dock />
        <DrawBar />
        <SelectionToolbar stageRef={stageRef} panelRef={panelRef} />
        <AnnotationCard stageRef={stageRef} />
      </div>
      <Panel panelRef={panelRef} />
      <Rail />
    </section>
  );
}
