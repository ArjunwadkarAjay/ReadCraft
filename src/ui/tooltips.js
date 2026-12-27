// Tooltips for every element with data-tip, following Chrome's Modern Web Guidance:
// - one popover="hint" element in the top layer (popover="manual" where "hint" is
//   unsupported), so no parent's overflow, transform or dialog can clip it;
// - placed next to its trigger and flipped/clamped to stay inside the viewport;
// - hover (with a short delay, none while moving between triggers) or keyboard focus;
//   long-press on touch screens;
// - WCAG 1.4.13: dismissible with Escape, hoverable, and persistent until the
//   pointer or focus leaves.
// Works for content rendered later (React re-renders) because it uses delegation.

const SHOW_DELAY = 350;
const HIDE_DELAY = 120;
const GAP = 8;
const EDGE = 8;

export function initTooltips(root = document) {
  if (root.__rcTips) return root.__rcTips;
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.id = "rc-tooltip";
  tip.setAttribute("role", "tooltip");
  const probe = document.createElement("div");
  probe.popover = "hint";
  const hasPopover = "popover" in HTMLElement.prototype;
  if (hasPopover) tip.setAttribute("popover", probe.popover === "hint" ? "hint" : "manual");
  document.body.append(tip);

  let trigger = null;
  let showTimer = 0;
  let hideTimer = 0;
  let pressTimer = 0;
  let lastPointer = "mouse";

  const isOpen = () => (hasPopover ? tip.matches(":popover-open") : tip.classList.contains(":popover-open"));
  const findTrigger = (node) => {
    const el = node?.closest?.("[data-tip]");
    if (!el || !el.dataset.tip || el.matches(":disabled, .is-loading, [aria-disabled=true]")) return null;
    return el;
  };

  function place() {
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const want = trigger.dataset.tipPos || "top";
    const fits = {
      top: r.top - GAP - h >= EDGE,
      bottom: r.bottom + GAP + h <= vh - EDGE,
      left: r.left - GAP - w >= EDGE,
      right: r.right + GAP + w <= vw - EDGE,
    };
    const flip = { top: "bottom", bottom: "top", left: "right", right: "left" };
    const side = fits[want] ? want : fits[flip[want]] ? flip[want] : fits.top ? "top" : "bottom";
    let x;
    let y;
    if (side === "top" || side === "bottom") {
      y = side === "top" ? r.top - GAP - h : r.bottom + GAP;
      x = trigger.dataset.tipAlign === "end" ? r.right - w : r.left + r.width / 2 - w / 2;
    } else {
      x = side === "left" ? r.left - GAP - w : r.right + GAP;
      y = r.top + r.height / 2 - h / 2;
    }
    x = Math.min(vw - EDGE - w, Math.max(EDGE, x));
    y = Math.min(vh - EDGE - h, Math.max(EDGE, y));
    tip.dataset.side = side;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }

  function show(el) {
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    // Its button opened a dialog meanwhile: the hint would cover the dialog.
    if (document.querySelector("dialog:modal") && !el.closest("dialog:modal")) return;
    if (trigger && trigger !== el) unlink();
    // Inside a modal dialog everything outside it is inert, so host the tip there.
    const host = el.closest("dialog[open]") || document.body;
    if (tip.parentNode !== host) {
      if (isOpen()) hidePopover();
      host.append(tip);
    }
    trigger = el;
    tip.textContent = el.dataset.tip;
    if (normalize(el.getAttribute("aria-label")) !== normalize(el.dataset.tip) && !el.hasAttribute("aria-describedby")) {
      el.setAttribute("aria-describedby", tip.id);
      el.dataset.tipDescribed = "";
    }
    if (!isOpen()) showPopover();
    place();
  }

  function unlink() {
    if (trigger && "tipDescribed" in trigger.dataset) {
      trigger.removeAttribute("aria-describedby");
      delete trigger.dataset.tipDescribed;
    }
    trigger = null;
  }

  function hide() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (isOpen()) hidePopover();
    unlink();
  }

  const guard = (fn) => {
    try {
      fn();
    } catch {
      // Another popover is mid-transition; the tip is cosmetic, skip this time.
    }
  };
  const showPopover = () => (hasPopover ? guard(() => tip.showPopover()) : tip.classList.add(":popover-open"));
  const hidePopover = () => (hasPopover ? guard(() => tip.hidePopover()) : tip.classList.remove(":popover-open"));
  const scheduleHide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_DELAY);
  };

  root.addEventListener("pointerover", (e) => {
    lastPointer = e.pointerType;
    if (e.pointerType === "touch") return;
    if (tip.contains(e.target)) return clearTimeout(hideTimer); // hoverable
    const el = findTrigger(e.target);
    if (!el) return trigger && scheduleHide();
    if (el === trigger) return clearTimeout(hideTimer);
    clearTimeout(showTimer);
    // Moving straight from one trigger to the next: no delay.
    showTimer = setTimeout(() => el.isConnected && show(el), isOpen() ? 0 : SHOW_DELAY);
  });
  root.addEventListener("pointerout", (e) => {
    if (e.pointerType === "touch" || !trigger) return;
    const to = e.relatedTarget;
    if (to && (trigger.contains(to) || tip.contains(to))) return;
    scheduleHide();
  });
  // Focus can move while the browser is opening or closing another popover
  // (e.g. a menu returning focus to its button); show on the next task.
  root.addEventListener("focusin", (e) => {
    const el = findTrigger(e.target);
    if (el) setTimeout(() => el === document.activeElement && el.matches(":focus-visible") && show(el));
  });
  root.addEventListener("focusout", (e) => trigger && e.target === trigger && hide());

  // Touch: long-press shows the hint (and suppresses the native context menu).
  root.addEventListener("pointerdown", (e) => {
    lastPointer = e.pointerType;
    clearTimeout(pressTimer);
    clearTimeout(showTimer); // pressed before the hint came: no longer needed
    if (trigger && !tip.contains(e.target)) hide();
    if (e.pointerType !== "touch") return;
    const el = findTrigger(e.target);
    if (el) pressTimer = setTimeout(() => show(el), 500);
  });
  const endPress = () => {
    clearTimeout(pressTimer);
    if (lastPointer === "touch" && trigger) hideTimer = setTimeout(hide, 1500);
  };
  root.addEventListener("pointerup", endPress);
  root.addEventListener("pointercancel", endPress);
  root.addEventListener("contextmenu", (e) => lastPointer === "touch" && findTrigger(e.target) && e.preventDefault());

  // Escape dismisses the tip without moving the pointer or focus, and only the tip.
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && trigger && isOpen()) {
        e.preventDefault();
        e.stopPropagation();
        hide();
      }
    },
    true,
  );
  // Follow the trigger; drop the tip if it scrolls or is removed.
  window.addEventListener("scroll", () => trigger && (trigger.isConnected ? place() : hide()), true);
  window.addEventListener("resize", () => trigger && place());
  // Keep text in sync when the trigger's tip changes while open (e.g. Play → Stop).
  new MutationObserver(() => {
    if (!trigger) return;
    if (!trigger.isConnected || !trigger.dataset.tip) return hide();
    if (tip.textContent !== trigger.dataset.tip) (tip.textContent = trigger.dataset.tip), place();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-tip"], childList: true });

  root.__rcTips = { hide };
  return root.__rcTips;
}

const normalize = (s) => (s || "").replace(/\s+/g, " ").trim();
