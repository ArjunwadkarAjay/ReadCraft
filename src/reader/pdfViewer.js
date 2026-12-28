// pdf.js viewer: continuous pages, lazy rendering, selectable text layer and
// a highlight overlay layer that our features draw on.
import * as pdfjsLib from "pdfjs-dist";
import { pdfOptions } from "./pdfjsAssets.js";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { icon } from "../ui/icons.js";
import { md } from "../ui/dom.js";
import { enableTextSelection } from "./textSelection.js";
import { attachPinchZoom } from "./pinchZoom.js";
import { rotRect, unrot } from "./geometry.js";
import { MarkLayer } from "./marks.js";
import { drawFindMarks, textSpot } from "./findMarks.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// Zoom limits. "Fit" never enlarges past MAX_FIT, so small pages stay sharp-looking
// on wide screens; manual zoom can go further.
const MIN_SCALE = 0.1;
const MAX_SCALE = 4;
const MAX_FIT = 1.5;
// Phones run out of graphics memory with big page pictures (scanned books
// especially), and a page picture the browser drops shows black. Like pdf.js's
// own viewer: cap each page at ~5 million pixels on phones and keep only a
// few pages drawn, releasing the rest until they scroll back into view.
const PHONE = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MAX_CANVAS_PIXELS = PHONE ? 5_242_880 : 16_777_216;
const KEEP_RENDERED = PHONE ? 8 : 20;

const PIN_ICON = { note: "pencil", explanation: "sparkles", translation: "languages", qa: "chat", rewrite: "wand", summary: "bookmark", story: "film" };
const WHOLE_PAGE = { x: 0.04, y: 0.045, w: 0.92, h: 0.915 };

// Books that aren't PDFs (EPUB, Kindle, Word, HTML, text, ...) are laid out
// as pages FLOW_W wide at zoom 1, always the same width, so a highlight or a
// drawing stays on its words wherever the book is opened.
const FLOW_W = 460;
const FLOW_MAX_FIT = 1.25;
const flowEstimate = (p) => (/<img/.test(p.html) && !p.text ? 620 : Math.round(80 + (p.text.length / 50) * 27 + (p.html.match(/<(p|h\d|li|blockquote)[\s>]/g) || []).length * 9 + (p.html.match(/<img/g) || []).length * 260));

// Page text of any book without showing it (used by jobs that run in the background).
export async function loadBookText(bytes, format = "pdf") {
  if (format === "pdf") return loadPdfText(bytes);
  const { openFlowBook } = await import("../formats/index.js");
  const book = await openFlowBook(bytes, format);
  return { numPages: book.pages.length, pageText: async (n) => book.pages[n - 1]?.text || "", destroy: async () => {} };
}

// A PDF opened without showing it, and pdf.js's drawing operators (for docai.js).
export const openPdfDoc = (bytes) => pdfjsLib.getDocument(pdfOptions(bytes)).promise;
export const PDF_OPS = pdfjsLib.OPS;

