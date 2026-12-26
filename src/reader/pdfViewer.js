// pdf.js viewer: continuous pages, lazy rendering, selectable text layer and
// a highlight overlay layer that our features draw on.
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { enableTextSelection } from "./textSelection.js";
import { attachPinchZoom } from "./pinchZoom.js";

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

export class PdfViewer {
  constructor(container, { onPageChange, onScaleChange } = {}) {
    this.container = container;
    this.onPageChange = onPageChange;
    this.onScaleChange = onScaleChange;
    this.scale = 1.25;
    this.fitWidth = true; // follow the container's width until the user zooms
    this.pageSize = null; // page 1 at scale 1: { width, height }
    this.pdf = null;
    this.pages = []; // { el, rendered, rendering }
    this.currentPage = 1;
    this.highlights = []; // { page, rects:[{x,y,w,h}] normalised 0..1, color, id }
    this.textCache = new Map();

    this.renderObserver = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) this.renderPage(Number(e.target.dataset.page));
    }, { root: container, rootMargin: "600px 0px" });

    this.pageObserver = new IntersectionObserver((entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible) {
        const n = Number(visible.target.dataset.page);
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
    const fit = this.fitScale();
    this.fitWidth = Boolean(fit) && Math.abs(scale - fit) / fit < 0.04;
    this.applyScale(this.fitWidth ? fit : this.clampScale(scale), anchor && { ...anchor, x, y });
  }

  // Width available for a page inside the scroller.
  room() {
    const cs = getComputedStyle(this.container);
    return this.container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  }

  // Scale at which page 1's width fills the reader; null while the reader is hidden.
  fitScale() {
    const room = this.room();
    if (!this.pageSize || room <= 0) return null;
    return Math.max(MIN_SCALE, Math.min(MAX_FIT, Math.floor((room / this.pageSize.width) * 1000) / 1000));
  }

  // Opens a document fitted to the reader's width. If the reader is still hidden,
  // the ResizeObserver fits it as soon as it gets a size.
  async open(bytes) {
    this.close();
    this.task = pdfjsLib.getDocument({ data: bytes.slice() });
    this.pdf = await this.task.promise;
    const first = await this.pdf.getPage(1);
    const vp1 = first.getViewport({ scale: 1 });
    this.pageSize = { width: vp1.width, height: vp1.height };
    this.fitWidth = true;
    this.scale = this.fitScale() ?? 1.25;
    for (let n = 1; n <= this.pdf.numPages; n++) {
      const el = document.createElement("div");
      el.className = "pdf-page";
      el.dataset.page = n;
      el.innerHTML = `<div class="page-num">${n}</div>`;
      this.container.appendChild(el);
      this.pages[n] = { el, rendered: false, size: null };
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
    this.pages = [];
    this.textCache.clear();
    this.container.innerHTML = "";
  }

  get numPages() {
    return this.pdf?.numPages ?? 0;
  }

  async renderPage(n) {
    const slot = this.pages[n];
    if (!slot || slot.rendered || slot.rendering) return;
    slot.rendering = true;
    const gen = this.renderGen;
    const page = await this.pdf.getPage(n);
    // The document was closed or re-zoomed meanwhile: a newer render takes over.
    if (gen !== this.renderGen || this.pages[n] !== slot) return;
    const vp1 = page.getViewport({ scale: 1 });
    slot.size = { width: vp1.width, height: vp1.height };
    const viewport = page.getViewport({ scale: this.scale });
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
      el.replaceChildren(canvas, hlLayer, textLayerEl);
      el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);
      const textContent = await page.getTextContent();
      await new pdfjsLib.TextLayer({ textContentSource: textContent, container: textLayerEl, viewport }).render();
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
    this.trimRendered();
  }

  // Manual zoom. Pass "fit" to go back to fitting the reader's width.
  setScale(scale) {
    if (!this.pdf) return;
    this.fitWidth = scale === "fit";
    const next = this.fitWidth ? this.fitScale() ?? this.scale : Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    this.applyScale(next);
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
    this.onScaleChange?.(scale, this.fitWidth);
  }

  goTo(n) {
    const target = Math.min(Math.max(1, n), this.numPages);
    const slot = this.pages[target];
    if (!slot) return;
    slot.el.scrollIntoView({ block: "start" });
    // Report the new page now; the observer would only catch up after the scroll.
    if (target !== this.currentPage) {
      this.currentPage = target;
      this.onPageChange?.(target, this.pdf.numPages);
    }
  }

  async getPageText(n) {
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
      }));
    return { text: sel.toString().trim(), page: Number(pageEl.dataset.page), rects, bounds: range.getBoundingClientRect() };
  }

  setHighlights(list) {
    this.highlights = list;
    for (let n = 1; n <= this.numPages; n++) this.drawHighlights(n);
  }

  drawHighlights(n) {
    const layer = this.pages[n]?.el.querySelector(".highlight-layer");
    if (!layer) return;
    layer.replaceChildren(
      ...this.highlights
        .filter((h) => h.page === n)
        .flatMap((h) =>
          h.rects.map((r) => {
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
