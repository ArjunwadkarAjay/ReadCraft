// Search and ask, shared by the library page, the reader's notes and Ask.
// All of it goes through src/search (words, plus meaning when a book is indexed).
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/index.js";
import { getSettings } from "../config.js";
import { LEVELS } from "../features/prompts.js";
import { DEFAULT_MODELS, embedder } from "../search/embed.js";
import { meaningStatus } from "../search/index.js";
import * as A from "./actions.js";
import { app, openMenu, useStore } from "./store.js";
import { Btn, Empty, ErrorBox, Icon, IconBtn, LangOptions, Markdown } from "./ui.jsx";
import { useSettings } from "./hooks.js";

const quiet = (p) => p?.catch?.(() => {});

// Debounced search. opts: { books, types, limit }.
export function useSearch(query, opts = {}) {
  const searchRev = useStore((s) => s.searchRev);
  const rev = useStore((s) => s.rev);
  const [state, setState] = useState({ hits: [], info: null, loading: false, q: "" });
  const key = JSON.stringify(opts);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setState({ hits: [], info: null, loading: false, q: "" });
      return;
    }
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    const timer = setTimeout(() => {
      A.searchLibrary(q, opts)
        .then((r) => live && setState({ ...r, loading: false, q }))
        .catch((e) => live && setState({ hits: [], info: { error: e.message }, loading: false, q }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, key, searchRev, rev]);
  return state;
}

const kindLabel = (h) => (h.type === "note" ? t(`kind.${h.kind || "note"}`) : t("srch.bookText"));

// One result: where it is (book, page, what) and the matching text.
export function Hit({ h, showBook = true, index = 0 }) {
  return (
    <li className={`hit hit-${h.type}`} style={{ "--i": Math.min(index, 12) }}>
      <button type="button" className="hit-btn" data-book={h.bookId} data-page={h.page} onClick={() => quiet(A.openSource(h))}>
        <span className="hit-head">
          <Icon name={h.type === "note" ? "bookmark" : "book"} size={15} />
          {showBook && <strong className="hit-book">{h.title}</strong>}
          <span className="tag">p.{h.page}</span>
          <span className="tag soft">{kindLabel(h)}</span>
          {h.by?.includes("meaning") && (
            <span className="tag meaning" data-tip={t("srch.byMeaningTip")}>
              {t("srch.byMeaning")}
            </span>
          )}
        </span>
        <span className="hit-text">{h.snippet}</span>
      </button>
    </li>
  );
}

export function HitList({ state, showBook = true, empty }) {
  if (state.loading && !state.hits.length) return <p className="field-hint srch-status">{t("srch.searching")}</p>;
  if (!state.q) return null;
  if (!state.hits.length) return <p className="field-hint srch-status">{empty || t("srch.none")}</p>;
  return (
    <ul className="hits" id="search-hits">
      {state.hits.map((h, i) => (
        <Hit key={`${h.bookId}|${h.key}`} h={h} showBook={showBook} index={i} />
      ))}
    </ul>
  );
}

// An AI answer whose [S1] marks open the cited page; the sources listed below.
export function CitedAnswer({ text, sources = [] }) {
  const open = (e) => {
    const b = e.target.closest("[data-cite]");
    const src = b && sources.find((s) => s.n === Number(b.dataset.cite));
    if (src) quiet(A.openSource(src));
  };
  const cited = new Set([...(text || "").matchAll(/\[S(\d{1,2})\]/g)].map((m) => Number(m[1])));
  const shown = sources.filter((s) => cited.has(s.n));
  return (
    <>
      <Markdown text={text} className="" style={{ display: "contents" }} onClick={open} />
      {shown.length > 0 && (
        <div className="sources" aria-label={t("srch.sources")}>
          {shown.map((s) => (
            <button key={s.n} type="button" className="source-chip" data-cite-src={s.n} data-tip={`${s.title} · p.${s.page}`} onClick={() => quiet(A.openSource(s))}>
              <b>{s.n}</b>
              <span>{s.title}</span>
              <small>p.{s.page}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// "Make searchable by meaning": what it is, the state for these books, the button.
export function MeaningNote({ bookIds, compact = false }) {
  const settings = useSettings();
  const searchRev = useStore((s) => s.searchRev);
  const indexing = useStore((s) => s.indexing);
  const [ready, setReady] = useState(null); // number of books ready, of total
  const emb = settings.search?.meaning !== "off" ? embedder() : null;
  const key = (bookIds || []).join(",");
  useEffect(() => {
    let live = true;
    (async () => {
      const books = bookIds ? bookIds : (await import("../storage/local.js")).local.listBooks().then((l) => l.map((b) => b.id));
      const ids = await books;
      let n = 0;
      for (const id of ids) if (await meaningStatus({ id })) n++;
      live && setReady({ n, total: ids.length });
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, searchRev, settings.search?.meaning, settings.search?.model]);
  if (!emb)
    return (
      <p className={`meaning-note${compact ? " compact" : ""}`} id="meaning-note">
        <Icon name="search" size={15} />
        <span>{t("srch.wordsOnly")}</span>
        <button type="button" className="link" id="meaning-setup" onClick={() => A.openSettings("search")}>
          {t("srch.turnOn")}
        </button>
      </p>
    );
  const all = ready && ready.total && ready.n === ready.total;
  return (
    <p className={`meaning-note${compact ? " compact" : ""}`} id="meaning-note">
      <Icon name="sparkles" size={15} />
      <span>{ready ? (all ? t("srch.allMeaning") : t("srch.someMeaning", { n: ready.n, total: ready.total })) : "…"}</span>
      {ready && !all && !indexing && (
        <button type="button" className="link" id="meaning-index" onClick={() => quiet(A.indexForMeaning(bookIds))}>
          {t(bookIds?.length === 1 ? "srch.indexBook" : "srch.indexAll")}
        </button>
      )}
    </p>
  );
}

// Progress while books are made searchable by meaning (shown over any view).
export function IndexingBar() {
  const x = useStore((s) => s.indexing);
  if (!x || x.hidden) return null;
  const pct = x.total ? Math.round((x.done / x.total) * 100) : 0;
  return (
    <div className="indexing-bar" id="indexing-bar" role="status">
      <Icon name="sparkles" size={16} />
      <div>
        <strong>{t("srch.indexing", { title: x.title, i: x.i, n: x.n })}</strong>
        <progress max="100" value={pct} />
      </div>
      <IconBtn className="xs" icon="stop" size={15} tip={t("srch.stop")} onClick={x.stop} />
      <IconBtn className="xs" id="indexing-hide" icon="x" size={15} tip={t("read.minimize")} onClick={() => app.set((s) => ({ indexing: s.indexing && { ...s.indexing, hidden: true } }))} />
    </div>
  );
}

// The knowledge page's two ways in, shown in its header: search every book and
// note, or ask about them.
const hubTabOf = (s) => s.hubTab || "ask";
export function HubTabs() {
  const tab = useStore(hubTabOf);
  return (
    <div className="seg sm hub-tabs" role="tablist" id="hub-tabs">
      {[
        ["ask", "chat", "hub.ask"],
        ["search", "search", "hub.search"],
      ].map(([id, icon, label]) => (
        <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} data-hub={id} onClick={() => app.set({ hubTab: id })}>
          <Icon name={icon} size={16} />
          <span>{t(label)}</span>
        </button>
      ))}
    </div>
  );
}

export function KnowledgeHub({ initialQuery = "" }) {
  const tab = useStore(hubTabOf);
  useEffect(() => {
    quiet(A.loadLibraryChats());
  }, []);
  return (
    <section className="hub" id="knowledge-hub" aria-label={t("hub.title")}>
      {tab === "search" ? <HubSearch initialQuery={initialQuery} /> : <LibraryChat />}
    </section>
  );
}

function HubSearch({ initialQuery }) {
  const [query, setQuery] = useState(initialQuery);
  const [types, setTypes] = useState("all");
  const state = useSearch(query, { types: types === "all" ? ["page", "note"] : [types], limit: 30 });
  return (
    <div className="hub-body">
      <label className="search big">
        <Icon name="search" size={18} />
        <input id="hub-search" type="search" autoComplete="off" placeholder={t("hub.searchPh")} aria-label={t("hub.searchPh")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="hub-filters">
        <div className="chips" id="hub-types">
          {[
            ["all", "srch.all"],
            ["page", "srch.bookText"],
            ["note", "srch.notes"],
          ].map(([k, l]) => (
            <button key={k} className={`chip${types === k ? " active" : ""}`} data-type={k} onClick={() => setTypes(k)}>
              {t(l)}
            </button>
          ))}
        </div>
        <MeaningNote compact />
      </div>
      {state.info?.unread > 0 && <p className="field-hint">{t("srch.unread", { n: state.info.unread })}</p>}
      <HitList state={state} />
    </div>
  );
}

// Conversations with the library. Its title opens the others; the language and
// level of the answers are in the question box and can change between questions.
function LibraryChat() {
  const chats = useStore((s) => s.libChats);
  const id = useStore((s) => s.libChatId);
  useStore((s) => s.libChatLang);
  useStore((s) => s.libChatLevel);
  const [q, setQ] = useState("");
  const log = useRef(null);
  const chat = A.libraryChat();
  const messages = chat?.messages || [];
  const waiting = Boolean(messages.at(-1)?.pending);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, waiting, id]);
  const send = (text) => {
    if (!text.trim() || waiting) return;
    setQ("");
    quiet(A.askLibrary(text));
  };
  const pick = (e) =>
    openMenu(e.currentTarget, [
      { header: t("hub.chats") },
      ...chats.map((c) => ({ icon: c.id === id ? "check" : "chat", label: c.title, active: c.id === id, action: () => A.openLibraryChat(c.id) })),
      ...(chat
        ? [{ sep: true }, { icon: "pencil", label: t("hub.rename"), action: () => A.renameLibraryChat(chat.id) }, { icon: "trash", label: t("common.delete"), danger: true, action: () => A.deleteLibraryChat(chat.id) }]
        : []),
    ]);
  return (
    <div className="hub-body hub-chat">
      {chats.length > 0 && (
        <header className="conv-head">
          <button type="button" className="conv-title" id="libchat-list" aria-haspopup="menu" data-tip={t("hub.chats")} onClick={pick}>
            <span>{chat?.title || t("hub.new")}</span>
            <Icon name="chevronDown" size={16} />
          </button>
          <IconBtn className="sm" id="libchat-new" icon="plus" size={18} tip={t("hub.new")} disabled={!chat} onClick={A.newLibraryChat} />
        </header>
      )}
      {messages.length > 0 ? (
        <div className="chat-log" id="libchat-log" ref={log} aria-live="polite">
          {messages.map((m, i) =>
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
                <ErrorBox message={m.error} onFix={() => A.openSettings("providers")} fix={m.fix} />
              </div>
            ) : (
              <div key={i} className="msg bot">
                <CitedAnswer text={m.content} sources={m.sources} />
                <div className="msg-actions">
                  <IconBtn className="xs" icon="copy" size={15} tip={t("common.copy")} onClick={() => navigator.clipboard.writeText(m.content)} />
                </div>
              </div>
            ),
          )}
        </div>
      ) : (
        <div className="hub-start">
          <h2>{t("hub.askPh")}</h2>
          <p className="field-hint">{t("hub.askEmpty")}</p>
        </div>
      )}
      <form
        className="ask-box"
        id="libchat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <input id="libchat-input" autoComplete="off" placeholder={t("hub.more")} aria-label={t("hub.askPh")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ask-tools">
          <label className="chip-select" data-tip={t("hub.lang")}>
            <Icon name="globe" size={15} />
            <select id="libchat-lang" aria-label={t("hub.lang")} value={A.libraryChatLang()} onChange={(e) => A.setLibraryChatLang(e.target.value)}>
              <LangOptions none={t("hub.langSame")} />
            </select>
          </label>
          <label className="chip-select" data-tip={t("tip.level")}>
            <select id="libchat-level" aria-label={t("tip.level")} value={A.libraryChatLevel()} onChange={(e) => A.setLibraryChatLevel(e.target.value)}>
              {Object.keys(LEVELS).map((l) => (
                <option key={l} value={l}>
                  {t(`level.${l}`)}
                </option>
              ))}
            </select>
          </label>
          <span className="spacer" />
          <IconBtn type="submit" className="primary sm" icon="send" size={17} tip={t("ask.send")} disabled={!q.trim() || waiting} />
        </div>
      </form>
      {!messages.length && (
        <div className="suggestions">
          {["hub.s1", "hub.s2", "hub.s3"].map((k) => (
            <button key={k} className="chip" onClick={() => send(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Settings → Search.
export function SearchSettings({ update }) {
  const s = useSettings();
  // Sarvam (EmbeddingGemma 2) first: it's the default.
  const conns = s.connections.filter((c) => DEFAULT_MODELS[c.type]).sort((a, b) => (b.type === "sarvam") - (a.type === "sarvam"));
  const m = s.search?.meaning || "off";
  const set = (meaning) =>
    update((x) => {
      x.search = { meaning, model: "" };
    });
  const conn = conns.find((c) => c.id === m);
  return (
    <>
      <p className="field-hint">{t("srch.set.intro")}</p>
      <div className="choice-list" id="search-meaning" role="radiogroup" aria-label={t("srch.set.meaning")}>
        {[
          ["off", "srch.set.off", "srch.set.offHint"],
          ...conns.map((c) => [c.id, c.type === "sarvam" ? "srch.set.sarvam" : null, c.type === "sarvam" ? "srch.set.sarvamHint" : c.type === "huggingface" ? "srch.set.hfHint" : "srch.set.serviceHint", c.name, c]),
        ].map(([id, label, hint, name, c]) => (
          <label key={id} className={`choice${m === id ? " on" : ""}`} data-meaning={id}>
            <input type="radio" name="meaning" checked={m === id} onChange={() => set(id)} />
            <span>
              <strong>{label ? t(label) : t("srch.set.with", { name })}</strong>
              <small>{t(hint)}</small>
              {c && !c.apiKey && m === id && (
                <button type="button" className="link" onClick={() => A.openSettings("providers")}>
                  {t("srch.set.needKey", { name: c.name })}
                </button>
              )}
            </span>
          </label>
        ))}
      </div>
      {conn && (
        <label className="field">
          <span>{t("srch.set.model")}</span>
          <input
            id="search-model"
            placeholder={DEFAULT_MODELS[conn.type]}
            value={s.search.model}
            onChange={(e) => {
              const v = e.target.value;
              update((x) => {
                x.search.model = v;
              });
            }}
          />
          <small className="field-hint">{t("srch.set.modelHint")}</small>
        </label>
      )}
      {m !== "off" && (
        <div className="field">
          <Btn className="primary" id="search-index-all" icon="sparkles" label={t("srch.indexAll")} onClick={() => quiet(A.indexForMeaning(null))} />
          <small className="field-hint">{t("srch.set.reindex")}</small>
        </div>
      )}
    </>
  );
}

export const meaningOn = () => getSettings().search?.meaning && getSettings().search.meaning !== "off";
