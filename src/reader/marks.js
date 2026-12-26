// Drawings and text boxes on pages ("marks").
//
//   ink:  { id, page, type: "ink", color, width, alpha, points: [[x, y], ...] }
//   text: { id, page, type: "text", x, y, text, color, size }
//
// Points are 0..1 fractions of the page in its own orientation (see
// geometry.js); width and size are in PDF points, so marks scale with zoom.
// The viewer's tool decides what a pointer does: "pen", "marker", "text",
// "eraser", or null (marks are shown but can't be touched).
import { rotPoint, unrot } from "./geometry.js";

const SVG = "http://www.w3.org/2000/svg";
const uid = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const r4 = (v) => Math.round(v * 10000) / 10000;

export class MarkLayer {
  constructor(viewer) {
    this.v = viewer;
    this.list = [];
    this.tool = null; // { tool, color, width, size }
    this.history = [];
    this.onHistory = null; // (canUndo) => void
  }

  set(list) {
    this.list = (list || []).slice();
    this.history = [];
    this.onHistory?.(false);
    this.redraw();
  }

  redraw() {
    for (let n = 1; n < this.v.pages.length; n++) this.draw(n);
  }

  setTool(tool) {
    this.tool = tool && tool.tool ? tool : null;
    const c = this.v.container;
    c.classList.toggle("drawing", Boolean(this.tool));
    for (const t of ["pen", "marker", "text", "eraser"]) c.classList.toggle(`tool-${t}`, this.tool?.tool === t);
    if (this.tool) window.getSelection()?.removeAllRanges();
    document.activeElement?.closest?.(".mark-text") && this.tool?.tool !== "text" && document.activeElement.blur();
  }

  // ---------- changes (each can be undone) ----------
  emit(op, mark, prev) {
    this.v.onMarks?.({ op, mark, all: this.list });
  }
  add(mark, record = true) {
    this.list.push(mark);
    if (record) this.push({ op: "add", mark });
    this.draw(mark.page);
    this.emit("add", mark);
  }
  remove(id, record = true) {
    const i = this.list.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [mark] = this.list.splice(i, 1);
    if (record) this.push({ op: "remove", mark });
    this.draw(mark.page);
    this.emit("remove", mark);
  }
  update(mark, record = true) {
    const i = this.list.findIndex((m) => m.id === mark.id);
    if (i < 0) return this.add(mark, record);
    const prev = this.list[i];
    this.list[i] = mark;
    if (record) this.push({ op: "update", mark, prev });
    this.draw(mark.page);
    this.emit("update", mark, prev);
  }
  push(entry) {
    this.history.push(entry);
    if (this.history.length > 200) this.history.shift();
    this.onHistory?.(true);
  }
  undo() {
    const e = this.history.pop();
    this.onHistory?.(this.history.length > 0);
    if (!e) return false;
    if (e.op === "add") this.remove(e.mark.id, false);
    else if (e.op === "remove") this.add(e.mark, false);
    else this.update(e.prev, false);
    this.v.goTo?.(e.mark.page);
    return true;
  }

  // ---------- geometry ----------
  // A screen point → page fraction in the page's own orientation.
  toPage(layer, cx, cy) {
    const b = layer.getBoundingClientRect();
    const d = [(cx - b.left) / (b.width || 1), (cy - b.top) / (b.height || 1)];
    return rotPoint(d.map((x) => Math.min(1, Math.max(0, x))), unrot(this.v.rotation)).map(r4);
  }
  size(n) {
    const s = this.v.pages[n]?.size || this.v.pageSize || { width: 600, height: 800 };
    return [s.width, s.height];
  }

  // ---------- drawing ----------
  makeLayer(n) {
    const layer = document.createElement("div");
    layer.className = "mark-layer";
    layer.dataset.page = n;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("preserveAspectRatio", "none");
    layer.append(svg);
    this.listen(layer, n);
    return layer;
  }

