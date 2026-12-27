// A copy of the PDF with the reader's edits written into its pages: drawings
// (as vector lines), text boxes, highlights, and the rotation chosen in the
// app. Text boxes are drawn as pictures so every script (Hindi, Chinese, ...)
// comes out right without embedding fonts.
import { PDFDocument, PDFHexString, PDFName, LineCapStyle, LineJoinStyle, degrees, rgb } from "pdf-lib";
import { rotPoint, rotRect, unrot } from "../reader/geometry.js";

const hex = (c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || "") || [0, "111827"];
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
// Colour per kind of note (the app's own colours for highlights and notes).
const COLOR = { highlight: "#ffd54a", note: "#9fd3ff", explanation: "#b8f0c8", translation: "#d9c8ff", qa: "#ffd1a8", summary: "#f5b8c8", rewrite: "#ffe08a", story: "#c8e6ff" };
const rgbNums = (c) => {
  const n = parseInt(/^#?([0-9a-f]{6})$/i.exec(c || "")?.[1] || "ffd54a", 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

// Text drawn to a transparent PNG, wrapped like the app does. Size in points.
function textPicture(text, { size, color, maxWidth }) {
  const k = 4; // pixels per point
  const font = `500 ${size * k}px system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans Devanagari", sans-serif`;
  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  g.font = font;
  const pad = size * 0.15 * k, line = size * 1.3 * k, max = Math.max(size * k, maxWidth * k - 2 * pad);
  const lines = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const word of para.split(/(\s+)/)) {
      const next = cur + word;
      if (cur && g.measureText(next).width > max && word.trim()) lines.push(cur.trimEnd()), (cur = word.trimStart());
      else cur = next;
      // a single word wider than the line: break it
      while (g.measureText(cur).width > max && cur.length > 1) {
        let i = cur.length - 1;
        while (i > 1 && g.measureText(cur.slice(0, i)).width > max) i--;
        lines.push(cur.slice(0, i));
        cur = cur.slice(i);
      }
    }
    lines.push(cur);
  }
  const w = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width)) + 2 * pad);
  c.width = Math.max(1, w);
  c.height = Math.ceil(lines.length * line);
  g.font = font;
  g.fillStyle = color;
  g.textBaseline = "middle";
  lines.forEach((l, i) => g.fillText(l, pad, i * line + line / 2));
  return { url: c.toDataURL("image/png"), w: c.width / k, h: c.height / k };
}

/**
 * bytes: the original PDF. book: { notes, marks, rotation }.
 * Returns the edited PDF's bytes.
 */
