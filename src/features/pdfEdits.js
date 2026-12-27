// A copy of the PDF with the reader's edits written into its pages: drawings
// (as vector lines), text boxes, highlights, and the rotation chosen in the
// app. Text boxes are drawn as pictures so every script (Hindi, Chinese, ...)
// comes out right without embedding fonts.
import { PDFDocument, PDFHexString, LineCapStyle, LineJoinStyle, degrees, rgb } from "pdf-lib";
import { rotPoint, rotRect, unrot } from "../reader/geometry.js";

const hex = (c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || "") || [0, "111827"];
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const HL = { highlight: "#ffd54a", note: "#9fd3ff" };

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
export async function pdfWithEdits(bytes, book) {
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdf.getPages();
  const extra = book.rotation || 0;
  const marks = book.marks || [];
  const hls = (book.notes || []).filter((n) => n.rects?.length && (n.kind === "highlight" || n.kind === "note"));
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
    for (const h of hls.filter((h) => h.page === n)) {
      for (const r of h.rects) {
        const u = rotRect(r, unrot(own));
        page.drawRectangle({ x: box.x + u.x * W, y: box.y + H - (u.y + u.h) * H, width: u.w * W, height: u.h * H, color: hex(HL[h.kind]), opacity: 0.4 });
      }
      // The note written on it: a comment any PDF reader shows (an icon by the highlight).
      if (h.note?.trim()) {
        const u = rotRect(h.rects[0], unrot(own));
        const x = box.x + Math.min(1, u.x + u.w) * W, y = box.y + H - u.y * H;
        const annot = pdf.context.obj({
          Type: "Annot",
          Subtype: "Text",
          Rect: [x, y - 18, x + 18, y],
          Contents: PDFHexString.fromText(h.note.trim()),
          T: PDFHexString.fromText("ReadCraft"),
          Name: "Comment",
          C: h.kind === "note" ? [0.62, 0.83, 1] : [1, 0.84, 0.29],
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