  draw(n) {
    const layer = this.v.pages[n]?.el.querySelector(".mark-layer");
    if (!layer) return;
    const [W, H] = this.size(n);
    const svg = layer.querySelector("svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const live = svg.querySelector(".live");
    svg.replaceChildren(...this.list.filter((m) => m.page === n && m.type === "ink").map((m) => this.path(m, W, H)));
    if (live) svg.append(live);
    const editing = layer.querySelector(".mark-text.editing");
    for (const el of layer.querySelectorAll(".mark-text:not(.editing)")) el.remove();
    for (const m of this.list.filter((m) => m.page === n && m.type === "text")) {
      if (editing?.dataset.mark === m.id) continue;
      layer.append(this.textBox(m));
    }
  }

  d(points, W, H) {
    const pts = points.map((p) => rotPoint(p, this.v.rotation)).map(([x, y]) => [r4(x * W), r4(y * H)]);
    if (pts.length === 1) pts.push([pts[0][0] + 0.01, pts[0][1]]);
    // smooth with midpoints (quadratic curves through the samples)
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, y] = pts[i], [nx, ny] = pts[i + 1];
      d += ` Q${x} ${y} ${r4((x + nx) / 2)} ${r4((y + ny) / 2)}`;
    }
    const last = pts.at(-1);
    return `${d} L${last[0]} ${last[1]}`;
  }

  path(m, W, H) {
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", this.d(m.points, W, H));
    p.setAttribute("stroke", m.color);
    p.setAttribute("stroke-width", m.width);
    if (m.alpha < 1) p.setAttribute("stroke-opacity", m.alpha);
    p.dataset.mark = m.id;
    p.setAttribute("class", `ink${m.alpha < 1 ? " marker" : ""}`);
    return p;
  }

  textBox(m) {
    const el = document.createElement("div");
    el.className = "mark-text";
    el.dataset.mark = m.id;
    const [x, y] = rotPoint([m.x, m.y], this.v.rotation);
    Object.assign(el.style, { left: `${x * 100}%`, top: `${y * 100}%`, color: m.color, maxWidth: `${(1 - x) * 100}%` });
    el.style.setProperty("--size", m.size);
    el.textContent = m.text;
    return el;
  }

  // ---------- input ----------
  listen(layer, n) {
    let stroke = null;
    const pointers = new Set();
    const erase = (e) => {
      for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
        const id = el.dataset?.mark;
        if (id && layer.contains(el)) this.remove(id);
      }
    };
    layer.addEventListener("pointerdown", (e) => {
      const t = this.tool;
      if (!t) return;
      pointers.add(e.pointerId);
      if (pointers.size > 1) {
        // a second finger: that's a pinch, not a line
        stroke?.live.remove();
        stroke = null;
        return;
      }
      if (t.tool === "eraser") {
        e.preventDefault();
        layer.setPointerCapture?.(e.pointerId);
        erase(e);
        stroke = { erasing: true };
        return;
      }
      if (t.tool === "text") {
        const box = e.target.closest(".mark-text");
        if (box) return; // edit it (focus happens on click)
        stroke = { tap: [e.clientX, e.clientY] };
        return;
      }
      e.preventDefault();
      layer.setPointerCapture?.(e.pointerId);
      const marker = t.tool === "marker";
      const mark = { id: uid(), page: n, type: "ink", color: t.color, width: marker ? t.width * 4 : t.width, alpha: marker ? 0.35 : 1, points: [this.toPage(layer, e.clientX, e.clientY)] };
      const [W, H] = this.size(n);
      const live = this.path(mark, W, H);
      live.classList.add("live");
      layer.querySelector("svg").append(live);
      stroke = { mark, live, W, H };
    });
    layer.addEventListener("pointermove", (e) => {
      if (!stroke || pointers.size > 1) return;
      if (stroke.erasing) return erase(e);
      if (!stroke.mark) return;
      const events = e.getCoalescedEvents?.() || [e];
      for (const ev of events) {
        const p = this.toPage(layer, ev.clientX, ev.clientY);
        const q = stroke.mark.points.at(-1);
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.0015) stroke.mark.points.push(p);
      }
      stroke.live.setAttribute("d", this.d(stroke.mark.points, stroke.W, stroke.H));
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      const s = stroke;
      stroke = null;
      if (!s) return;
      if (s.mark) {
        s.live.remove();
        if (e.type !== "pointercancel") this.add(s.mark);
      } else if (s.tap && e.type === "pointerup" && Math.hypot(e.clientX - s.tap[0], e.clientY - s.tap[1]) < 8) {
        const [x, y] = this.toPage(layer, e.clientX, e.clientY);
        const t = this.tool;
        this.editText(layer, { id: uid(), page: n, type: "text", x, y, text: "", color: t.color, size: t.size || 14 }, true);
      }
    };
    for (const type of ["pointerup", "pointercancel"]) layer.addEventListener(type, end);
    layer.addEventListener("click", (e) => {
      if (this.tool?.tool !== "text") return;
      const box = e.target.closest(".mark-text:not(.editing)");
      const m = box && this.list.find((x) => x.id === box.dataset.mark);
      if (m) this.editText(layer, m, false, box);
    });
  }

  editText(layer, mark, isNew, el = null) {
    el ||= this.textBox(mark);
    if (!el.isConnected) layer.append(el);
    el.classList.add("editing");
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.spellcheck = true;
    el.setAttribute("role", "textbox");
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const done = () => {
      el.removeEventListener("blur", done);
      el.classList.remove("editing");
      el.removeAttribute("contenteditable");
      const text = el.innerText.replace(/\n+$/, "");
      if (!text.trim()) {
        el.remove();
        if (!isNew) this.remove(mark.id);
      } else if (isNew) {
        el.remove();
        this.add({ ...mark, text });
      } else if (text !== mark.text) {
        el.remove();
        this.update({ ...mark, text });
      }
    };
    el.addEventListener("blur", done);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) e.preventDefault(), el.blur();
      e.stopPropagation();
    });
  }
}
