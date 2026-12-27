// Jobs: run a feature over many pages. A form to start one, a list with
// progress, and a view of what a job made (copy or download as Markdown).
import { useEffect, useState } from "react";
import { getSettings } from "../config.js";
import { isConfigured, isReady } from "../providers/index.js";
import { useSettings } from "./hooks.js";
import { LEVELS, REWRITE_STYLES } from "../features/prompts.js";
import { download, slugify } from "../features/knowledge.js";
import { t } from "../i18n/index.js";
import { app, busy, toast, useStore } from "./store.js";
import { STORY_STYLES, displayLang, goTo, openBookById, pageTranslations, showTab, viewer } from "./actions.js";
import { JOB_KINDS, KIND_ICON, chooseModelFor, createJob, estimate, jobResults, label, pauseJob, removeJob, resultsMarkdown, resumeJob, retryFailed, secondsLeft } from "./jobs.js";
import { Modal } from "./Overlays.jsx";
import { Btn, Empty, Field, Icon, IconBtn, LangOptions, Markdown, PanelCount, Switch } from "./ui.jsx";

const CHUNKS = { summary: [1, 5, 10, 20, 0], story: [3, 5, 10, 20, 0] };
const quiet = (p) => p?.catch?.(() => {});

// Open the Jobs dialog: the list, or the form with a kind (and range) filled in.
export function openJobs(draft) {
  app.set({ jobsOpen: draft ? { view: "new", draft } : { view: "list" }, toolbar: null });
}

export function JobsButton() {
  const jobs = useStore((s) => s.jobs);
  const active = jobs.filter((j) => j.status === "running");
  const running = active[0];
  const waiting = jobs.filter((j) => j.status === "queued").length;
  const indexing = useStore((s) => s.indexing);
  if (!jobs.length && !indexing) return null;
  const pctOf = (j) => Math.round(((j.next || 0) / j.total) * 100);
  const pct = running ? pctOf(running) : 0;
  const tip = running ? active.map((j) => t("job.runningTip", { what: label(j), pct: pctOf(j) })).join(" · ") + (waiting ? ` · ${t("job.waiting", { n: waiting })}` : "") : t("job.title");
  return (
    <button type="button" className={`icon-btn jobs-btn${running ? " running" : ""}`} id="btn-jobs" style={{ "--pct": pct }} data-tip={tip} data-tip-pos="bottom" aria-label={tip} onClick={() => openJobs()}>
      <Icon name="layers" />
      {running && <span className="jobs-ring" aria-hidden="true" />}
    </button>
  );
}

export function JobsDialog() {
  const open = useStore((s) => s.jobsOpen);
  const close = () => app.set({ jobsOpen: false });
  return (
    <Modal open={Boolean(open)} onClose={close} className="modal jobs-dialog" id="jobs-dialog" labelledBy="jobs-title">
      {open?.view === "new" ? <NewJob draft={open.draft} close={close} /> : open?.view === "result" ? <JobResult id={open.id} /> : <JobList close={close} />}
    </Modal>
  );
}

function Head({ title, sub, back, close }) {
  return (
    <header className="modal-head">
      {back && <IconBtn icon="chevronLeft" tip={t("common.back")} onClick={back} />}
      <div>
        <h2 id="jobs-title">{title}</h2>
        {sub && <p className="field-hint">{sub}</p>}
      </div>
      <IconBtn icon="x" tip={t("common.close")} onClick={close || (() => app.set({ jobsOpen: false }))} />
    </header>
  );
}