// Page text from a PDF without showing it (used by jobs that run in the background).
export async function loadPdfText(bytes) {
  const task = pdfjsLib.getDocument(pdfOptions(bytes));
  const pdf = await task.promise;
  return {
    numPages: pdf.numPages,
    async pageText(n) {
      const tc = await (await pdf.getPage(n)).getTextContent();
      return tc.items.map((i) => i.str + (i.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    },
    destroy: () => task.destroy(),
  };
}

export class PdfViewer {
  constructor(container, { onPageChange, onScaleChange, onAnnotation, peekHint, onMarks, onReadChip } = {}) {
    this.onMarks = onMarks; // ({ op: "add"|"update"|"remove", mark }) when the reader draws or types
    this.peekHint = peekHint; // () => text shown on hovering an overlay
    this.container = container;
    this.onAnnotation = onAnnotation; // (id, button element) when an icon or overlay on the page is tapped
    this.onReadChip = onReadChip; // (page, button element) when a read page's badge is tapped
    this.pageViews = {}; // page → unset (the page as it is, its read text selectable) | "text" (the read text shown)
    this.onPageChange = onPageChange;
    this.onScaleChange = onScaleChange;
    this.scale = 1.25;
    this.fitWidth = true; // follow a fit (see fitMode) until the user zooms
    this.fitMode = "width"; // "width": the page fills the reader's width; "page": the whole page fits on screen
    this.pageSize = null; // page 1 at scale 1: { width, height }
    this.pdf = null;
    this.pages = []; // { el, rendered, rendering }
    this.currentPage = 1;
    this.highlights = []; // { page, rects:[{x,y,w,h}] normalised 0..1, color, id }
    this.textCache = new Map();
    this.readPages = {};
    this.rotation = 0; // extra clockwise turn chosen by the reader (0/90/180/270)
    this.marks = new MarkLayer(this); // drawings and text boxes

    this.renderObserver = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) this.renderPage(Number(e.target.dataset.page));
    }, { root: container, rootMargin: "600px 0px" });

    // The current page is the one at the reading line, a third of the way down
    // the reader. (Taking the most visible of the pages that just changed went
    // back a page after a jump: the one before was often the only change.)
    this.pageObserver = new IntersectionObserver(() => {
      const n = this.pageAtView();
      if (n) {
        if (n !== this.currentPage) {
          this.currentPage = n;
          this.onPageChange?.(n, this.pdf.numPages);
        }
      }
    }, { root: container, threshold: [0.25, 0.5, 0.75] });

    // Re-fit when the reader changes width: rotation, window resize, side panel.
    let timer;
    this.resizeObserver = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!this.pdf || !this.fitWidth) return;
        const fit = this.fitScale();
        if (fit && Math.abs(fit - this.scale) > 0.01) this.applyScale(fit);
      }, 120);
    });
    this.resizeObserver.observe(container);

    // Android and iOS can throw page pictures away while the app is in the
    // background (or under memory pressure). Redraw any that were lost.
    this.onVisible = () => document.visibilityState === "visible" && this.redrawLost();
    document.addEventListener("visibilitychange", this.onVisible);
    attachPinchZoom(this, container.parentElement || container);
  }

  clampScale(scale) {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  }

  // The page under a screen point, and where on it (0..1). Used to keep that
  // spot in place while zooming.
  anchorAt(x, y) {
    let best = null;
    for (let n = 1; n < this.pages.length; n++) {
      const r = this.pages[n].el.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (!best || d < best.d) best = { n, d, fx: (x - r.left) / (r.width || 1), fy: (y - r.top) / (r.height || 1) };
      if (d === 0) break;
    }
    return best;
  }

  // Zoom to `scale`, keeping the anchored spot under (x, y). Snaps to "fit" when close.
  zoomAt(scale, anchor, x, y) {
    if (!this.pdf) return;
    // Snap to whichever fit is within 4%.
    const near = ["width", "page"].map((m) => [m, this.fitScale(m)]).find(([, f]) => f && Math.abs(scale - f) / f < 0.04);
    this.fitWidth = Boolean(near);
    if (near) this.fitMode = near[0];
    this.applyScale(near ? near[1] : this.clampScale(scale), anchor && { ...anchor, x, y });
  }

  // Width available for a page inside the scroller.
  room() {
    const cs = getComputedStyle(this.container);
    return this.container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  }

  // Scale at which page 1 fills the reader's width ("width") or fits whole on
  // screen ("page"); null while the reader is hidden.
  fitScale(mode = this.fitMode) {
    const room = this.room();
    if (!this.pageSize || room <= 0) return null;
    let s = room / this.pageSize.width;
    if (mode === "page") {
      const cs = getComputedStyle(this.container);
      const tall = this.container.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (tall > 0) s = Math.min(s, tall / this.pageSize.height);
    }
    return Math.max(MIN_SCALE, Math.min(this.flow ? FLOW_MAX_FIT : MAX_FIT, Math.floor(s * 1000) / 1000));
  }

  // Opens a document fitted to the reader's width. If the reader is still hidden,
  // the ResizeObserver fits it as soon as it gets a size.
  // The rotation pdf.js draws a page with: its own plus the reader's.
  rot(page) {
    return ((page.rotate || 0) + this.rotation) % 360;
  }

  async open(bytes, { rotation = 0, format = "pdf" } = {}) {
    this.close();
    this.format = format;
    if (format !== "pdf") return this.openFlow(bytes, format);
    this.rotation = rotation;
    this.task = pdfjsLib.getDocument(pdfOptions(bytes));
    this.pdf = await this.task.promise;
    const first = await this.pdf.getPage(1);
    const vp1 = first.getViewport({ scale: 1, rotation: this.rot(first) });
    this.pageSize = { width: vp1.width, height: vp1.height };
    this.fitWidth = true;
    this.fitMode = "width";
    this.scale = this.fitScale() ?? 1.25;
    return this.makeSlots();
  }

  // A book that isn't a PDF: its pages are clean HTML (see formats/).
  async openFlow(bytes, format) {
    const { openFlowBook } = await import("../formats/index.js");
    const book = await openFlowBook(bytes, format);
    this.flow = book;
    this.rotation = 0;
    this.pdf = { numPages: book.pages.length, flow: true };
    this.pageSize = { width: FLOW_W, height: 900 };
    this.fitWidth = true;
    this.fitMode = "width";
    this.scale = this.fitScale() ?? 1;
    this.container.classList.add("flow");
    this.container.classList.toggle("comic", Boolean(book.fixed));
    return this.makeSlots((n) => ({ width: FLOW_W, height: flowEstimate(book.pages[n - 1]) }));
  }

  makeSlots(sizeOf = () => null) {
    for (let n = 1; n <= this.pdf.numPages; n++) {
      const el = document.createElement("div");
      el.className = "pdf-page";
      el.dataset.page = n;
      el.innerHTML = `<div class="page-num">${n}</div>`;
      this.container.appendChild(el);
      this.pages[n] = { el, rendered: false, size: sizeOf(n) };
      this.applyReadState(n);
      this.sizeSlot(n);
      this.renderObserver.observe(el);
      this.pageObserver.observe(el);
    }
    this.onScaleChange?.(this.scale, true);
    this.onPageChange?.(1, this.pdf.numPages);
    return this.pdf.numPages;
  }

  // Page slots take page 1's size until their own page has been read.
  sizeSlot(n) {
    const slot = this.pages[n];
    const size = slot.size || this.pageSize;
    slot.el.style.width = `${size.width * this.scale}px`;
    slot.el.style.height = `${size.height * this.scale}px`;
  }

  // Free a drawn page (its picture and pdf.js's decoded images); it redraws
  // when it comes near the screen again.
  release(n) {
    const s = this.pages[n];
    if (!s) return;
    for (const c of s.el.querySelectorAll("canvas")) c.width = c.height = 0;
    s.el.replaceChildren();
    s.el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);
    s.rendered = s.rendering = false;
    s.page?.cleanup();
    this.renderObserver.unobserve(s.el);
    this.renderObserver.observe(s.el);
  }

  // Keep only the pages nearest the current one drawn.
  trimRendered() {
    const drawn = [];
    for (let n = 1; n < this.pages.length; n++) if (this.pages[n].rendered) drawn.push(n);
    if (drawn.length <= KEEP_RENDERED) return;
    drawn.sort((a, b) => Math.abs(b - this.currentPage) - Math.abs(a - this.currentPage));
    for (const n of drawn.slice(0, drawn.length - KEEP_RENDERED)) this.release(n);
  }

  redrawLost() {
    for (let n = 1; n < this.pages.length; n++) {
      const s = this.pages[n];
      const ctx = s.rendered && s.el.querySelector("canvas")?.getContext("2d");
      if (ctx?.isContextLost?.()) this.release(n);
    }
  }

  close() {
    document.removeEventListener("visibilitychange", this.onVisible);
    this.renderGen = (this.renderGen || 0) + 1;
    this.renderObserver.disconnect();
    this.pageObserver.disconnect();
    // pdf.js v6 tears a document down through its loading task.
    this.task?.destroy().catch(() => {});
    this.task = null;
    this.pdf = null;
    this.flow = null;
    this.container.classList.remove("flow", "comic");
    this.pages = [];
    this.textCache.clear();
    this.readPages = {};
    this.pageViews = {};
    this.setFind(null);
    this.container.innerHTML = "";
  }

  get numPages() {
    return this.pdf?.numPages ?? 0;
  }

  // Pages read with Document AI (see docai.js): { n: { kind, text, blocks } }.
  // Their text replaces the PDF's own, and pages that had no usable text get a
  // selectable layer, so Explain, Translate and notes work on them too.
  setReadPages(pages = {}) {
    const before = this.readPages || {};
    this.readPages = pages;
    for (const n of new Set([...Object.keys(before), ...Object.keys(pages)].map(Number))) {
      this.textCache.delete(n);
      if (this.pages[n]?.rendered) this.release(n);
    }
  }

  addReadLayer(layer, n, viewport) {
    const turn = ((this.rotation || 0) % 360 + 360) % 360;
    const W = viewport.width;
    const H = viewport.height;
    // Boxes are relative to the page as Sarvam saw it, before the reader's rotation.
    const [w, h] = turn % 180 ? [H, W] : [W, H];
    const box = document.createElement("div");
    box.className = "read-layer";
    Object.assign(box.style, { width: `${w}px`, height: `${h}px`, left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`, transform: turn ? `rotate(${turn}deg)` : "" });
    const measure = new OffscreenCanvas(1, 1).getContext("2d");
    for (const b of this.readPages[n].blocks) {
      // OCR lines carry word boxes: one span per word, stretched to its width,
      // so a selection covers exactly the words under the pointer.
      if (b.words?.length) {
        const line = document.createElement("div");
        line.className = "read-line";
        // Words on a level line share its top and size, so they read as a line. On a
        // tilted one (its box is much taller than its words) each keeps its own.
        const tallest = Math.max(...b.words.map((wd) => wd.box[3] - wd.box[1]));
        const level = b.box?.length === 4 && b.box[3] - b.box[1] < tallest * 1.5;
        for (const [i, wd] of b.words.entries()) {
          const [x1, , x2] = wd.box;
          const [, y1, , y2] = level ? b.box : wd.box;
          const ww = (x2 - x1) * w;
          const hh = (y2 - y1) * h;
          if (ww <= 1 || hh <= 1) continue;
          const span = document.createElement("span");
          span.className = "read-word";
          const size = Math.max(4, hh * (level ? 0.8 : 0.9));
          measure.font = `${size}px sans-serif`;
          const natural = measure.measureText(wd.t).width || ww;
          Object.assign(span.style, { left: `${x1 * w}px`, top: `${y1 * h}px`, fontSize: `${size}px`, transform: `scaleX(${ww / natural})` });
          span.textContent = wd.t + (i < b.words.length - 1 ? " " : "\n");
          line.append(span);
        }
        box.append(line);
        continue;
      }
      if (b.box?.length !== 4 || /^\[(Picture|Photo|Chart|Diagram|Advert|Signature): /.test(b.text)) continue;
      const [x1, y1, x2, y2] = b.box;
      const bw = (x2 - x1) * w;
      const bh = (y2 - y1) * h;
      if (bw <= 1 || bh <= 1) continue;
      // Big enough to fill the box when wrapped, never taller than one line of it.
      const size = Math.max(4, Math.min(bh / 1.2, Math.sqrt((bw * bh) / (0.6 * Math.max(1, b.text.length)))));
      const d = document.createElement("div");
      d.className = "read-block";
      Object.assign(d.style, { left: `${x1 * w}px`, top: `${y1 * h}px`, width: `${bw}px`, height: `${bh}px`, fontSize: `${size}px` });
      d.textContent = b.text;
      box.append(d);
    }
    layer.append(box);
  }

  // Whether pages without usable text have been read yet: { n: "done" | "busy" | "wait" | "todo" },
  // shown as a small label on the page (see .pdf-page[data-read] in style.css).
  setReadStates(states = {}, labels = {}) {
    this.readStates = states;
    this.readLabels = labels;
    for (let n = 1; n < this.pages.length; n++) this.applyReadState(n);
  }
  applyReadState(n) {
    const el = this.pages[n]?.el;
    const st = this.flow ? null : this.readStates?.[n];
    if (!el) return;
    if (st) {
      el.dataset.read = st;
      el.dataset.readLabel = this.readLabels?.[st] || "";
    } else {
      delete el.dataset.read;
      delete el.dataset.readLabel;
    }
    if (this.pageViews[n]) el.dataset.view = this.pageViews[n];
    else delete el.dataset.view;
    this.placeChip(n);
  }

  // Read pages (and pages that couldn't be read) get a badge that opens a menu:
  // see the original page, show the read text, or read it again.
  placeChip(n) {
    const el = this.pages[n]?.el;
    if (!el) return;
    el.querySelector(":scope > .read-chip")?.remove();
    const st = el.dataset.read;
    if (!this.onReadChip || (st !== "done" && st !== "unclear")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "read-chip";
    b.dataset.state = st;
    const view = this.pageViews[n];
    b.textContent = `${(view && this.readLabels?.[`view.${view}`]) || el.dataset.readLabel} ▾`;
    b.setAttribute("aria-haspopup", "menu");
    b.addEventListener("pointerdown", (e) => e.stopPropagation());
    b.addEventListener("click", (e) => (e.stopPropagation(), this.onReadChip(n, b)));
    el.append(b);
  }

  // How a read page is shown in the viewer: unset (the page as it is, with
  // the read text under it for selecting) or "text" (the read text over the page). Search, read aloud,
  // Explain and the rest use the read text whatever the view.
  setPageView(n, view) {
    if (view) this.pageViews[n] = view;
    else delete this.pageViews[n];
    // Pages with their own text and a picture get the read text only while it's shown.
    if (this.readPages[n]?.kind === "figure" && this.pages[n]?.rendered) this.release(n);
    this.applyReadState(n);
  }
  resetPageViews() {
    this.pageViews = {};
  }

  // Which pages have no usable text (see docai.js). Pages on screen keep their drawing.
  async checkPages(opts = {}) {
    if (!this.pdf || this.flow) return null;
    const pdf = this.pdf;
    const { checkPages } = await import("./docai.js");
    const idle = () => new Promise((r) => (globalThis.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 30)));
    return checkPages(pdf, { ...opts, OPS: pdfjsLib.OPS, pause: idle, keep: (n) => this.pdf === pdf && (this.pages[n]?.rendered || this.pages[n]?.rendering) });
  }

  async renderPage(n) {
    if (this.flow) return this.renderFlowPage(n);
    const slot = this.pages[n];
    if (!slot || slot.rendered || slot.rendering) return;
    slot.rendering = true;
    const gen = this.renderGen;
    const page = await this.pdf.getPage(n);
    // The document was closed or re-zoomed meanwhile: a newer render takes over.
    if (gen !== this.renderGen || this.pages[n] !== slot) return;
    const vp1 = page.getViewport({ scale: 1, rotation: this.rot(page) });
    slot.size = { width: vp1.width, height: vp1.height };
    const viewport = page.getViewport({ scale: this.scale, rotation: this.rot(page) });
    const { el } = slot;
    el.style.width = `${viewport.width}px`;
    el.style.height = `${viewport.height}px`;
    el.style.setProperty("--scale-factor", this.scale);
    el.style.setProperty("--total-scale-factor", this.scale);

    slot.page = page;
    const makeCanvas = (budget) => {
      const c = document.createElement("canvas");
      const dpr = window.devicePixelRatio || 1;
      const ratio = Math.max(0.5, Math.min(dpr, Math.sqrt(budget / (viewport.width * viewport.height))));
      c.width = Math.floor(viewport.width * ratio);
      c.height = Math.floor(viewport.height * ratio);
      c.style.width = `${viewport.width}px`;
      c.style.height = `${viewport.height}px`;
      // A picture the browser drops (memory, app in background): draw it again.
      c.addEventListener("contextlost", () => slot.rendered && this.pages[n] === slot && this.release(n));
      return { c, ratio };
    };
    let { c: canvas, ratio } = makeCanvas(MAX_CANVAS_PIXELS);

    const textLayerEl = document.createElement("div");
    textLayerEl.className = "textLayer";
    const hlLayer = document.createElement("div");
    hlLayer.className = "highlight-layer";

    // Draw off-screen first, then swap in: a page that is still drawing (or
    // failed) shows white or its old picture, never an empty black canvas.
    const stale = el.querySelector("canvas");
    const draw = () => page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise;

    try {
      try {
        await draw();
      } catch (e) {
        if (gen !== this.renderGen || e?.name === "RenderingCancelledException") throw e;
        // Most often out of memory: free other pages and try once at a lower resolution.
        this.trimRendered();
        page.cleanup();
        canvas.width = canvas.height = 0;
        ({ c: canvas, ratio } = makeCanvas(MAX_CANVAS_PIXELS / 4));
        await draw();
      }
      if (gen !== this.renderGen || this.pages[n] !== slot) return void (canvas.width = canvas.height = 0);
      if (stale) {
        canvas.style.animation = "none";
        stale.width = stale.height = 0;
      }
      el.replaceChildren(canvas, hlLayer, textLayerEl, this.marks.makeLayer(n), this.makeAnnotLayer());
      el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);
      this.placeChip(n);
      // A page read with OCR or Document AI because its own text was missing or
      // unreadable: use only the text that was read, so selecting it gives real words.
      const replaced = this.readPages[n]?.blocks && (this.readPages[n].kind !== "figure" || this.pageViews[n] === "text");
      if (replaced) this.addReadLayer(textLayerEl, n, viewport);
      else await new pdfjsLib.TextLayer({ textContentSource: await page.getTextContent(), container: textLayerEl, viewport }).render();
      enableTextSelection(textLayerEl);
    } catch (e) {
      slot.rendering = false;
      if (gen === this.renderGen) throw e;
      return; // superseded by a zoom change
    }
    if (gen !== this.renderGen) return;
    slot.rendered = true;
    slot.rendering = false;
    this.drawHighlights(n);
    this.drawFind(n);
    this.marks.draw(n);
    this.trimRendered();
  }

  // Turn every page by the reader's rotation (0, 90, 180, 270), keeping the place.
  async setRotation(deg) {
    if (!this.pdf || this.flow) return;
    const d = ((deg % 360) + 360) % 360;
    if (d === this.rotation) return;
    const turn = (d - this.rotation + 360) % 360;
    this.rotation = d;
    if (turn % 180) {
      // portrait pages become landscape: swap the sizes we know
      const sw = (z) => z && { width: z.height, height: z.width };
      this.pageSize = sw(this.pageSize);
      for (let n = 1; n < this.pages.length; n++) this.pages[n].size = sw(this.pages[n].size);
    }
    const fit = this.fitWidth && this.fitScale();
    this.applyScale(fit || this.scale);
  }

  async renderFlowPage(n) {
    const slot = this.pages[n];
    if (!slot || slot.rendered || slot.rendering) return;
    slot.rendering = true;
    const { el } = slot;
    const box = document.createElement("div");
    box.className = "flow-page";
    box.style.width = `${FLOW_W}px`;
    box.style.transform = `scale(${this.scale})`;
    // made by formats/ from parsed, cleaned nodes: no scripts, styles or links
    box.innerHTML = this.flow.pages[n - 1].html;
    const hl = document.createElement("div");
    hl.className = "highlight-layer";
    el.style.setProperty("--scale-factor", this.scale);
    el.replaceChildren(box, hl, this.marks.makeLayer(n), this.makeAnnotLayer());
    el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);
    await Promise.all([...box.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    // (a zoom meanwhile is fine: it re-scales this box in place)
    if (this.pages[n] !== slot || !box.isConnected) return void (slot.rendering = false);
    this.fitFlowHeight(n, box);
    slot.rendered = true;
    slot.rendering = false;
    this.drawHighlights(n);
    this.drawFind(n);
    this.marks.draw(n);
    this.trimRendered();
  }

  // A flow page takes its content's height; pages above the screen growing or
  // shrinking would move the text being read, so the scroll follows.
  fitFlowHeight(n, box) {
    const slot = this.pages[n];
    const h = Math.max(200, Math.ceil(box.offsetHeight));
    if (slot.size?.height === h) return;
    const c = this.container;
    const above = slot.el.offsetTop + slot.el.offsetHeight <= c.scrollTop + 1;
    const old = slot.el.offsetHeight;
    slot.size = { width: FLOW_W, height: h };
    this.sizeSlot(n);
    if (above) {
      const prev = c.style.scrollBehavior;
      c.style.scrollBehavior = "auto";
      c.scrollTop += slot.el.offsetHeight - old;
      c.style.scrollBehavior = prev;
    }
  }

  // Manual zoom. Pass "fit" (or "width") to fit the reader's width, "page" to fit
  // the whole page on screen.
  setScale(scale) {
    if (!this.pdf) return;
    const mode = scale === "fit" ? "width" : scale === "page" ? "page" : null;
    this.fitWidth = Boolean(mode);
    if (mode) this.fitMode = mode;
    const next = mode ? this.fitScale() ?? this.scale : Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    this.applyScale(next);
    // Fit to screen shows the current page from its top.
    if (mode === "page") {
      const slot = this.pages[this.currentPage];
      const c = this.container, prev = c.style.scrollBehavior;
      c.style.scrollBehavior = "auto";
      if (slot) c.scrollTop = slot.el.offsetTop - parseFloat(getComputedStyle(c).paddingTop);
      c.style.scrollBehavior = prev;
    }
  }

  // Resize every page in place and re-render the visible ones, keeping the
  // reader on the same spot of the same page.
  applyScale(scale, anchor = null) {
    const c = this.container;
    const slot = this.pages[this.currentPage];
    const top = slot ? slot.el.offsetTop : 0;
    const within = slot ? (c.scrollTop - top) / (slot.el.offsetHeight || 1) : 0;
    const xRatio = c.scrollWidth > c.clientWidth ? (c.scrollLeft + c.clientWidth / 2) / c.scrollWidth : 0.5;

    this.scale = scale;
    this.renderGen = (this.renderGen || 0) + 1;
    for (let n = 1; n < this.pages.length; n++) {
      const s = this.pages[n];
      if (this.flow) {
        // HTML pages just scale; nothing to redraw
        this.sizeSlot(n);
        s.el.style.setProperty("--scale-factor", scale);
        const box = s.el.querySelector(".flow-page");
        if (box) box.style.transform = `scale(${scale})`;
        continue;
      }
      s.rendered = false;
      s.rendering = false;
      // Keep the old picture, stretched, until the sharp one is drawn (no blank flash).
      const old = s.el.querySelector("canvas");
      s.el.replaceChildren();
      if (old) {
        old.style.width = old.style.height = "100%";
        old.style.animation = "none";
        s.el.append(old);
      }
      s.el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);
      this.sizeSlot(n);
      // Re-observe so pages already on screen render again at the new size.
      this.renderObserver.unobserve(s.el);
      this.renderObserver.observe(s.el);
    }
    const prev = c.style.scrollBehavior;
    c.style.scrollBehavior = "auto";
    const target = anchor && this.pages[anchor.n];
    if (target) {
      // Put the pinched spot back under the fingers.
      const r = target.el.getBoundingClientRect();
      c.scrollTop += r.top + anchor.fy * r.height - anchor.y;
      c.scrollLeft += r.left + anchor.fx * r.width - anchor.x;
    } else if (slot) {
      c.scrollTop = slot.el.offsetTop + within * slot.el.offsetHeight;
      c.scrollLeft = xRatio * c.scrollWidth - c.clientWidth / 2;
    }
    c.style.scrollBehavior = prev;
    this.onScaleChange?.(scale, this.fitWidth && this.fitMode);
  }

  pageAtView() {
    const c = this.container.getBoundingClientRect();
    const line = c.top + Math.min(c.height / 3, 160);
    let best = null;
    for (const slot of Object.values(this.pages || {})) {
      const r = slot.el.getBoundingClientRect();
      if (r.top <= line && r.bottom > line) return Number(slot.el.dataset.page);
      // between two pages (in the gap): the next one down
      if (r.top > line && (!best || r.top < best.top)) best = { top: r.top, n: Number(slot.el.dataset.page) };
    }
    return best?.n ?? null;
  }

  goTo(n) {
    const target = Math.min(Math.max(1, n), this.numPages);
    const slot = this.pages[target];
    if (!slot) return;
    // Scroll only the reader: scrollIntoView would also scroll the page behind
    // the app on phones, pushing the top bar off the screen.
    // Instant: with smooth scrolling the page tracker would see the pages in
    // between and a quick second press would start from the wrong one.
    const c = this.container;
    const prev = c.style.scrollBehavior;
    c.style.scrollBehavior = "auto";
    c.scrollTop = slot.el.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - parseFloat(getComputedStyle(c).paddingTop || 0) / 2;
    c.style.scrollBehavior = prev;
    // Report the new page now; the observer would only catch up after the scroll.
    if (target !== this.currentPage) {
      this.currentPage = target;
      this.onPageChange?.(target, this.pdf.numPages);
    }
  }

  // Keep the words being read aloud on screen: `share` (0..1) of page n's text.
  // covered: pixels at the bottom hidden by the phone's sheet. With move: false
  // it only says whether they are in view.
  followText(n, share, { covered = 0, move = true } = {}) {
    const slot = this.pages[n];
    const c = this.container;
    if (!slot || !c.clientHeight) return false; // the reader isn't on screen
    const box = c.getBoundingClientRect();
    const spot = slot.rendered && textSpot(slot.el, share);
    if (!spot) {
      // Still being drawn, or a page without text: show the page.
      const here = this.pageAtView() === n;
      if (!here && move) this.goTo(n);
      return here;
    }
    const view = box.height - covered;
    const page = slot.el.getBoundingClientRect();
    const seen = (spot.top >= box.top + view * 0.08 && spot.bottom <= box.top + view * 0.72) || (page.top >= box.top - 1 && page.bottom <= box.top + view + 1);
    if (seen || !move) return seen;
    if (this.currentPage !== n && share < 0.05) this.goTo(n); // a new page: from its top
    else c.scrollTo({ top: c.scrollTop + spot.top - box.top - view * 0.22, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    return true;
  }

  async getPageText(n) {
    if (this.flow) return this.flow.pages[n - 1]?.text || "";
    if (this.readPages[n]?.text) return this.readPages[n].text;
    if (this.textCache.has(n)) return this.textCache.get(n);
    const page = await this.pdf.getPage(n);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => i.str + (i.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    this.textCache.set(n, text);
    return text;
  }

  async getRangeText(from, to) {
    const parts = [];
    for (let n = from; n <= Math.min(to, this.numPages); n++) parts.push(await this.getPageText(n));
    return parts.join("\n\n");
  }

  // Current text selection inside the viewer, with page and normalised rects.
  getSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const pageEl = (range.startContainer.parentElement || range.startContainer).closest?.(".pdf-page");
    if (!pageEl || !this.container.contains(pageEl)) return null;
    const box = pageEl.getBoundingClientRect();
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => ({
        x: (r.left - box.left) / box.width,
        y: (r.top - box.top) / box.height,
        w: r.width / box.width,
        h: r.height / box.height,
      }))
      .map((r) => rotRect(r, unrot(this.rotation)));
    return { text: sel.toString().trim(), page: Number(pageEl.dataset.page), rects, bounds: range.getBoundingClientRect() };
  }

  setHighlights(list) {
    this.highlights = list;
    for (let n = 1; n <= this.numPages; n++) this.drawHighlights(n);
  }

  // Find: mark every match of `re` on the pages (null: stop). `at` is the match
  // being looked at, { page, k }: the k-th on its page.
  setFind(re, at = null) {
    this.find = re && { re, at };
    this.container.classList.toggle("finding", Boolean(re));
    for (let n = 1; n < this.pages.length; n++) if (this.pages[n].rendered) this.drawFind(n);
  }
  drawFind(n) {
    const el = this.pages[n]?.el;
    if (el) drawFindMarks(el, this.find?.re, this.find?.at?.page === n ? this.find.at.k : -1);
  }

  // Bring the match being looked at into view, once its page is drawn.
  async revealFind() {
    const find = this.find;
    if (!find?.at) return;
    const slot = this.pages[find.at.page];
    if (!slot) return;
    const c = this.container;
    if (!slot.rendered) this.goTo(find.at.page);
    const center = () => {
      const m = slot.el.querySelector(".find-mark.on");
      if (!m) return this.currentPage !== find.at.page && this.goTo(find.at.page);
      const r = m.getBoundingClientRect();
      const box = c.getBoundingClientRect();
      const seen = r.top > box.top + 70 && r.bottom < box.bottom - 90 && r.left > box.left && r.right < box.right;
      if (seen) return;
      const prev = c.style.scrollBehavior;
      c.style.scrollBehavior = "auto";
      c.scrollTop += r.top - box.top - box.height * 0.38;
      if (r.left < box.left || r.right > box.right) c.scrollLeft += r.left - box.left - box.width / 2;
      c.style.scrollBehavior = prev;
    };
    for (let i = 0; i < 80 && this.find === find; i++) {
      if (slot.rendered && c.clientHeight) {
        center();
        // Pages above may still settle to their real height.
        await new Promise((r) => setTimeout(r, 250));
        if (this.find === find) center();
        return;
      }
      if (i === 5) this.goTo(find.at.page); // the reader may only just have been shown
      await new Promise((r) => setTimeout(r, 80));
    }
  }

  makeAnnotLayer() {
    const layer = document.createElement("div");
    layer.className = "annot-layer";
    // Press and hold a rewrite or translation to peek at the original under it;
    // a short tap opens its card.
    let hold = null;
    const unpeek = () => {
      clearTimeout(hold?.timer);
      hold?.el.classList.remove("peek");
    };
    layer.addEventListener("pointerdown", (e) => {
      const o = e.target.closest(".annot-over");
      if (!o) return;
      hold = { el: o, peeked: false, timer: setTimeout(() => (o.classList.add("peek"), (hold.peeked = true)), 300) };
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) layer.addEventListener(type, unpeek, true);
    layer.addEventListener("contextmenu", (e) => e.target.closest(".annot-over") && e.preventDefault());
    layer.addEventListener("click", (e) => {
      const b = e.target.closest("[data-id]");
      if (!b) return;
      if (hold?.peeked && hold.el === b) return void (hold = null); // that was a peek, not a tap
      this.onAnnotation?.(b.dataset.id, b);
    });
    return layer;
  }

  // Icons beside notes, translations and explanations, and rewrites or
  // translations shown over the passage itself.
  drawAnnotations(n) {
    const slot = this.pages[n];
    const layer = slot?.el.querySelector(".annot-layer");
    if (!layer) return;
    const placed = [];
    const overs = [];
    const pins = [];
    const pin = 26 / (slot.el.offsetWidth || 600);
    let corner = 0; // icons so far in the page's corner
    for (let h0 of this.highlights) {
      if (h0.page !== n) continue;
      // About the whole page: its icon is in the top right corner, and its text covers the page.
      const whole = !h0.rects?.length;
      if (whole && h0.kind === "highlight") continue;
      if (whole) h0 = { ...h0, rects: [WHOLE_PAGE] };
      const h = this.rotation && !whole ? { ...h0, rects: h0.rects.map((r) => rotRect(r, this.rotation)) } : h0;
      const x0 = Math.min(...h.rects.map((r) => r.x)), y0 = Math.min(...h.rects.map((r) => r.y));
      const x1 = Math.max(...h.rects.map((r) => r.x + r.w)), y1 = Math.max(...h.rects.map((r) => r.y + r.h));
      if (h.overlayOn && (h.note || h.pending)) {
        const o = document.createElement("button");
        o.type = "button";
        o.className = `annot-over kind-${h.kind}${h.pending ? " pending" : ""}${whole ? " whole" : ""}`;
        o.dataset.id = h.id;
        o.setAttribute("aria-label", h.kind);
        o.dataset.hint = this.peekHint?.() || "";
        Object.assign(o.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });
        const text = document.createElement("div");
        text.className = "annot-over-text";
        // lists, bold and paragraphs as they are (md() escapes everything else)
        if (!h.pending) text.innerHTML = md(h.note);
        // the passage's own line height: the overlay never gets much smaller than it
        const lineH = [...h.rects].map((r) => r.h).sort((a, b) => a - b)[Math.floor(h.rects.length / 2)] || 0.015;
        o.dataset.line = whole ? 0.02 : lineH;
        o.append(text);
        overs.push(o);
      }
      if (h.kind === "highlight") continue;
      // The icon sits at the end of the passage's first line. If another icon is
      // already there, line up beside it (or below it at the page's edge).
      const first = h.rects.reduce((a, r) => (r.y < a.y - 0.002 || (Math.abs(r.y - a.y) < 0.002 && r.x + r.w > a.x + a.w) ? r : a));
      let px = Math.min(0.96, first.x + first.w + 0.004), py = first.y + first.h / 2;
      if (whole) (px = 0.955 - corner++ * pin * 1.15), (py = 0.022);
      else for (let i = 0; i < 20 && placed.some(([qx, qy]) => Math.abs(qx - px) < pin && Math.abs(qy - py) < pin * 0.8); i++) {
        if (px + pin < 0.97) px += pin;
        else (px = Math.min(0.96, first.x + first.w + 0.004)), (py += pin);
      }
      placed.push([px, py]);
      const b = document.createElement("button");
      b.type = "button";
      b.className = `annot-pin kind-${h.kind}${h.overlayOn ? " on" : ""}`;
      b.dataset.id = h.id;
      b.setAttribute("aria-label", h.kind);
      b.style.left = `${px * 100}%`;
      b.style.top = `${py * 100}%`;
      b.innerHTML = icon(PIN_ICON[h.kind] || "pencil", 13);
      pins.push(b);
    }
    layer.replaceChildren(...overs, ...pins);
    // Fit each overlay's text inside the passage's box.
    requestAnimationFrame(() => {
      for (const o of layer.querySelectorAll(".annot-over:not(.pending):not([data-fitted])")) {
        o.dataset.fitted = "";
        o.classList.remove("grow");
        const t = o.firstChild;
        // readable floor: about 70% of the original text's size (and never below 7px)
        const pageH = this.pages[n]?.el.offsetHeight || 800;
        const floor = Math.max(7, Math.min(16, Number(o.dataset.line) * pageH * 0.7));
        const natural = Number(o.dataset.line) * pageH * 0.85;
        let lo = floor, hi = Math.max(floor + 1, Math.min(28, natural, o.clientHeight));
        for (let i = 0; i < 7; i++) {
          const mid = (lo + hi) / 2;
          t.style.fontSize = `${mid}px`;
          if (o.scrollHeight > o.clientHeight + 1 || o.scrollWidth > o.clientWidth + 1) hi = mid;
          else lo = mid;
        }
        t.style.fontSize = `${lo}px`;
        // Still too long at the smallest size: let it grow downwards instead of clipping.
        // (A whole page scrolls instead.)
        if (o.scrollHeight > o.clientHeight + 1 && !o.classList.contains("whole")) o.classList.add("grow");
      }
    });
  }

  setAnnotationsVisible(on) {
    this.container.classList.toggle("annots-off", !on);
  }

  drawHighlights(n) {
    this.drawAnnotations(n);
    const layer = this.pages[n]?.el.querySelector(".highlight-layer");
    if (!layer) return;
    layer.replaceChildren(
      ...this.highlights
        .filter((h) => h.page === n)
        .flatMap((h) =>
          h.rects.map((r0) => {
            const r = rotRect(r0, this.rotation);
            const d = document.createElement("div");
            d.className = `hl hl-${h.kind || "note"}`;
            d.dataset.id = h.id;
            Object.assign(d.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
            return d;
          }),
        ),
    );
  }
}