export async function pdfWithEdits(bytes, book, label = (n) => n.kind) {
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdf.getPages();
  const extra = book.rotation || 0;
  const marks = book.marks || [];
  // Every note goes into the file: highlights as highlight annotations, notes on a page as sticky notes.
  const notes = (book.notes || []).filter((n) => (n.note || "").trim() || (n.quote || "").trim() || n.rects?.length);
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i], n = i + 1;
    const own = page.getRotation().angle || 0;
    const box = page.getCropBox();
    const W = box.width, H = box.height;
    // a point in the app's page frame (the page as pdf.js shows it, with its own
    // rotation) → PDF user space
    const toPdf = ([x, y]) => {
      const [a, b] = rotPoint([x, y], unrot(own));
      return [box.x + a * W, box.y + H - b * H];
    };
    const pt = (nx, ny) => [box.x + nx * W, box.y + H - ny * H];
    let sticky = 0;
    for (const h of notes.filter((x) => x.page === n)) {
      // The note's type and mode first, then what it says. The original passage is
      // not repeated, except for highlights, where it is the highlighted text.
      const isMark = h.kind === "highlight" || h.kind === "note";
      const body = [label(h), isMark && h.quote ? `“${h.quote.trim()}”` : "", (h.note || "").trim()].filter(Boolean).join("\n\n");
      const color = COLOR[h.kind] || COLOR.highlight;
      if (h.rects?.length) {
        const quads = [], xs = [], ys = [];
        for (const r of h.rects) {
          const u = rotRect(r, unrot(own));
          if (isMark) {
            page.drawRectangle({ x: box.x + u.x * W, y: box.y + H - (u.y + u.h) * H, width: u.w * W, height: u.h * H, color: hex(color), opacity: 0.4 });
          }
          // QuadPoints: top-left, top-right, bottom-left, bottom-right
          const corners = [pt(u.x, u.y), pt(u.x + u.w, u.y), pt(u.x, u.y + u.h), pt(u.x + u.w, u.y + u.h)];
          for (const [x, y] of corners) (quads.push(x, y), xs.push(x), ys.push(y));
        }
        const annot = pdf.context.obj({
          Type: "Annot",
          Subtype: "Highlight",
          Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
          QuadPoints: quads,
          C: rgbNums(color),
          Contents: PDFHexString.fromText(body),
          T: PDFHexString.fromText("ReadCraft"),
          Subj: PDFHexString.fromText(h.kind),
          F: 4,
        });
        // The colour is already painted on the page: an empty appearance keeps
        // readers from painting it a second time over it.
        if (isMark) annot.set(PDFName.of("AP"), pdf.context.obj({ N: pdf.context.register(pdf.context.formXObject([], { BBox: annot.get(PDFName.of("Rect")) })) }));
        page.node.addAnnot(pdf.context.register(annot));
      } else {
        // A note on the page (explanation, translation, answer, summary): a sticky note in the top-right margin.
        // A full margin continues in a second column, so none fall off the page.
        const rows = Math.max(1, Math.floor((H - 40) / 26));
        const right = box.x + W - 8 - Math.floor(sticky / rows) * 24;
        const top = box.y + H - 28 - (sticky++ % rows) * 26;
        const annot = pdf.context.obj({
          Type: "Annot",
          Subtype: "Text",
          Rect: [right - 20, top - 20, right, top],
          Contents: PDFHexString.fromText(body),
          T: PDFHexString.fromText("ReadCraft"),
          Subj: PDFHexString.fromText(h.kind),
          Name: "Note",
          C: rgbNums(color),
          F: 4,
        });
        page.node.addAnnot(pdf.context.register(annot));
      }
    }
    for (const m of marks.filter((m) => m.page === n && m.type === "ink" && m.points?.length)) {
      // path in a top-left frame of the crop box, y down (what drawSvgPath expects)
      const pts = m.points.map((p) => {
        const [X, Y] = toPdf(p);
        return [X - box.x, box.y + H - Y];
      });
      if (pts.length === 1) pts.push([pts[0][0] + 0.01, pts[0][1]]);
      const d = `M${pts[0][0]} ${pts[0][1]}` + pts.slice(1).map(([x, y]) => ` L${x} ${y}`).join("");
      page.drawSvgPath(d, { x: box.x, y: box.y + H, borderColor: hex(m.color), borderWidth: m.width, borderOpacity: m.alpha ?? 1, borderLineCap: LineCapStyle.Round, borderLineJoin: LineJoinStyle.Round });
    }
    // Text reads upright in the final orientation (own + extra).
    const T = (own + extra) % 360;
    const dispW = T % 180 ? H : W, dispH = T % 180 ? W : H;
    for (const m of marks.filter((m) => m.page === n && m.type === "text" && m.text?.trim())) {
      // the box's top-left as the app shows it (app frame turned by `extra`)
      const [dx, dy] = rotPoint([m.x, m.y], extra);
      const pic = textPicture(m.text, { size: m.size, color: m.color, maxWidth: (1 - dx) * dispW });
      const img = await pdf.embedPng(pic.url);
      // its bottom-left corner on screen, back to PDF space
      const [bx, by] = rotPoint([dx, dy + pic.h / dispH], unrot(extra));
      const [X, Y] = toPdf([bx, by]);
      page.drawImage(img, { x: X, y: Y, width: pic.w, height: pic.h, rotate: degrees(T) });
    }
    if (extra) page.setRotation(degrees((own + extra) % 360));
  }
  return pdf.save();
}