function NewJob({ draft = {}, close }) {
  useSettings(); // "Connect AI" can finish while this is open
  const book = useStore((s) => s.book);
  const reading = getSettings().reading;
  const numPages = book?.pages || viewer?.numPages || 1;
  const here = viewer?.currentPage || 1;
  const [kind, setKind] = useState(draft.kind || "explain");
  const [scope, setScope] = useState(draft.from ? "range" : "all");
  const [range, setRange] = useState({ from: draft.from || here, to: draft.to || Math.min(numPages, here + 9) });
  const [o, setO] = useState({
    lang: reading.targetLang,
    source: reading.sourceLang,
    level: reading.level,
    style: "simpler",
    instruction: "",
    chunk: 5,
    panels: app.get().storyPanels,
    storyStyle: app.get().storyStyle,
    pictures: isConfigured("image"),
    skipDone: true,
  });
  const set = (k, v) => setO((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (CHUNKS[kind] && !CHUNKS[kind].includes(o.chunk)) set("chunk", 5);
  }, [kind]);
  if (!book) return <Head title={t("job.new")} close={close} />;

  const from = scope === "page" ? here : scope === "all" ? 1 : Math.max(1, Math.min(numPages, Number(range.from) || 1));
  const to = scope === "page" ? here : scope === "all" ? numPages : Math.max(from, Math.min(numPages, Number(range.to) || from));
  const job = { bookId: book.id, bookTitle: book.title, kind, from, to, opts: { ...o, instruction: o.style === "custom" ? o.instruction.trim() : "" } };
  const n = estimate(job);
  const aiOk = isReady(kind === "translate" ? "translate" : "chat");
  const ready = aiOk && !(kind === "translate" && !o.lang) && !(o.style === "custom" && kind === "rewrite" && !o.instruction.trim());
  const start = () => {
    createJob(job);
    toast(t("job.started", { what: label(job) }), "success");
    app.set({ jobsOpen: { view: "list" } });
  };
  const langSelect = (k, auto = false) => (
    <select id={`job-${k}`} value={o[k]} onChange={(e) => set(k, e.target.value)}>
      {/* Translating needs a language; the others can answer in the book's own. */}
      <LangOptions auto={auto} none={auto ? "" : kind !== "translate" ? t("lang.same") : o[k] ? "" : t("lang.choose")} />
    </select>
  );
  return (
    <>
      <Head title={t("job.new")} sub={book.title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")} back={() => app.set({ jobsOpen: { view: "list" } })} close={close} />
      <div className="job-form" id="job-form">
        <div className="job-kinds" role="radiogroup" aria-label={t("job.what")}>
          {JOB_KINDS.map(([k, ic]) => (
            <button key={k} type="button" role="radio" data-kind={k} aria-checked={kind === k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>
              <Icon name={ic} size={20} />
              <span>{t(`job.kind.${k}`)}</span>
            </button>
          ))}
        </div>
        <p className="field-hint job-kind-hint">{t(`job.hint.${kind}`)}</p>

        <div className="field">
          <span className="field-label">{t("job.pagesLabel")}</span>
          <div className="seg wide" role="radiogroup" id="job-scope">
            {["page", "range", "all"].map((s) => (
              <button key={s} type="button" role="radio" data-scope={s} aria-checked={scope === s} className={scope === s ? "active" : ""} onClick={() => setScope(s)}>
                {t(`job.scope.${s}`, { n: here, pages: numPages })}
              </button>
            ))}
          </div>
          {scope === "range" && (
            <span className="range job-range">
              <input id="job-from" type="number" min="1" max={numPages} aria-label={t("job.from")} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
              <span>–</span>
              <input id="job-to" type="number" min="1" max={numPages} aria-label={t("job.to")} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
              <small className="field-hint">{t("job.ofPages", { n: numPages })}</small>
            </span>
          )}
        </div>

        <div className="grid2">
          {kind === "translate" ? (
            <>
              <Field label={t("reading.source")}>{langSelect("source", true)}</Field>
              <Field label={t("reading.target")}>{langSelect("lang")}</Field>
            </>
          ) : (
            kind !== "rewrite" && <Field label={t("job.lang")}>{langSelect("lang")}</Field>
          )}
          {kind === "explain" && (
            <Field label={t("reading.level")}>
              <select value={o.level} onChange={(e) => set("level", e.target.value)}>
                {Object.keys(LEVELS).map((l) => (
                  <option key={l} value={l}>
                    {t(`level.${l}`)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "rewrite" && (
            <Field label={t("job.style")}>
              <select id="job-style" value={o.style} onChange={(e) => set("style", e.target.value)}>
                {[...Object.keys(REWRITE_STYLES), "custom"].map((s) => (
                  <option key={s} value={s}>
                    {t(`rw.${s}`)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "rewrite" && o.style === "custom" && (
            <Field label={t("rw.customTitle")}>
              <input id="job-instruction" value={o.instruction} placeholder={t("rw.customHint")} onChange={(e) => set("instruction", e.target.value)} />
            </Field>
          )}
          {CHUNKS[kind] && (
            <Field label={t(`job.chunk.${kind}`)} hint={kind === "summary" ? t("job.chunkHint") : ""}>
              <select id="job-chunk" value={o.chunk} onChange={(e) => set("chunk", Number(e.target.value))}>
                {CHUNKS[kind].map((c) => (
                  <option key={c} value={c}>
                    {c ? t(c === 1 ? "job.everyPage" : "job.everyN", { n: c }) : t("job.oneForAll")}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "story" && (
            <>
              <Field label={t("job.storyStyle")}>
                <select value={o.storyStyle} onChange={(e) => set("storyStyle", Number(e.target.value))}>
                  {STORY_STYLES.map(([emoji, key], i) => (
                    <option key={key} value={i}>
                      {emoji} {t(key)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("story.panels")}>
                <PanelCount id="job-panels" value={o.panels} onChange={(v) => set("panels", v)} />
              </Field>
            </>
          )}
        </div>
        {kind === "story" && isConfigured("image") && <Switch checked={o.pictures} onChange={(v) => set("pictures", v)} label={t("job.pictures")} />}
        {(kind === "explain" || kind === "translate") && <Switch checked={o.skipDone} onChange={(v) => set("skipDone", v)} label={t("job.skipDone")} />}
      </div>
      <footer className="job-foot">
        <small className="field-hint" id="job-estimate">
          {ready ? t("job.estimate", { n }) : aiOk ? t(kind === "translate" ? "lang.chooseFirst" : "rw.customHint") : t("talk.needsAi")}
        </small>
        {!aiOk ? (
          <Btn className="primary" id="job-connect" icon="sparkles" label={t("cai.pill")} onClick={() => app.set({ connectAi: { capability: kind === "translate" ? "translate" : "chat" } })} />
        ) : (
          <Btn className="primary" id="job-start" icon="play" label={t("job.start")} disabled={!ready} onClick={start} />
        )}
      </footer>
    </>
  );
}

const bookName = (j) => j.bookTitle.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "");

function statusText(j) {
  const parts = [t(`job.status.${j.status}`)];
  if (j.status !== "queued" || j.next) parts.push(t("job.progress", { done: j.next || 0, total: j.total }));
  const left = secondsLeft(j);
  if (left != null) parts.push(left < 60 ? t("job.leftSoon") : t("job.left", { n: Math.round(left / 60) }));
  if (j.failed?.length) parts.push(t("job.nFailed", { n: j.failed.length }));
  if (j.skipped) parts.push(t("job.noText", { n: j.skipped }));
  if (j.kept) parts.push(t("job.kept", { n: j.kept }));
  return parts.join(" · ");
}

function JobItem({ j }) {
  const hasResults = j.kind !== "read" && (j.done > 0 || j.kept > 0);
  return (
    <li className={`job-item s-${j.status}`} data-id={j.id}>
      <span className="job-icon">
        <Icon name={KIND_ICON[j.kind]} size={18} />
      </span>
      <div className="job-main">
        <strong>{label(j)}</strong>
        <small>
          {bookName(j)}
          {j.opts.lang && j.kind !== "rewrite" && j.kind !== "read" ? ` · ${displayLang(j.opts.lang)}` : ""}
        </small>
        {j.status !== "done" && (
          <div className="job-bar" role="progressbar" aria-valuemin={0} aria-valuemax={j.total} aria-valuenow={j.next || 0}>
            <span style={{ width: `${((j.next || 0) / j.total) * 100}%` }} />
          </div>
        )}
        <small className="job-status">{statusText(j)}</small>
        {j.error && <small className="job-error">{j.error}</small>}
        <div className="job-actions">
          {hasResults && <Btn className="sm" data-act="results" icon="file" iconSize={15} label={t("job.results")} onClick={() => app.set({ jobsOpen: { view: "result", id: j.id } })} />}
          {j.status === "error" && j.needsModel && <Btn className="sm primary" data-act="model" icon="sparkles" iconSize={15} label={t("mdl.pick")} onClick={() => chooseModelFor(j.id)} />}
          {j.status === "error" && <Btn className="sm" data-act="resume" icon="refresh" iconSize={15} label={t("act.redo")} onClick={() => resumeJob(j.id)} />}
          {j.status === "paused" && <Btn className="sm" data-act="resume" icon="play" iconSize={15} label={t("job.resume")} onClick={() => resumeJob(j.id)} />}
          {(j.status === "running" || j.status === "queued") && <Btn className="sm" data-act="pause" icon="pause" iconSize={15} label={t("job.pause")} onClick={() => pauseJob(j.id)} />}
          {j.status === "done" && j.failed?.length > 0 && <Btn className="sm" data-act="retry-failed" icon="refresh" iconSize={15} label={t("job.retryFailed", { n: j.failed.length })} onClick={() => retryFailed(j.id)} />}
          <span className="spacer" />
          <IconBtn className="sm" data-act="remove" icon="trash" size={17} tip={t(j.status === "running" || j.status === "queued" ? "job.stopRemove" : "job.remove")} onClick={() => removeJob(j.id)} />
        </div>
      </div>
    </li>
  );
}

const GROUPS = [
  ["running", ["running"]],
  ["attention", ["error", "paused"]],
  ["waiting", ["queued"]],
  ["finished", ["done"]],
];

function JobList({ close }) {
  const jobs = useStore((s) => s.jobs);
  const book = useStore((s) => s.book);
  const x = useStore((s) => s.indexing); // books being made searchable by meaning
  const finished = jobs.filter((j) => j.status === "done");
  return (
    <>
      <Head title={t("job.title")} sub={t("job.sub")} close={close} />
      <div className="job-list-wrap" id="job-list">
        {book && <Btn className="primary block" id="job-new" icon="plus" label={t("job.newFor", { title: bookName({ bookTitle: book.title }) })} onClick={() => openJobs({})} />}
        {x && (
          <div className="job-item s-running" id="job-indexing">
            <span className="job-icon">
              <Icon name="search" size={18} />
            </span>
            <div className="job-main">
              <strong>{t("srch.indexing", { title: x.title, i: x.i, n: x.n })}</strong>
              <div className="job-bar" role="progressbar" aria-valuemin={0} aria-valuemax={x.total} aria-valuenow={x.done}>
                <span style={{ width: `${x.total ? (x.done / x.total) * 100 : 0}%` }} />
              </div>
            </div>
            <IconBtn className="sm" icon="x" size={17} tip={t("srch.stop")} onClick={x.stop} />
          </div>
        )}
        {!jobs.length && !x && (
          <Empty icon="layers">
            <p>{t(book ? "job.empty" : "job.emptyNoBook")}</p>
          </Empty>
        )}
        {GROUPS.map(([key, statuses]) => {
          const list = jobs.filter((j) => statuses.includes(j.status));
          if (!list.length) return null;
          return (
            <section key={key} className="job-group" data-group={key}>
              <header>
                <h3>{t(`job.group.${key}`)}</h3>
                {key === "finished" && (
                  <button type="button" className="btn ghost sm job-clear" onClick={() => finished.forEach((j) => removeJob(j.id))}>
                    {t("job.clearFinished")}
                  </button>
                )}
              </header>
              <ul className="job-list">
                {list.map((j) => (
                  <JobItem key={j.id} j={j} />
                ))}
              </ul>
            </section>
          );
        })}
        {jobs.some((j) => j.status !== "done") && <p className="field-hint">{t("job.keepOpen")}</p>}
      </div>
    </>
  );
}

function JobResult({ id }) {
  const job = useStore((s) => s.jobs.find((j) => j.id === id));
  useStore((s) => s.rev);
  const [items, setItems] = useState(null);
  useEffect(() => {
    if (job) jobResults(job).then(setItems);
  }, [job?.next, job?.status]);
  if (!job) return <Head title={t("job.results")} back={() => openJobs()} />;
  const md = items ? resultsMarkdown(job, items) : "";
  const open = (page, story) =>
    quiet(
      busy(async () => {
        await openBookById(job.bookId);
        app.set({ jobsOpen: false });
        if (story) {
          showTab("story");
          app.set({ story: app.get().book.stories.find((s) => s.createdAt === story.createdAt) || story });
        } else if (job.kind === "translate") {
          showTab("translate");
          const tr = pageTranslations(app.get().book).find((x) => x.page === page && x.lang === job.opts.lang);
          if (tr) app.set({ translation: { ...tr, cached: true, n: Date.now() } });
        } else showTab("knowledge");
        setTimeout(() => goTo(page), 150);
      }),
    );
  return (
    <>
      <Head title={label(job)} sub={`${bookName(job)} · ${statusText(job)}`} back={() => openJobs()} />
      <div className="job-results" id="job-results">
        {!items ? null : !items.length ? (
          <Empty icon="file">
            <p>{t("job.noResults")}</p>
          </Empty>
        ) : (
          items.map((r, i) => (
            <section key={i} className={`job-result${r.overall ? " overall" : ""}`}>
              <header>
                <h3>{r.heading || (r.to && r.to !== r.page ? t("job.pages", { from: r.page, to: r.to }) : t("job.page", { n: r.page }))}</h3>
                <Btn className="sm" icon={r.story ? "play" : "book"} iconSize={15} label={r.story ? t("job.play") : t("job.goTo")} onClick={() => open(r.page, r.story)} />
              </header>
              {r.story ? (
                <div className="job-story">
                  {r.story.panels[0]?.image ? <img src={r.story.panels[0].image} alt="" /> : <span className="emoji">{r.story.panels[0]?.emoji || "✨"}</span>}
                  <div>
                    <strong>{r.story.title}</strong>
                    <p>{r.story.panels.map((p) => p.caption).join(" · ")}</p>
                  </div>
                </div>
              ) : job.kind === "translate" ? (
                <div className="prose">
                  {r.text.split(/\n{2,}/).map((p, k) => (
                    <p key={k}>{p}</p>
                  ))}
                </div>
              ) : (
                <Markdown text={r.text} />
              )}
            </section>
          ))
        )}
      </div>
      {items?.length > 0 && (
        <footer className="job-foot">
          <small className="field-hint">{t("job.resultsCount", { n: items.length })}</small>
          <Btn className="sm" icon="copy" iconSize={16} label={t("common.copy")} onClick={() => navigator.clipboard.writeText(md).then(() => toast(t("common.copied"), "success"))} />
          <Btn className="sm primary" id="job-download" icon="download" iconSize={16} label={t("job.download")} onClick={() => download(`${slugify(job.bookTitle)}.${job.kind}.p${job.from}-${job.to}.md`, md, "text/markdown")} />
        </footer>
      )}
    </>
  );
}
