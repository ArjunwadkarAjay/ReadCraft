// The reader's tool tabs: Explain, Translate, Listen, Ask, Notes, Story.
import { useEffect, useRef, useState } from "react";
import { LANGUAGES, getSettings } from "../config.js";
import { isConfigured } from "../providers/index.js";
import { toMarkdown } from "../features/knowledge.js";
import { connected } from "../storage/sync.js";
import { t } from "../i18n/index.js";
import { stripMd } from "../ui/dom.js";
import { Visualizer } from "../ui/visualizer.js";
import { app, ask, busy, openMenu, toast, useStore } from "./store.js";
import { LANDSCAPE_PHONE, PHONE, useBusy, useSettings } from "./hooks.js";
import * as A from "./actions.js";
import { STORY_STYLES, displayLang, viewer } from "./actions.js";
import { Btn, Empty, ErrorBox, Icon, IconBtn, LangOptions, Markdown, PanelCount, Skeleton, Switch } from "./ui.jsx";
import { StoryPlayer } from "./StoryPlayer.jsx";
import { openJobs } from "./Jobs.jsx";
import { openBookData } from "./BookData.jsx";
import { pickModel } from "./models.js";
import { CitedAnswer, HitList, MeaningNote, useSearch } from "./Search.jsx";

const fix = () => A.openSettings("providers");
const quiet = (p) => p?.catch?.(() => {});
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast(t("common.copied"), "success"));

function ResultCard({ r, note, body, buttons, id }) {
  const quote = r.quote || "";
  const out = `${id.split("-")[0]}-out`;
  return (
    <article className={`result enter${r.loading ? " is-loading" : ""}`} key={r.n} id={id}>
      {note && <div className="result-note">{note}</div>}
      {quote && <blockquote className="source">{quote.length > 320 ? `${quote.slice(0, 320)}…` : quote}</blockquote>}
      {r.loading ? <div className="prose" id={out}><Skeleton lines={5} /></div> : r.error ? <div className="prose" id={out}><ErrorBox message={r.error} onFix={fix} fix={r.fix} /></div> : body}
      {!r.loading && !r.error && <footer className="result-actions">{buttons}</footer>}
    </article>
  );
}

// Where a result is kept: in Notes (or the page translations) and on its page.
const Kept = ({ r }) => (
  <>
    <Icon name="check" size={14} />
    <span>{t("res.kept", { page: r.page, lang: displayLang(r.lang) })}</span>
  </>
);

const ResultButtons = ({ r, onListen, onCopy, onRedo, extra }) => (
  <>
    {/* A page translation has a button to cover the page with it instead. */}
    {r.id && !r.id.startsWith("tr:") && <Btn className="sm" data-act="onpage" icon="eye" iconSize={15} label={t("annot.showOnPage")} onClick={() => A.openOnPage(r.id)} />}
    {extra}
    <span className="spacer" />
    <IconBtn className="sm" data-act="listen" icon="headphones" size={18} tip={t("act.listen")} onClick={onListen} />
    <IconBtn className="sm" data-act="copy" icon="copy" size={18} tip={t("common.copy")} onClick={onCopy} />
    <IconBtn className="sm" data-act="redo" icon="refresh" size={18} tip={t("act.redo")} onClick={onRedo} />
    {r.id && <IconBtn className="sm" data-act="remove" icon="trash" size={18} tip={t("res.remove")} onClick={() => A.deleteNote(r.id)} />}
  </>
);

// After the language is changed: the result again, in the new one.
function RedoIn({ r, onRedo }) {
  const { reading } = useSettings();
  if (!reading.targetLang || !r.lang || r.loading || reading.targetLang === r.lang) return null;
  return <Btn className="sm" data-act="redo-lang" icon="languages" iconSize={15} label={t("res.redoIn", { lang: displayLang(reading.targetLang) })} onClick={onRedo} />;
}

// What was already made for the page being read, so it can be found again here.
function OnThisPage({ kind, except }) {
  const book = useStore((s) => s.book);
  const page = useStore((s) => s.page);
  useStore((s) => s.rev);
  const items = [...(kind === "translation" ? A.pageTranslations(book) : []), ...(book?.notes || []).filter((n) => n.kind === kind)].filter((n) => n.page === page && n.id !== except);
  if (!items.length) return null;
  return (
    <section className="on-page" data-kind={kind}>
      <h4 className="section-title">{t("res.onThisPage", { page })}</h4>
      <ul className="kb-list">
        {items.map((n, i) => (
          <NoteCard key={n.id} n={n} index={i} />
        ))}
      </ul>
    </section>
  );
}

