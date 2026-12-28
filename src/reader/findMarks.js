// Marks for the find bar: boxes over each match in a drawn page's text, placed
// in shares of the page so zooming a flowing page keeps them on their words.
export function drawFindMarks(pageEl, re, current = -1) {
  pageEl.querySelector(":scope > .find-layer")?.remove();
  const root = re && pageEl.querySelector(":scope > .textLayer, :scope > .flow-page");
  if (!root) return;
  // One string of the page's text, and where each text node starts in it. Pieces
  // are separated by a space, as in the text the matches were counted in.
  const nodes = [];
  let text = "";
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data) continue;
    nodes.push({ n, at: text.length });
    text += n.data + (root.classList.contains("textLayer") || breaks(n) ? " " : "");
  }
  const box = pageEl.getBoundingClientRect();
  if (!box.width) return;
  const layer = document.createElement("div");
  layer.className = "find-layer";
  const found = [...text.matchAll(re)];
  const on = Math.min(current, found.length - 1);
  const range = document.createRange();
  let i = 0;
  found.forEach((m, k) => {
    const from = m.index;
    const to = from + m[0].length;
    while (i < nodes.length - 1 && nodes[i + 1].at <= from) i++;
    for (let j = i; j < nodes.length && nodes[j].at < to; j++) {
      const { n, at } = nodes[j];
      const a = Math.max(0, from - at);
      const b = Math.min(n.data.length, to - at);
      if (a >= b || !n.data.slice(a, b).trim()) continue;
      range.setStart(n, a);
      range.setEnd(n, b);
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        const d = document.createElement("div");
        d.className = `find-mark${k === on ? " on" : ""}`;
        Object.assign(d.style, {
          left: `${((r.left - box.left) / box.width) * 100}%`,
          top: `${((r.top - box.top) / box.height) * 100}%`,
          width: `${(r.width / box.width) * 100}%`,
          height: `${(r.height / box.height) * 100}%`,
        });
        layer.append(d);
      }
    }
  });
  pageEl.append(layer);
}

// In a flowing page, whether a text node is the last of its paragraph: the next
// text belongs to another block. (Bold or linked words inside one stay joined.)
const BLOCK = "p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, pre, div, figcaption, dt, dd";
function breaks(n) {
  const block = n.parentElement.closest(BLOCK);
  if (n.nextSibling?.nodeName === "BR") return true;
  const end = document.createRange();
  end.selectNodeContents(block);
  end.setStartAfter(n);
  return !end.toString();
}

// Where on screen a share (0..1) of the page's text is: { top, bottom }, or null.
export function textSpot(pageEl, share) {
  const root = pageEl.querySelector(":scope > .textLayer, :scope > .flow-page");
  if (!root) return null;
  const nodes = [];
  let total = 0;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data.trim()) continue;
    nodes.push(n);
    total += n.data.length;
  }
  if (!total) return null;
  let left = Math.min(0.999, share) * total;
  const n = nodes.find((x) => (left -= x.data.length) < 0) || nodes.at(-1);
  const i = Math.max(0, Math.min(n.data.length - 1, Math.floor(left + n.data.length)));
  const range = document.createRange();
  range.setStart(n, i);
  range.setEnd(n, i + 1);
  const r = range.getBoundingClientRect();
  return r.height ? r : n.parentElement.getBoundingClientRect();
}
