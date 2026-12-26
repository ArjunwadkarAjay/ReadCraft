// Pinch to zoom the PDF, not the page: two fingers on touch screens, trackpad
// pinch and Ctrl + scroll on computers. While the fingers move, the reader is
// scaled with a CSS transform (instant); when they lift, the pages re-render
// sharply at the new zoom, keeping the spot under the fingers where it was.
// CSS sets touch-action: pan-x pan-y on the reader so the browser leaves
// pinches to us and still scrolls with one finger.

export function attachPinchZoom(viewer, surface) {
  const c = viewer.container;
  let g = null; // { startScale, anchor, x, y, ratio }
  let wheelTimer;

  const begin = (x, y) => {
    g = { startScale: viewer.scale, anchor: viewer.anchorAt(x, y), x, y, ratio: 1 };
    const r = c.getBoundingClientRect();
    c.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
    c.style.willChange = "transform";
  };
  const update = (ratio) => {
    // Stay within the viewer's zoom limits.
    g.ratio = viewer.clampScale(g.startScale * ratio) / g.startScale;
    c.style.transform = `scale(${g.ratio})`;
  };
  const end = () => {
    if (!g) return;
    const { startScale, ratio, anchor, x, y } = g;
    g = null;
    c.style.transform = c.style.transformOrigin = c.style.willChange = "";
    if (Math.abs(ratio - 1) > 0.01) viewer.zoomAt(startScale * ratio, anchor, x, y);
  };

  // ---- touch: two fingers ----
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  let startDist = 0;
  surface.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 2 || !viewer.pdf) return;
      startDist = dist(e.touches) || 1;
      begin(...mid(e.touches));
    },
    { passive: true },
  );
  surface.addEventListener(
    "touchmove",
    (e) => {
      if (!g || e.touches.length !== 2) return;
      e.preventDefault();
      update(dist(e.touches) / startDist);
    },
    { passive: false },
  );
  const lift = (e) => g && e.touches.length < 2 && end();
  surface.addEventListener("touchend", lift);
  surface.addEventListener("touchcancel", lift);

  // ---- trackpad pinch and Ctrl + scroll (Chrome, Edge, Firefox) ----
  surface.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey || !viewer.pdf) return;
      e.preventDefault(); // otherwise the browser zooms the whole page
      if (!g) begin(e.clientX, e.clientY);
      // A mouse-wheel click is a big step (about 100px): zoom 10% per click.
      // Trackpad pinches send many small steps: follow them smoothly.
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      update(g.ratio * (Math.abs(dy) >= 50 ? (dy < 0 ? 1.1 : 1 / 1.1) : Math.exp(-dy * 0.01)));
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(end, 180);
    },
    { passive: false },
  );

  // ---- Safari: gesture events (trackpad on Mac; on iPhone just block page zoom) ----
  const touch = "ontouchstart" in window;
  surface.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    if (!touch && viewer.pdf) begin(e.clientX, e.clientY);
  });
  surface.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (!touch && g) update(e.scale);
  });
  surface.addEventListener("gestureend", (e) => {
    e.preventDefault();
    if (!touch) end();
  });
}
