// pdf.js viewer: continuous pages, lazy rendering, selectable text layer and
// a highlight overlay layer that our features draw on.
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export class PdfViewer {
  constructor(container, { onPageChange } = {}) {
    this.container = container;
    this.onPageChange = onPageChange;
    this.scale = 1.25;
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
  }

  // fit: start at the default zoom, shrunk so the page fits narrow screens.
  async open(bytes, { fit = false } = {}) {
    this.close();
    this.task = pdfjsLib.getDocument({ data: bytes.slice() });
    this.pdf = await this.task.promise;
    const first = await this.pdf.getPage(1);
    if (fit) {
      const cs = getComputedStyle(this.container);
      const room = this.container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const natural = first.getViewport({ scale: 1 }).width;
      this.scale = room > 0 ? Math.max(0.5, Math.min(1.25, room / natural)) : 1.25;
    }
    const vp = first.getViewport({ scale: this.scale });
    for (let n = 1; n <= this.pdf.numPages; n++) {
      const el = document.createElement("div");
      el.className = "pdf-page";
      el.dataset.page = n;
      el.style.width = `${vp.width}px`;
      el.style.height = `${vp.height}px`;
      el.innerHTML = `<div class="page-num">${n}</div>`;
      this.container.appendChild(el);
      this.pages[n] = { el, rendered: false };
      this.renderObserver.observe(el);
      this.pageObserver.observe(el);
    }
    this.onPageChange?.(1, this.pdf.numPages);
    return this.pdf.numPages;
  }

  close() {
    this.renderObserver.disconnect();
    this.pageObserver.disconnect();
    // pdf.js v6 tears a document down through its loading task.
    this.task?.destroy().catch(() => {});
    this.task = null;
    this.pdf = null;
    this.pages = [];
    this.textCache.clear();
    this.ocrCache = new Map();
    this.ocrCleaned = new Map();
    this.container.innerHTML = "";
  }

  get numPages() {
    return this.pdf?.numPages ?? 0;
  }

  async renderPage(n) {
    const slot = this.pages[n];
    if (!slot || slot.rendered || slot.rendering) return;
    slot.rendering = true;
    const page = await this.pdf.getPage(n);
    const viewport = page.getViewport({ scale: this.scale });
    const { el } = slot;
    el.style.width = `${viewport.width}px`;
    el.style.height = `${viewport.height}px`;
    el.style.setProperty("--scale-factor", this.scale);
    el.style.setProperty("--total-scale-factor", this.scale);

    const canvas = document.createElement("canvas");
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const textLayerEl = document.createElement("div");
    textLayerEl.className = "textLayer";
    const hlLayer = document.createElement("div");
    hlLayer.className = "highlight-layer";

    el.replaceChildren(canvas, hlLayer, textLayerEl);
    el.insertAdjacentHTML("beforeend", `<div class="page-num">${n}</div>`);

    await page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise;
    const textContent = await page.getTextContent();
    await new pdfjsLib.TextLayer({ textContentSource: textContent, container: textLayerEl, viewport }).render();
    slot.rendered = true;
    slot.rendering = false;
    this.drawHighlights(n);
  }

  async setScale(scale) {
    this.scale = Math.min(3, Math.max(0.5, scale));
    const keep = this.currentPage;
    const bytes = await this.pdf.getData();
    await this.open(bytes);
    this.goTo(keep);
  }

  goTo(n) {
    const slot = this.pages[Math.min(Math.max(1, n), this.numPages)];
    slot?.el.scrollIntoView({ block: "start" });
  }

  async getPageText(n) {
    if (this.textCache.has(n)) return this.textCache.get(n);
    const page = await this.pdf.getPage(n);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => i.str + (i.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    this.textCache.set(n, text);
    return text;
  }

  // Renders one page to an offscreen canvas at a higher scale, for OCR.
  async renderPageCanvas(n, scale = 3) {
    const page = await this.pdf.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  }

  // OCR text for a scanned page, cached per page. Returns "" if OCR finds nothing.
  async getOcrText(n) {
    if (!this.ocrCache) this.ocrCache = new Map();
    if (this.ocrCache.has(n)) return this.ocrCache.get(n);
    const { ocrCanvas } = await import("./ocr.js");
    const canvas = await this.renderPageCanvas(n);
    const text = await ocrCanvas(canvas);
    this.ocrCache.set(n, text);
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
