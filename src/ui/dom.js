import { icon } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Tiny, safe Markdown subset: headings, bullets, numbered lists, quotes, bold, italics, code.
export function md(text = "") {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>")
      .replace(/`(.+?)`/g, "<code>$1</code>")
      // [S2]: a numbered source an AI answer cites (search/index.js retrieve)
      .replace(/\[S(\d{1,2})\]/g, '<button type="button" class="cite" data-cite="$1">$1</button>');
  const out = [];
  let list = null;
  const close = () => list && (out.push(`</${list}>`), (list = null));
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) close(), out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`);
    else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) list !== "ul" && (close(), out.push("<ul>"), (list = "ul")), out.push(`<li>${inline(m[1])}</li>`);
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) list !== "ol" && (close(), out.push("<ol>"), (list = "ol")), out.push(`<li>${inline(m[1])}</li>`);
    else if ((m = line.match(/^>\s?(.*)/))) close(), out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    else if (!line.trim()) close();
    else close(), out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join("");
}
export const stripMd = (s = "") => s.replace(/[#*>`_]/g, "").replace(/\n+/g, ". ");

const TOAST_ICON = { info: "info", success: "check", error: "alert" };
export function toast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `${icon(TOAST_ICON[kind] || "info", 18)}<span>${esc(msg)}</span>`;
  $("#toasts").appendChild(el);
  const remove = () => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
  };
  el.addEventListener("click", remove);
  setTimeout(remove, kind === "error" ? 7000 : 3200);
}

export function langOptions(langs, selected) {
  return langs.map(([c, n]) => `<option value="${c}" ${c === selected ? "selected" : ""}>${esc(n)}</option>`).join("");
}

// Run an async action with a loading state on its button; errors become toasts.
export async function busy(button, fn) {
  button?.classList.add("is-loading");
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), "error");
    throw e;
  } finally {
    button?.classList.remove("is-loading");
    if (button) button.disabled = false;
  }
}

export const skeleton = (lines = 4) =>
  `<div class="skeleton">${Array.from({ length: lines }, (_, i) => `<span style="width:${i === lines - 1 ? 55 : 85 + ((i * 7) % 15)}%"></span>`).join("")}</div>`;

export function hue(str = "") {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

// Generated book cover (no images needed).
export function cover(title, { small = false } = {}) {
  const h = hue(title);
  const initials = title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "").split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();
  return `<div class="cover${small ? " small" : ""}" style="--h:${h}"><span>${esc(initials || "?")}</span></div>`;
}

export function timeAgo(ts, locale) {
  const diff = (ts - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, s] of units) if (Math.abs(diff) >= s) return rtf.format(Math.round(diff / s), u);
  return rtf.format(0, "minute");
}

export const formatBytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
