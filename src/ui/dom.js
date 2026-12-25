export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Tiny, safe Markdown subset: headings, bullets, numbered lists, quotes, bold, italics, code.
export function md(text = "") {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>")
      .replace(/`(.+?)`/g, "<code>$1</code>");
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

let toastTimer;
export function toast(msg, kind = "info") {
  const el = $("#toast");
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), kind === "error" ? 7000 : 3000);
}

export function langOptions(langs, selected) {
  return langs.map(([c, n]) => `<option value="${c}" ${c === selected ? "selected" : ""}>${esc(n)}</option>`).join("");
}

export async function busy(button, fn) {
  const label = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.innerHTML = `<span class="spin"></span> Working…`;
  }
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), "error");
    throw e;
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = label;
    }
  }
}
