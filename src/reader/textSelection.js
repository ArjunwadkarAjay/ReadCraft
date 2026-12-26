// Smooth text selection in pdf.js text layers, especially on phones.
//
// A text layer is absolutely positioned spans with gaps between them. When a
// selection handle is dragged over a gap, the browser snaps the selection to the
// start of the layer (or drops it). pdf.js's own viewer avoids this with an
// "end of content" block that follows the selection's moving end; this is that
// logic, adapted from pdf.js (web/text_layer_builder.js, Apache-2.0) so we don't
// have to bundle the whole pdf.js viewer.

const layers = new Map(); // textLayer element -> its endOfContent element
let listening = false;

const reset = (end, layer) => {
  layer.append(end);
  end.style.width = "";
  end.style.height = "";
  layer.classList.remove("selecting");
};

// Engines that already select text layers well (Firefox, Chromium 148+).
let modern;
function isModern(layer) {
  if (modern !== undefined) return modern;
  modern = getComputedStyle(layer).getPropertyValue("-moz-user-select") === "none";
  if (!modern) {
    const v = navigator.userAgentData?.brands?.find((b) => b.brand === "Chromium")?.version || /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
    modern = Boolean(v) && parseInt(v, 10) >= 148;
  }
  return modern;
}

function listen() {
  if (listening) return;
  listening = true;
  let pointerDown = false;
  let prevRange = null;
  document.addEventListener("pointerdown", () => (pointerDown = true));
  document.addEventListener("pointerup", () => ((pointerDown = false), layers.forEach(reset)));
  document.addEventListener("pointercancel", () => (pointerDown = false));
  window.addEventListener("blur", () => ((pointerDown = false), layers.forEach(reset)));
  document.addEventListener("keyup", () => !pointerDown && layers.forEach(reset));
  document.addEventListener("selectionchange", () => {
    for (const layer of layers.keys()) if (!layer.isConnected) layers.delete(layer);
    const sel = document.getSelection();
    if (!sel.rangeCount) return layers.forEach(reset);
    const active = new Set();
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      if (range.collapsed && !pointerDown) continue;
      for (const layer of layers.keys()) if (range.intersectsNode(layer)) active.add(layer);
    }
    for (const [layer, end] of layers) active.has(layer) ? layer.classList.add("selecting") : reset(end, layer);
    if (!active.size || isModern(active.values().next().value)) return;

    // Move the end block right after the end being dragged.
    const range = sel.getRangeAt(0);
    const modifyStart = prevRange && (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
    let anchor = modifyStart ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!modifyStart && range.endOffset === 0) {
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
        anchor = anchor?.previousSibling;
      } while (anchor && !anchor.childNodes.length);
    }
    const layer = anchor?.parentElement?.closest(".textLayer");
    const end = layers.get(layer);
    if (end) {
      end.style.width = layer.style.width;
      end.style.height = layer.style.height;
      anchor.parentElement.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
    }
    prevRange = range.cloneRange();
  });
}

// Call once a text layer has rendered.
export function enableTextSelection(layer) {
  const end = document.createElement("div");
  end.className = "endOfContent";
  layer.append(end);
  layer.addEventListener("mousedown", () => layer.classList.add("selecting"));
  layers.set(layer, end);
  listen();
}
