// Talk to the book: speak or write to it, and it answers as itself, from its
// own pages, in ink that appears on the paper and (optionally) out loud.
import { useEffect, useRef, useState } from "react";
import { getSettings } from "../config.js";
import { ai, isConfigured, isReady } from "../providers/index.js";
import { useSettings } from "./hooks.js";
import { listen, voiceInputAvailable } from "../features/voiceInput.js";
import { t } from "../i18n/index.js";
import { app, toast, useStore } from "./store.js";
import { addNote, clearChat, connectAi, setPref as setPrefLang, talkToBook } from "./actions.js";
import { Modal } from "./Overlays.jsx";
import { ErrorBox, Icon, IconBtn, LangOptions } from "./ui.jsx";

const prefKey = "readcraft.talk";
const loadPrefs = () => ({ voice: true, keep: false, ...JSON.parse(localStorage.getItem(prefKey) || "{}") });

// The reply appears word by word, like ink soaking into the page.
function Ink({ text, animate }) {
  const words = text.split(/(\s+)/);
  return (
    <p className={`ink${animate ? " writing" : ""}`}>
      {words.map((w, i) => (
        <span key={i} style={animate ? { animationDelay: `${Math.min(i, 400) * 28}ms` } : undefined}>
          {w}
        </span>
      ))}
    </p>
  );
}

