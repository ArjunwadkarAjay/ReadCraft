// Storyboard player: one panel at a time with a slow Ken Burns pan, story-style
// progress segments, keyboard/arrow navigation and optional narration.
import { t } from "../i18n/index.js";
import { $, $$, esc, hue, wait } from "./dom.js";
import { icon } from "./icons.js";

export function createStoryPlayer(container, { narrate, onClose }) {
  let story = null;
  let index = 0;
  let playing = false;
  let speaker = null;

  function render(s) {
    stop();
    story = s;
    index = 0;
    const base = hue(s.title);
    container.innerHTML = `
    <div class="storyboard" tabindex="0">
      <div class="sb-progress">${s.panels.map((_, i) => `<span data-seg="${i}"><i></i></span>`).join("")}</div>
      <div class="sb-stage">
        ${s.panels
          .map(
            (p, i) => `<figure class="slide" data-i="${i}" style="--h:${(base + i * 47) % 360}">
              <div class="art">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.image_prompt || p.caption)}" />` : `<span class="emoji">${esc(p.emoji || "✨")}</span>`}</div>
              <figcaption><span class="sb-num">${i + 1} / ${s.panels.length}</span><h4>${esc(p.caption)}</h4><p>${esc(p.narration)}</p></figcaption>
            </figure>`,
          )
          .join("")}
        <button class="sb-nav prev" data-tip="${esc(t("story.prev"))}" aria-label="${esc(t("story.prev"))}">${icon("chevronLeft", 22)}</button>
        <button class="sb-nav next" data-tip="${esc(t("story.next"))}" aria-label="${esc(t("story.next"))}">${icon("chevronRight", 22)}</button>
      </div>
      <div class="sb-foot">
        <div class="sb-title"><strong>${esc(s.title)}</strong><small>${esc(t("story.meta", { from: s.from, to: s.to }))}</small></div>
        <button class="btn primary sm" data-sb-play>${icon("play", 16)}<span>${esc(t("story.play"))}</span></button>
        <button class="icon-btn sm" data-sb-close data-tip="${esc(t("common.close"))}" aria-label="${esc(t("common.close"))}">${icon("x", 18)}</button>
      </div>
    </div>`;
    const board = $(".storyboard", container);
    $(".sb-nav.prev", board).addEventListener("click", () => (stop(), go(index - 1)));
    $(".sb-nav.next", board).addEventListener("click", () => (stop(), go(index + 1)));
    $$("[data-seg]", board).forEach((seg) => seg.addEventListener("click", () => (stop(), go(Number(seg.dataset.seg)))));
    $("[data-sb-play]", board).addEventListener("click", () => (playing ? stop() : play()));
    $("[data-sb-close]", board).addEventListener("click", () => (stop(), (container.innerHTML = ""), onClose?.()));
    board.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") stop(), go(index + 1);
      if (e.key === "ArrowLeft") stop(), go(index - 1);
      if (e.key === " ") e.preventDefault(), playing ? stop() : play();
    });
    go(0);
    board.focus({ preventScroll: true });
  }

  function go(i, duration = 0) {
    if (!story) return;
    index = Math.max(0, Math.min(story.panels.length - 1, i));
    $$(".slide", container).forEach((s) => s.classList.toggle("active", Number(s.dataset.i) === index));
    $$("[data-seg]", container).forEach((seg) => {
      const n = Number(seg.dataset.seg);
      seg.className = n < index ? "done" : n === index ? (duration ? "running" : "current") : "";
      seg.style.setProperty("--dur", `${duration}s`);
    });
  }

  async function play() {
    if (!story) return;
    playing = true;
    updateButton();
    if (index === story.panels.length - 1) index = 0;
    for (let i = index; i < story.panels.length && playing; i++) {
      const p = story.panels[i];
      const text = `${i === 0 ? `${story.title}. ` : ""}${p.caption}. ${p.narration}`;
      go(i, Math.max(4, text.length / 14));
      speaker = narrate(text, story.lang);
      try {
        await (speaker ? speaker.done : wait(Math.max(4000, (text.length / 14) * 1000)));
      } catch {
        await wait(4000);
      }
      if (!playing) break;
      await wait(350);
    }
    if (playing) go(story.panels.length - 1);
    playing = false;
    updateButton();
  }

  function stop() {
    playing = false;
    speaker?.stop();
    speaker = null;
    updateButton();
    if (story) go(index);
  }

  function updateButton() {
    const b = $("[data-sb-play]", container);
    if (b) b.innerHTML = `${icon(playing ? "stop" : "play", 16)}<span>${esc(t(playing ? "story.stop" : "story.play"))}</span>`;
    $(".storyboard", container)?.classList.toggle("playing", playing);
  }

  function setImage(i, src) {
    if (!story) return;
    const art = $(`.slide[data-i="${i}"] .art`, container);
    if (art) art.innerHTML = `<img src="${esc(src)}" alt="" />`;
  }

  function setLoading(i, on) {
    $(`.slide[data-i="${i}"] .art`, container)?.classList.toggle("loading", on);
  }

  return {
    render,
    stop,
    setImage,
    setLoading,
    get story() {
      return story;
    },
  };
}