// "Do this for many pages": opens a job with this tab's feature.
function ManyPages({ kind }) {
  return (
    <button type="button" className="many-pages" data-kind={kind} id={`many-${kind}`} onClick={() => openJobs({ kind })}>
      <Icon name="layers" size={16} />
      <span>{t(`job.many.${kind}`)}</span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}

export function ExplainTab() {
  const x = useStore((s) => s.explain);
  const [loading, run] = useBusy();
  const [summing, runSum] = useBusy();
  const redo = () => quiet(A.runExplain(x.quote || null, x.page, x.rects, { again: true }));
  return (
    <>
      <div className="tab-cta">
        <Btn className="primary grow" id="explain-page" icon="sparkles" label={t("explain.page")} loading={loading} onClick={() => run(() => quiet(A.runExplain(null)))} />
        <IconBtn id="summarize-page" icon="bookmarkPlus" tip={t("explain.summarize")} loading={summing} onClick={() => runSum(() => quiet(busy(() => A.summarize(viewer.currentPage, viewer.currentPage))))} />
      </div>
      <ManyPages kind="explain" />
      {!x ? (
        <Empty icon="sparkles">
          <p>{t("explain.empty")}</p>
        </Empty>
      ) : (
        <ResultCard
          r={x}
          id="explain-result"
          note={x.id && <Kept r={x} />}
          body={<Markdown text={x.text} id="explain-out" />}
          buttons={
            <ResultButtons r={x} extra={<RedoIn r={x} onRedo={redo} />} onListen={() => A.runListen(stripMd(x.text), { continuePages: false, lang: x.lang })} onCopy={() => copy(x.text)} onRedo={redo} />
          }
        />
      )}
      <OnThisPage kind="explanation" except={x?.id} />
    </>
  );
}

export function TranslateTab() {
  const x = useStore((s) => s.translation);
  useStore((s) => s.rev);
  const { reading } = useSettings();
  const [loading, run] = useBusy();
  const redo = () => quiet(A.runTranslate(x.quote || null, x.page, x.rects, { again: true }));
  const kept = x?.id && A.findNote(x.id);
  const covering = kept && A.showsChanged(kept);
  return (
    <>
      <div className="lang-route">
        <label className="route-lang">
          <span>{t("translate.from")}</span>
          <select id="source-lang" value={reading.sourceLang} onChange={(e) => A.setPref("sourceLang", e.target.value)}>
            <LangOptions auto />
          </select>
        </label>
        <Icon name="arrowRight" size={18} />
        <label className={`route-lang${reading.targetLang ? "" : " unset"}`}>
          <span>{t("translate.to")}</span>
          <select id="target-lang" value={reading.targetLang} onChange={(e) => A.setPref("targetLang", e.target.value)}>
            {!reading.targetLang && <option value="">{t("lang.choose")}</option>}
            <LangOptions />
          </select>
        </label>
      </div>
      <div className="tab-cta">
        <Btn className="primary grow" id="translate-page" icon="languages" label={t("translate.page")} loading={loading} onClick={() => run(() => quiet(A.runTranslate(null)))} />
      </div>
      <ManyPages kind="translate" />
      {!x ? (
        <Empty icon="languages">
          <p>{t("translate.empty")}</p>
        </Empty>
      ) : (
        <ResultCard
          r={x}
          id="translate-result"
          note={x.id && <Kept r={x} />}
          body={
            <div className="prose" id="translate-out">
              {(x.text || "").split(/\n{2,}/).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          }
          buttons={
            <ResultButtons
              r={x}
              extra={
                <>
                  {kept && (
                    <Btn
                      className="sm"
                      id="translate-onpage"
                      icon={covering ? "file" : "languages"}
                      iconSize={15}
                      label={t(covering ? "res.showOriginal" : "res.cover")}
                      onClick={() => {
                        A.showOnPage(x.id, !covering);
                        if (x.page !== viewer.currentPage) A.goTo(x.page);
                        // Phones: the sheet covers the page, so close it to show the result.
                        if (matchMedia(`${PHONE}, ${LANDSCAPE_PHONE}`).matches) A.setPanel(false);
                      }}
                    />
                  )}
                  <RedoIn r={x} onRedo={redo} />
                </>
              }
              onListen={() => A.runListen(x.text, { continuePages: false, lang: x.lang })}
              onCopy={() => copy(x.text)}
              onRedo={redo}
            />
          }
        />
      )}
      <OnThisPage kind="translation" except={x?.id} />
    </>
  );
}

export function ListenTab() {
  const listening = useStore((s) => s.listening);
  const status = useStore((s) => s.listenStatus);
  const error = useStore((s) => s.listenError);
  const errorFix = useStore((s) => s.listenFix);
  const parts = useStore((s) => s.listenParts);
  const index = useStore((s) => s.listenIndex);
  const { reading } = useSettings();
  const canvas = useRef(null);
  const viz = useRef(null);
  const textRef = useRef(null);
  useEffect(() => {
    viz.current = new Visualizer(canvas.current);
    A.audio.onAudio = (a) => viz.current.connect(a);
  }, []);
  useEffect(() => {
    if (viz.current) viz.current.playing = listening;
  }, [listening]);
  useEffect(() => {
    textRef.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [index]);
  const tip = t(listening ? "listen.stop" : "listen.play");
  return (
    <>
      <div className={`player${listening ? " playing" : ""}`}>
        <canvas id="viz" ref={canvas} aria-hidden="true" />
        <button className="play-btn" id="listen-toggle" data-tip={tip} aria-label={tip} onClick={() => (listening ? A.stopListening() : A.runListen(null))}>
          <Icon name="play" size={30} className="ic-play" />
          <Icon name="stop" size={28} className="ic-stop" />
        </button>
      </div>
      <div className="status" id="listen-status" role="status">
        {error ? <ErrorBox message={error} onFix={fix} fix={errorFix} /> : status || t("listen.idle")}
      </div>
      <div className="row center">
        <Switch checked={reading.autoContinue} onChange={(v) => A.setPref("autoContinue", v)} label={t("listen.continue")} />
      </div>
      <div className="transcript" id="listen-text" ref={textRef}>
        {parts.map((p, i) => (
          <span key={i} data-i={i} className={i === index ? "active" : ""}>
            {p}{" "}
          </span>
        ))}
      </div>
    </>
  );
}

export function AskTab() {
  const chat = useStore((s) => s.chat);
  const [q, setQ] = useState("");
  const log = useRef(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [chat]);
  const send = (text) => {
    if (!text.trim()) return;
    setQ("");
    quiet(A.askQuestion(text));
  };
  return (
    <>
      <button type="button" className="talk-cta" id="open-talk" onClick={A.openTalk}>
        <span className="talk-cta-icon">
          <Icon name="mic" size={20} />
        </span>
        <span>
          <strong>{t("talk.cta")}</strong>
          <small>{t("talk.ctaSub")}</small>
        </span>
        <Icon name="chevronRight" size={18} />
      </button>
      {chat.length > 0 && (
        <button type="button" className="btn ghost sm chat-clear" id="chat-clear" onClick={() => A.clearChat("ask")}>
          <Icon name="trash" size={14} />
          {t("ask.clear")}
        </button>
      )}
      <AskScope />
      <div className="chat-log" id="chat-log" ref={log} aria-live="polite">
        {!chat.length && (
          <Empty icon="chat">
            <p>{t("ask.empty")}</p>
            <div className="suggestions">
              {["ask.s1", "ask.s2", "ask.s3"].map((k) => (
                <button key={k} className="chip" onClick={() => send(t(k))}>
                  {t(k)}
                </button>
              ))}
            </div>
          </Empty>
        )}
        {chat.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="msg user">
              {m.content}
            </div>
          ) : m.pending ? (
            <div key={i} className="msg bot pending">
              <span className="typing">
                <i />
                <i />
                <i />
              </span>
            </div>
          ) : m.error ? (
            <div key={i} className="msg bot">
              <ErrorBox message={m.error} onFix={fix} fix={m.fix} />
            </div>
          ) : (
            <div key={i} className="msg bot">
              <CitedAnswer text={m.content} sources={m.sources} />
              <div className="msg-actions">
                <IconBtn className="xs" icon="bookmarkPlus" size={16} tip={t("act.save")} onClick={() => A.addNote({ page: m.page, quote: m.question, note: m.content.replace(/\[S\d{1,2}\]/g, ""), kind: "qa", lang: getSettings().reading.targetLang })} />
                <IconBtn className="xs" icon="copy" size={16} tip={t("common.copy")} onClick={() => copy(m.content)} />
              </div>
            </div>
          ),
        )}
      </div>
      <form
        className="composer"
        id="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <input id="chat-input" autoComplete="off" placeholder={t("ask.ph")} aria-label={t("ask.ph")} value={q} onChange={(e) => setQ(e.target.value)} />
        <IconBtn type="submit" className="primary" icon="send" size={18} tip={t("ask.send")} />
      </form>
    </>
  );
}

function PageMap() {
  const book = useStore((s) => s.book);
  const page = useStore((s) => s.page);
  const pages = useStore((s) => s.numPages);
  useStore((s) => s.rev);
  if (!book || !pages) return <div className="pagemap" id="pagemap" />;
  const bucket = Math.ceil(pages / 90);
  const n = Math.ceil(pages / bucket);
  const counts = new Array(n).fill(0);
  const translated = new Array(n).fill(false);
  book.notes.forEach((x) => counts[Math.floor((x.page - 1) / bucket)]++);
  book.translations.forEach((x) => (translated[Math.floor((x.page - 1) / bucket)] = true));
  const max = Math.max(1, ...counts);
  const cur = Math.floor((page - 1) / bucket);
  return (
    <div className="pagemap" id="pagemap" role="group" aria-label={t("kb.mapLabel")}>
      <div className="pm-bars">
        {counts.map((c, i) => {
          const from = i * bucket + 1;
          const label = bucket > 1 ? `${from}–${Math.min(pages, from + bucket - 1)}` : `${from}`;
          const tip = t("kb.mapTip", { page: label, n: c });
          return (
            <button
              key={i}
              className={`pm-bar${i === cur ? " current" : ""}${translated[i] ? " translated" : ""}`}
              style={{ "--v": c ? 0.18 + (c / max) * 0.82 : 0.06, "--i": i }}
              data-page={from}
              data-tip={tip}
              aria-label={tip}
              onClick={() => A.goTo(from)}
            />
          );
        })}
      </div>
      <div className="pm-legend">
        <span>1</span>
        <span className="pm-key">
          <i className="k-notes" />
          {t("kb.legendNotes")}
          <i className="k-tr" />
          {t("kb.legendTr")}
        </span>
        <span>{pages}</span>
      </div>
    </div>
  );
}

function NoteCard({ n, index }) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  return (
    <li className={`kb-card kind-${n.kind}${leaving ? " leaving" : ""}`} data-id={n.id} style={{ "--i": Math.min(index, 12) }} onAnimationEnd={() => leaving && A.deleteNote(n.id)}>
      <div className="kb-head">
        <button className="page-link" data-goto={n.page} onClick={() => A.goTo(n.page)}>
          p.{n.page}
        </button>
        <span className="tag">{t(`kind.${n.kind}`)}</span>
        {n.lang && <span className="field-hint">{displayLang(n.lang)}</span>}
        {n.kind !== "highlight" && <IconBtn className="xs" icon="eye" size={15} tip={t("annot.showOnPage")} data-onpage={n.id} onClick={() => A.openOnPage(n.id)} />}
        <IconBtn className="xs" icon="trash" size={15} tip={t("common.delete")} data-del={n.id} onClick={() => setLeaving(true)} />
      </div>
      {n.quote && <blockquote>{n.quote.slice(0, 280)}</blockquote>}
      {n.note && <Markdown text={n.note} className={`kb-note${open ? "" : " clamp"}`} onClick={() => setOpen(!open)} />}
    </li>
  );
}