export function TalkDialog() {
  useSettings(); // "Connect AI" can finish while this is open
  const open = useStore((s) => s.talkOpen);
  const talk = useStore((s) => s.talk);
  const book = useStore((s) => s.book);
  const [prefs, setPrefs] = useState(loadPrefs);
  // The same language as the rest of the reader, changed here or there.
  const lang = getSettings().reading.targetLang;
  const setLang = (v) => setPrefLang("targetLang", v);
  const [text, setText] = useState("");
  const [mic, setMic] = useState(null); // { level, interim }
  const [speaking, setSpeaking] = useState(false);
  const session = useRef({ rec: null, voice: null, fresh: null });
  const scroller = useRef(null);
  const setPref = (k, v) => {
    const n = { ...prefs, [k]: v };
    setPrefs(n);
    localStorage.setItem(prefKey, JSON.stringify(n));
  };
  const ready = isReady("chat");
  const canSpeakIn = voiceInputAvailable(lang);

  const stopVoice = () => {
    session.current.voice?.stop();
    session.current.voice = null;
    setSpeaking(false);
  };
  const stopMic = (cancel) => {
    const r = session.current.rec;
    session.current.rec = null;
    cancel ? r?.cancel() : r?.stop();
  };
  const close = () => {
    stopVoice();
    stopMic(true);
    setMic(null);
    app.set({ talkOpen: false });
  };

  const send = async (msg) => {
    if (!msg.trim()) return;
    setText("");
    stopVoice();
    const reply = await talkToBook(msg, { lang }).catch(() => null);
    if (!reply || !app.get().talkOpen) return;
    if (prefs.voice && isConfigured("tts")) {
      try {
        setSpeaking(true);
        const p = ai.speak(reply, { lang });
        session.current.voice = p;
        await p.done;
        if (session.current.voice !== p) return;
        session.current.voice = null;
        setSpeaking(false);
      } catch (e) {
        setSpeaking(false);
        toast(e.message, "error");
        return;
      }
    }
    // Hands-free: listen again once the book has finished.
    if (loadPrefs().keep && app.get().talkOpen && canSpeakIn) startMic();
  };

  const startMic = () => {
    if (session.current.rec) return stopMic(false);
    stopVoice();
    setMic({ level: 0, interim: "" });
    const rec = listen({ lang, onLevel: (level) => setMic((m) => m && { ...m, level }), onInterim: (interim) => setMic((m) => m && { ...m, interim }) });
    session.current.rec = rec;
    rec.result
      .then((said) => {
        if (session.current.rec !== rec && session.current.rec) return;
        session.current.rec = null;
        setMic(null);
        if (said) send(said);
        else if (app.get().talkOpen) toast(t("talk.heardNothing"));
      })
      .catch((e) => {
        session.current.rec = null;
        setMic(null);
        toast(e.message === "mic-denied" ? t("talk.micDenied") : e.message === "no-voice" ? t("talk.noVoice") : e.message, "error");
      });
  };

  // Mark the newest reply so only it is written out; scroll to the bottom.
  const last = talk[talk.length - 1];
  useEffect(() => {
    if (last?.role === "book" && last.text) session.current.fresh = last.at;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [talk.length, last?.text]);
  useEffect(() => () => (stopVoice(), stopMic(true)), []);

  const name = (book?.title || "").replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "");
  return (
    <Modal open={open} onClose={close} className="modal talk" id="talk-dialog" labelledBy="talk-title">
      <header className="talk-head">
        <span className="talk-book" aria-hidden="true">
          <Icon name="book" size={20} />
        </span>
        <div>
          <h2 id="talk-title">{t("talk.title")}</h2>
          <small>{name}</small>
        </div>
        <span className="spacer" />
        <select className="talk-lang" aria-label={t("talk.lang")} value={lang} onChange={(e) => setLang(e.target.value)}>
          <LangOptions none={t("lang.same")} />
        </select>
        {talk.length > 0 && <IconBtn icon="trash" id="talk-clear" tip={t("ask.clear")} onClick={() => (stopVoice(), clearChat("talk"))} />}
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>

      <div className="talk-paper" ref={scroller} aria-live="polite">
        <div className="talk-line book intro">
          <Ink text={t("talk.hello", { title: name })} animate={!talk.length} />
        </div>
        {talk.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="talk-line you">
              <p>{m.text}</p>
            </div>
          ) : (
            <div key={i} className={`talk-line book${m.error ? " err" : ""}`}>
              {m.pending ? (
                <p className="ink-dots" aria-label={t("talk.thinking")}>
                  <i />
                  <i />
                  <i />
                </p>
              ) : m.error ? (
                <ErrorBox message={m.error} fix={m.fix} />
              ) : (
                <>
                  <Ink text={m.text} animate={m.at === session.current.fresh && i === talk.length - 1} />
                  <span className="talk-actions">
                    <IconBtn className="xs" icon="headphones" size={15} tip={t("act.listen")} onClick={() => (stopVoice(), setSpeaking(true), (session.current.voice = ai.speak(m.text, { lang: m.lang })), session.current.voice.done.finally(() => setSpeaking(false)))} />
                    <IconBtn
                      className="xs"
                      icon="bookmarkPlus"
                      size={15}
                      tip={t("act.save")}
                      onClick={() => addNote({ page: m.page, quote: m.question, note: m.text, kind: "qa", lang: m.lang })}
                    />
                  </span>
                </>
              )}
            </div>
          ),
        )}
        {mic?.interim && (
          <div className="talk-line you interim">
            <p>{mic.interim}</p>
          </div>
        )}
      </div>

      {!ready ? (
        <footer className="talk-foot">
          <p className="field-hint">{t("talk.needsAi")}</p>
          <button type="button" className="btn primary" id="talk-connect" onClick={connectAi}>
            {t("cai.pill")}
          </button>
        </footer>
      ) : (
        <footer className="talk-foot">
          <form
            className="talk-write"
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <input id="talk-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("talk.write")} aria-label={t("talk.write")} autoComplete="off" />
            <IconBtn type="submit" icon="send" tip={t("talk.send")} disabled={!text.trim()} />
          </form>
          <div className="talk-controls">
            <label className="talk-opt">
              <input type="checkbox" checked={prefs.voice} onChange={(e) => (setPref("voice", e.target.checked), !e.target.checked && stopVoice())} />
              <span>{t("talk.voice")}</span>
            </label>
            <button
              type="button"
              id="talk-mic"
              className={`talk-mic${mic ? " on" : ""}${speaking ? " speaking" : ""}`}
              style={{ "--level": mic?.level || 0 }}
              disabled={!canSpeakIn}
              aria-pressed={Boolean(mic)}
              aria-label={t(mic ? "talk.stopListening" : speaking ? "talk.interrupt" : "talk.speak")}
              data-tip={canSpeakIn ? t(mic ? "talk.stopListening" : speaking ? "talk.interrupt" : "talk.speak") : t("talk.noVoice")}
              onClick={startMic}
            >
              <Icon name={mic ? "stop" : "mic"} size={26} />
            </button>
            <label className="talk-opt">
              <input type="checkbox" checked={prefs.keep} disabled={!canSpeakIn} onChange={(e) => setPref("keep", e.target.checked)} />
              <span>{t("talk.keep")}</span>
            </label>
          </div>
          <small className="talk-status">{mic ? t("talk.listening") : speaking ? t("talk.speaking") : canSpeakIn ? t("talk.tapToSpeak") : t("talk.noVoice")}</small>
        </footer>
      )}
    </Modal>
  );
}
