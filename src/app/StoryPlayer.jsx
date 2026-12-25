// Storyboard player: one panel at a time with a slow Ken Burns pan, progress
// segments, keyboard/arrow navigation and optional narration.
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/index.js";
import { hue, wait } from "../ui/dom.js";
import { useStore } from "./store.js";
import { narrate } from "./actions.js";
import { Btn, Icon, IconBtn } from "./ui.jsx";

export function StoryPlayer({ story, onClose }) {
  useStore((s) => s.rev); // images arrive later
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const run = useRef({ playing: false, speaker: null });
  const board = useRef(null);
  const n = story.panels.length;
  const base = hue(story.title);

  const go = (i, dur = 0) => {
    setIndex(Math.max(0, Math.min(n - 1, i)));
    setDuration(dur);
  };
  const stop = () => {
    run.current.playing = false;
    run.current.speaker?.stop();
    run.current.speaker = null;
    setPlaying(false);
    setDuration(0);
  };
  const play = async () => {
    run.current.playing = true;
    setPlaying(true);
    const start = index === n - 1 ? 0 : index;
    for (let i = start; i < n && run.current.playing; i++) {
      const p = story.panels[i];
      const text = `${i === 0 ? `${story.title}. ` : ""}${p.caption}. ${p.narration}`;
      go(i, Math.max(4, text.length / 14));
      const speaker = narrate(text, story.lang);
      run.current.speaker = speaker;
      try {
        await (speaker ? speaker.done : wait(Math.max(4000, (text.length / 14) * 1000)));
      } catch {
        await wait(4000);
      }
      if (!run.current.playing) break;
      await wait(350);
    }
    if (run.current.playing) go(n - 1);
    run.current.playing = false;
    setPlaying(false);
  };

  useEffect(() => {
    stop();
    setIndex(0);
    board.current?.focus({ preventScroll: true });
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story]);

  const nav = (i) => (stop(), go(i));
  return (
    <div
      className={`storyboard${playing ? " playing" : ""}`}
      tabIndex={0}
      ref={board}
      role="region"
      aria-roledescription="carousel"
      aria-label={story.title}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") nav(index + 1);
        if (e.key === "ArrowLeft") nav(index - 1);
        if (e.key === " ") e.preventDefault(), playing ? stop() : play();
      }}
    >
      <div className="sb-progress">
        {story.panels.map((_, i) => (
          <span key={i} data-seg={i} className={i < index ? "done" : i === index ? (duration ? "running" : "current") : ""} style={{ "--dur": `${duration}s` }} onClick={() => nav(i)}>
            <i />
          </span>
        ))}
      </div>
      <div className="sb-stage">
        {story.panels.map((p, i) => (
          <figure key={i} className={`slide${i === index ? " active" : ""}`} data-i={i} style={{ "--h": (base + i * 47) % 360 }} aria-hidden={i !== index}>
            <div className={`art${p.loading ? " loading" : ""}`}>{p.image ? <img src={p.image} alt={p.image_prompt || p.caption} /> : <span className="emoji">{p.emoji || "✨"}</span>}</div>
            <figcaption>
              <span className="sb-num">
                {i + 1} / {n}
              </span>
              <h4>{p.caption}</h4>
              <p>{p.narration}</p>
            </figcaption>
          </figure>
        ))}
        <button className="sb-nav prev" data-tip={t("story.prev")} aria-label={t("story.prev")} onClick={() => nav(index - 1)}>
          <Icon name="chevronLeft" size={22} />
        </button>
        <button className="sb-nav next" data-tip={t("story.next")} aria-label={t("story.next")} onClick={() => nav(index + 1)}>
          <Icon name="chevronRight" size={22} />
        </button>
      </div>
      <div className="sb-foot">
        <div className="sb-title">
          <strong>{story.title}</strong>
          <small>{t("story.meta", { from: story.from, to: story.to })}</small>
        </div>
        <Btn className="primary sm" data-sb-play icon={playing ? "stop" : "play"} iconSize={16} label={t(playing ? "story.stop" : "story.play")} onClick={() => (playing ? stop() : play())} />
        <IconBtn className="sm" data-sb-close icon="x" size={18} tip={t("common.close")} onClick={() => (stop(), onClose())} />
      </div>
    </div>
  );
}