// Ask answers from the whole book: says how it finds passages.
function AskScope() {
  const book = useStore((s) => s.book);
  return book ? <MeaningNote bookIds={[book.id]} compact /> : null;
}

// Search this book's notes (and its text) with the app's one search.
function NoteSearch({ book, query, setQuery, withText, setWithText }) {
  return (
    <div className="kb-search">
      <label className="search">
        <Icon name="search" size={16} />
        <input id="kb-search" type="search" autoComplete="off" placeholder={t("srch.notesPh")} aria-label={t("srch.notesPh")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {query.trim().length > 1 && (
        <label className="kb-withtext">
          <input type="checkbox" id="kb-withtext" checked={withText} onChange={(e) => setWithText(e.target.checked)} />
          {t("srch.withText")}
        </label>
      )}
    </div>
  );
}

function NoteHits({ book, query, withText }) {
  const state = useSearch(query, { books: [book.id], types: withText ? ["note", "page"] : ["note"], limit: 25 });
  return (
    <>
      <MeaningNote bookIds={[book.id]} compact />
      <HitList state={state} showBook={false} empty={t("srch.noneNotes")} />
    </>
  );
}

export function KnowledgeTab() {
  const book = useStore((s) => s.book);
  const filter = useStore((s) => s.kbFilter);
  useStore((s) => s.rev);
  const settings = useSettings();
  const [query, setQuery] = useState("");
  const [withText, setWithText] = useState(false);
  if (!book) return null;
  const searching = query.trim().length > 1;
  const notes = book.notes.slice().sort((x, y) => x.page - y.page || x.createdAt.localeCompare(y.createdAt));
  const kinds = [...new Set(notes.map((n) => n.kind))];
  const f = filter !== "all" && !kinds.includes(filter) ? "all" : filter;
  const shown = f === "all" ? notes : notes.filter((n) => n.kind === f);
  const st = settings.storage;
  const more = (e) =>
    openMenu(e.currentTarget, [
      {
        icon: "bookmarkPlus",
        label: t("kb.summarizeRange"),
        action: async () => {
          const v = await ask({ title: t("kb.summarizeRange"), message: t("kb.rangeHint"), input: `${viewer.currentPage}-${Math.min(viewer.numPages, viewer.currentPage + 2)}`, ok: t("kb.summarize") });
          const [a, b] = (v || "").split(/[-–,\s]+/).map(Number);
          if (a) quiet(busy(() => A.summarize(a, b || a)));
        },
      },
      { icon: "layers", label: t("job.menuSummary"), action: () => openJobs({ kind: "summary" }) },
      { icon: "wand", label: t("job.menuRewrite"), action: () => openJobs({ kind: "rewrite" }) },
      { icon: "layers", label: t("job.title"), action: () => openJobs() },
      { sep: true },
      { icon: "download", label: t("bd.menuExport"), action: () => openBookData("export") },
      { icon: "upload", label: t("bd.menuImport"), action: () => openBookData("import") },
      { sep: true },
      connected()
        ? { icon: st.target === "github" ? "github" : "cloud", label: t("kb.syncNow", { target: st.target === "github" ? "GitHub" : "Google Drive" }), action: () => quiet(busy(() => A.syncTo())) }
        : { icon: "cloud", label: t("kb.connectStorage"), action: () => A.openSettings("storage") },
    ]);
  return (
    <>
      <div className="kb-top">
        <div className="stats" id="kb-stats">
          <strong>{notes.length}</strong> {t("kb.notes")} · <strong>{new Set(notes.map((n) => n.page)).size}</strong> {t("kb.pages")}
        </div>
        <span className="spacer" />
        <Btn className="primary sm" id="kb-copy" icon="copy" iconSize={16} label={t("kb.copy")} onClick={() => navigator.clipboard.writeText(toMarkdown(book)).then(() => toast(t("kb.copied"), "success"))} />
        <IconBtn className="sm" id="kb-more" icon="more" size={18} tip={t("common.more")} onClick={more} />
      </div>
      <NoteSearch book={book} query={query} setQuery={setQuery} withText={withText} setWithText={setWithText} />
      {searching ? (
        <NoteHits book={book} query={query} withText={withText} />
      ) : (
        <>
      <PageMap />
      <div className="chips scroll" id="kb-filters">
        {["all", ...kinds].map((k) => (
          <button key={k} className={`chip${f === k ? " active" : ""}`} data-k={k} onClick={() => app.set({ kbFilter: k })}>
            {t(`kind.${k}`)}
            <small>{k === "all" ? notes.length : notes.filter((n) => n.kind === k).length}</small>
          </button>
        ))}
      </div>
      <ul className="kb-list" id="kb-list">
        {shown.length ? (
          shown.map((n, i) => <NoteCard key={n.id} n={n} index={i} />)
        ) : (
          <li className="empty">
            <div className="empty-orb">
              <Icon name="bookmark" size={26} />
            </div>
            <p>{t("kb.empty")}</p>
          </li>
        )}
      </ul>
        </>
      )}
    </>
  );
}

export function StoryTab({ active }) {
  const book = useStore((s) => s.book);
  const story = useStore((s) => s.story);
  const status = useStore((s) => s.storyStatus);
  const panels = useStore((s) => s.storyPanels);
  const progress = useStore((s) => s.storyProgress);
  const style = useStore((s) => s.storyStyle);
  const page = useStore((s) => s.page);
  const numPages = useStore((s) => s.numPages);
  useStore((s) => s.rev);
  const [range, setRange] = useState({ from: 1, to: 1 });
  useEffect(() => {
    // The whole book by default; the range can be narrowed below.
    if (active) setRange({ from: 1, to: numPages || page });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, book?.id, numPages]);
  const stories = book?.stories || [];
  const make = () => {
    const from = Number(range.from) || page;
    const to = Math.min(numPages, Math.max(from, Number(range.to) || from));
    quiet(A.runStory(null, from, to));
  };
  return (
    <>
      {!story && status !== "writing" && (
        <div id="story-setup" className="story-setup">
          <div className="row between">
            <span className="field-label">{t("story.pages")}</span>
            <span className="range">
              <input id="story-from" type="number" min="1" max={numPages} aria-label={t("story.pages")} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
              <span>–</span>
              <input id="story-to" type="number" min="1" max={numPages} aria-label={t("story.pages")} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            </span>
          </div>
          <div className="row between">
            <span className="field-label">{t("story.panels")}</span>
            <PanelCount id="story-panels" value={panels} onChange={(v) => app.set({ storyPanels: v })} />
          </div>
          <div className="style-chips" id="story-styles">
            {STORY_STYLES.map(([emoji, key], i) => (
              <button key={key} className={`style-chip${style === i ? " active" : ""}`} aria-pressed={style === i} onClick={() => app.set({ storyStyle: i })}>
                <span>{emoji}</span>
                {t(key)}
              </button>
            ))}
          </div>
          <Btn className="primary block" id="story-make" icon="wand" label={t("story.make")} onClick={make} />
          <ManyPages kind="story" />
          <p className="field-hint" id="story-hint">
            {!isConfigured("image") && (
              <>
                {t("story.noImages")}{" "}
                <button type="button" className="link" id="story-pick-image" onClick={() => pickModel("image")}>
                  {t("story.pickImage")}
                </button>
              </>
            )}
          </p>
        </div>
      )}
      <div id="story-out">
        {status === "writing" && (
          <div className="story-loading">
            <Skeleton lines={3} />
            <p className="field-hint">
              <Icon name="wand" size={16} /> {progress?.done ? t("story.writingPart", progress) : t("story.writing")}
            </p>
          </div>
        )}
        {status?.error && <ErrorBox message={status.error} onFix={fix} fix={status.fix} />}
        {story && isConfigured("image") && story.panels.some((p) => !p.image) && !story.panels.some((p) => p.loading) && (
          <Btn className="sm" id="story-draw" icon="image" iconSize={15} label={t("story.draw")} onClick={() => A.illustrate(book.id, story)} />
        )}
        {story && <StoryPlayer story={story} onClose={() => app.set({ story: null })} />}
      </div>
      {stories.length > 0 && (
        <div id="story-saved">
          <h4 className="section-title">{t("story.saved")}</h4>
          <div className="story-cards">
            {stories
              .slice()
              .reverse()
              .map((s) => (
                <button key={s.createdAt} className="story-card" onClick={() => app.set({ story: s, storyStatus: null })}>
                  {s.panels[0]?.image ? <img src={s.panels[0].image} alt="" /> : <span className="emoji">{s.panels[0]?.emoji || "✨"}</span>}
                  <span>{s.title}</span>
                </button>
              ))}
          </div>
        </div>
      )}
    </>
  );
}
