// Book formats besides PDF. Each is turned into clean HTML "pages" that the
// reader shows like PDF pages, so every feature (explain, translate, notes,
// highlights, jobs, export) works the same way.
//
//   epub · mobi / azw3 / azw (Kindle, without DRM) · docx · fb2 · html / htm ·
//   txt · md · cbz (comics)
//
// Nothing from the file runs: scripts, styles, event handlers and links are
// dropped; only text structure and pictures are kept.
import { unzipSync, unzlibSync, strFromU8 } from "fflate";
import { md } from "../ui/dom.js";

import { EXT_TO_FORMAT } from "./types.js";
export * from "./types.js";

const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to));

// What a file is, from its first bytes (falling back to its name).
export function detectFormat(bytes, name = "") {
  if (ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  if (bytes.length > 68 && ["BOOKMOBI", "TEXtREAd"].includes(ascii(bytes, 60, 68))) return "mobi";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // a zip: EPUB names itself in its first entry; Word has word/document.xml
    if (ascii(bytes, 30, 38) === "mimetype" && ascii(bytes, 38, 58).startsWith("application/epub")) return "epub";
    try {
      const names = Object.keys(unzipSync(bytes, { filter: () => false }));
      if (names.some((n) => n === "META-INF/container.xml")) return "epub";
      if (names.includes("word/document.xml")) return "docx";
    } catch {
      /* fall through to the name */
    }
    const byName = EXT_TO_FORMAT[name.split(".").pop()?.toLowerCase()];
    return byName === "docx" || byName === "epub" ? byName : "cbz";
  }
  const byName = EXT_TO_FORMAT[name.split(".").pop()?.toLowerCase()];
  if (byName) return byName;
  const head = new TextDecoder().decode(bytes.subarray(0, 2000)).trimStart().toLowerCase();
  if (head.includes("<fictionbook")) return "fb2";
  if (head.startsWith("<!doctype html") || head.startsWith("<html") || /<(body|p|h1|div)[\s>]/.test(head)) return "html";
  return "txt";
}

// ---------- sanitising ----------
const KEEP = new Set("p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code em strong b i u s sub sup br hr img figure figcaption table thead tbody tfoot tr td th caption dl dt dd small mark span cite q abbr".split(" "));
const UNWRAP = new Set("div section article main header footer aside nav a body html font center big tt ins del label".split(" "));
const BLOCKS = new Set("p h1 h2 h3 h4 h5 h6 ul ol blockquote pre figure table dl hr".split(" "));

// Clean a parsed document's body into safe HTML. `src(img)` gives a usable
// picture address (a data: URL) or null to drop it.
function cleanNode(node, doc, src) {
  const out = doc.createDocumentFragment();
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) {
      out.append(doc.createTextNode(child.nodeValue));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.localName?.toLowerCase();
    if (!tag || ["script", "style", "head", "title", "meta", "link", "svg", "math", "iframe", "object", "embed", "noscript", "template", "form", "input", "button", "select", "textarea", "audio", "video", "canvas"].includes(tag)) {
      if (tag === "svg") {
        const im = child.querySelector("image");
        const s = im && src(im.getAttribute("href") || im.getAttributeNS("http://www.w3.org/1999/xlink", "href"));
        if (s) out.append(Object.assign(doc.createElement("img"), { src: s, alt: "" }));
      }
      continue;
    }
    if (tag === "img" || tag === "image") {
      const s = src(child.getAttribute("src") || child.getAttribute("href") || child.getAttributeNS?.("http://www.w3.org/1999/xlink", "href"));
      if (s) {
        const img = doc.createElement("img");
        img.src = s;
        img.alt = child.getAttribute("alt") || "";
        out.append(img);
      }
      continue;
    }
    const inner = cleanNode(child, doc, src);
    if (KEEP.has(tag)) {
      const el = doc.createElement(tag);
      for (const a of ["colspan", "rowspan"]) if (child.hasAttribute?.(a)) el.setAttribute(a, child.getAttribute(a));
      if (tag === "ol" && child.getAttribute("start")) el.setAttribute("start", child.getAttribute("start"));
      el.append(inner);
      out.append(el);
    } else if (UNWRAP.has(tag) || true) {
      // unknown or layout-only element: keep its content
      if (["div", "section", "article"].includes(tag) && inner.childNodes.length) {
        // a div of text works as a paragraph
        const onlyInline = [...inner.childNodes].every((n) => n.nodeType === 3 || !BLOCKS.has(n.localName));
        if (onlyInline && inner.textContent.trim()) {
          const p = doc.createElement("p");
          p.append(inner);
          out.append(p);
          continue;
        }
      }
      out.append(inner);
    }
  }
  return out;
}

const parse = (text, type = "text/html") => new DOMParser().parseFromString(text, type);

// Turn top-level content into a list of blocks (HTML strings with their text length).
function blocksOf(body, src) {
  const doc = document.implementation.createHTMLDocument("");
  const frag = cleanNode(body, doc, src);
  const box = doc.createElement("div");
  box.append(frag);
  const blocks = [];
  let loose = null;
  for (const n of [...box.childNodes]) {
    const isBlock = n.nodeType === 1 && (BLOCKS.has(n.localName) || n.localName === "img" || n.localName === "li");
    if (!isBlock) {
      if (n.nodeType === 3 && !n.nodeValue.trim() && !loose) continue;
      loose ??= doc.createElement("p");
      loose.append(n);
      continue;
    }
    if (loose) blocks.push(loose), (loose = null);
    blocks.push(n);
  }
  if (loose) blocks.push(loose);
  return blocks
    .filter((b) => b.localName === "img" || b.localName === "hr" || b.querySelector?.("img") || b.textContent.trim())
    .map((b) => ({ html: b.outerHTML, text: b.textContent.replace(/\s+/g, " ").trim(), img: b.localName === "img" || Boolean(b.querySelector?.("img")), heading: /^h[1-3]$/.test(b.localName) }));
}

// Group blocks into pages of about `budget` characters, starting a new page
// at chapter starts. Very long paragraphs are split at sentence ends.
const PAGE_CHARS = 1300;
function paginate(chapters) {
  const pages = [];
  for (const blocks of chapters) {
    let cur = [];
    let size = 0;
    const flush = () => {
      if (cur.length) pages.push({ html: cur.map((b) => b.html).join(""), text: cur.map((b) => b.text).filter(Boolean).join("\n\n") });
      cur = [];
      size = 0;
    };
    for (const b of blocks) {
      const cost = b.img ? 700 : b.text.length;
      if (b.heading && size > PAGE_CHARS * 0.6) flush();
      if (!b.img && cost > PAGE_CHARS * 1.3 && /^<p[\s>]/.test(b.html)) {
        // split a huge paragraph
        const sentences = b.text.match(/[^.!?।]+[.!?।]+["'”’)]*\s*|[^.!?।]+$/g) || [b.text];
        let part = "";
        for (const s of sentences) {
          if (part.length + s.length > PAGE_CHARS && part) {
            if (size + part.length > PAGE_CHARS) flush();
            cur.push({ html: `<p>${escapeHtml(part.trim())}</p>`, text: part.trim() });
            size += part.length;
            part = "";
          }
          part += s;
        }
        if (part.trim()) {
          if (size + part.length > PAGE_CHARS) flush();
          cur.push({ html: `<p>${escapeHtml(part.trim())}</p>`, text: part.trim() });
          size += part.length;
        }
        continue;
      }
      if (size && size + cost > PAGE_CHARS) flush();
      cur.push(b);
      size += cost;
    }
    flush();
  }
  return pages.length ? pages : [{ html: "<p></p>", text: "" }];
}
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---------- picture helpers ----------
const IMG_MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif" };
function dataUrl(bytes, mime) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}
const mimeFromName = (n) => IMG_MIME[n.split(".").pop()?.toLowerCase()] || "image/jpeg";
const resolvePath = (base, href) => {
  const parts = (base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "").concat(decodeURIComponent(href.split("#")[0])).split("/");
  const out = [];
  for (const p of parts) p === ".." ? out.pop() : p && p !== "." && out.push(p);
  return out.join("/");
};

// ---------- converters ----------
async function fromEpub(bytes) {
  const files = unzipSync(bytes);
  const text = (p) => (files[p] ? strFromU8(files[p]) : "");
  const container = parse(text("META-INF/container.xml"), "application/xml");
  const opfPath = container.querySelector("rootfile")?.getAttribute("full-path");
  if (!opfPath || !files[opfPath]) throw new Error("bad-epub");
  if (files["META-INF/encryption.xml"] && /EncryptedData/.test(text("META-INF/encryption.xml")) && !/font/i.test(text("META-INF/encryption.xml"))) throw new Error("drm");
  const opf = parse(text(opfPath), "application/xml");
  const manifest = Object.fromEntries([...opf.querySelectorAll("manifest > item")].map((i) => [i.getAttribute("id"), { href: resolvePath(opfPath, i.getAttribute("href")), type: i.getAttribute("media-type") }]));
  const spine = [...opf.querySelectorAll("spine > itemref")].map((r) => manifest[r.getAttribute("idref")]).filter((x) => x && /html|xml/.test(x.type));
  const meta = (tag) => opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", tag)[0]?.textContent?.trim();
  const imgCache = new Map();
  const chapters = [];
  for (const item of spine) {
    const doc = parse(text(item.href), item.type === "text/html" ? "text/html" : "application/xhtml+xml");
    const body = doc.querySelector("parsererror") ? parse(text(item.href)).body : doc.body || doc.documentElement;
    const src = (href) => {
      if (!href || /^(https?:|data:|javascript:)/i.test(href)) return href?.startsWith("data:image/") ? href : null;
      const p = resolvePath(item.href, href);
      if (!files[p]) return null;
      if (!imgCache.has(p)) imgCache.set(p, dataUrl(files[p], mimeFromName(p)));
      return imgCache.get(p);
    };
    chapters.push(blocksOf(body, src));
  }
  // The cover picture: EPUB 3 marks it in the manifest, EPUB 2 in a <meta name="cover">.
  const coverItem = opf.querySelector('manifest > item[properties~="cover-image"]') || opf.querySelector(`manifest > item[id="${CSS.escape(opf.querySelector('meta[name="cover"]')?.getAttribute("content") || "-")}"]`);
  const coverPath = coverItem && resolvePath(opfPath, coverItem.getAttribute("href"));
  const cover = coverPath && files[coverPath] && /^image\//.test(coverItem.getAttribute("media-type") || mimeFromName(coverPath)) ? dataUrl(files[coverPath], coverItem.getAttribute("media-type") || mimeFromName(coverPath)) : undefined;
  return { pages: paginate(chapters.filter((c) => c.length)), title: meta("title"), author: meta("creator"), cover };
}

async function fromMobi(bytes) {
  const { MOBI } = await import("./vendor/mobi.js");
  const blob = new Blob([bytes]);
  const encryption = (bytes[78 + 0] !== undefined) && null; // checked by the header below
  const mobi = new MOBI({ unzlib: unzlibSync });
  let book;
  try {
    book = await mobi.open(blob);
  } catch (e) {
    throw new Error("bad-mobi");
  }
  if (mobi.headers?.palmdoc?.encryption) throw new Error("drm");
  const chapters = [];
  for (const s of book.sections) {
    if (s.linear === "no") continue;
    const url = await s.load();
    const html = await (await fetch(url)).text();
    const doc = parse(html, /<\?xml|xmlns=/.test(html.slice(0, 300)) ? "application/xhtml+xml" : "text/html");
    const body = doc.querySelector("parsererror") ? parse(html).body : doc.body || doc.documentElement;
    // pictures are blob: URLs made by the parser; turn them into data: URLs to keep
    const imgs = new Map();
    for (const img of body.querySelectorAll("img")) {
      const u = img.getAttribute("src");
      if (u?.startsWith("blob:") && !imgs.has(u)) {
        try {
          const b = await (await fetch(u)).blob();
          imgs.set(u, dataUrl(new Uint8Array(await b.arrayBuffer()), b.type || "image/jpeg"));
        } catch {
          imgs.set(u, null);
        }
      }
    }
    chapters.push(blocksOf(body, (u) => (u?.startsWith("blob:") ? imgs.get(u) : u?.startsWith("data:image/") ? u : null)));
    s.unload?.();
  }
  void encryption;
  let cover;
  try {
    const c = await book.getCover?.();
    if (c?.size) cover = dataUrl(new Uint8Array(await c.arrayBuffer()), c.type || "image/jpeg");
  } catch {}
  const m = book.metadata || {};
  return { pages: paginate(chapters.filter((c) => c.length)), title: m.title, author: [].concat(m.author || [])[0], cover };
}

async function fromDocx(bytes) {
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const res = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const body = parse(`<body>${res.value}</body>`).body;
  return { pages: paginate(splitAtHeadings(blocksOf(body, (u) => (u?.startsWith("data:image/") ? u : null)))) };
}

function fromFb2(bytes) {
  const xml = parse(new TextDecoder().decode(bytes), "application/xml");
  if (xml.querySelector("parsererror")) throw new Error("bad-file");
  const bins = Object.fromEntries([...xml.getElementsByTagName("binary")].map((b) => [b.getAttribute("id"), `data:${b.getAttribute("content-type") || "image/jpeg"};base64,${b.textContent.replace(/\s/g, "")}`]));
  const doc = document.implementation.createHTMLDocument("");
  const conv = (node) => {
    const frag = doc.createDocumentFragment();
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        frag.append(c.nodeValue);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.localName;
      const map = { p: "p", emphasis: "em", strong: "strong", "subtitle": "h3", "text-author": "p", epigraph: "blockquote", cite: "blockquote", poem: "blockquote", stanza: "p", v: "span", sub: "sub", sup: "sup", strikethrough: "s", code: "code", table: "table", tr: "tr", td: "td", th: "th" };
      if (tag === "title") {
        const h = doc.createElement("h2");
        h.textContent = c.textContent.trim();
        frag.append(h);
      } else if (tag === "image") {
        const id = (c.getAttribute("l:href") || c.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "").replace(/^#/, "");
        if (bins[id]) frag.append(Object.assign(doc.createElement("img"), { src: bins[id], alt: "" }));
      } else if (tag === "empty-line") frag.append(doc.createElement("br"));
      else if (map[tag]) {
        const el = doc.createElement(map[tag]);
        el.append(conv(c));
        if (tag === "v") el.append(doc.createElement("br"));
        frag.append(el);
      } else frag.append(conv(c));
    }
    return frag;
  };
  const chapters = [];
  for (const body of xml.getElementsByTagName("body")) {
    if (body.getAttribute("name") === "notes") continue;
    const sections = [...body.children].filter((c) => c.localName === "section");
    for (const sec of sections.length ? sections : [body]) {
      const box = doc.createElement("div");
      box.append(conv(sec));
      chapters.push(blocksOf(box, (u) => u));
    }
  }
  const title = xml.getElementsByTagName("book-title")[0]?.textContent?.trim();
  return { pages: paginate(chapters.filter((c) => c.length)), title };
}

function splitAtHeadings(blocks) {
  const out = [[]];
  for (const b of blocks) {
    if (/^<h[12][\s>]/.test(b.html) && out.at(-1).length) out.push([]);
    out.at(-1).push(b);
  }
  return out;
}

function decodeText(bytes) {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Many old text files are Windows-1252; the replacement character gives them away.
  return (utf8.match(/\uFFFD/g) || []).length > 20 ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

function fromHtml(bytes) {
  const doc = parse(decodeText(bytes));
  const src = (u) => (u?.startsWith("data:image/") ? u : null); // pictures from the web aren't loaded
  return { pages: paginate(splitAtHeadings(blocksOf(doc.body, src))), title: doc.title?.trim() || undefined };
}

function fromMarkdown(bytes) {
  const body = parse(`<body>${md(decodeText(bytes))}</body>`).body;
  return { pages: paginate(splitAtHeadings(blocksOf(body, () => null))) };
}

function fromText(bytes) {
  const paras = decodeText(bytes).replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const html = paras.map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
  return { pages: paginate([blocksOf(parse(`<body>${html}</body>`).body, () => null)]) };
}

function fromCbz(bytes) {
  const files = unzipSync(bytes);
  const names = Object.keys(files).filter((n) => /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(n) && !n.startsWith("__MACOSX")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!names.length) throw new Error("bad-file");
  return { pages: names.map((n) => ({ html: `<img class="comic" src="${dataUrl(files[n], mimeFromName(n))}" alt="">`, text: "" })), fixed: true };
}

const CONVERT = { epub: fromEpub, mobi: fromMobi, docx: fromDocx, fb2: fromFb2, html: fromHtml, md: fromMarkdown, txt: fromText, cbz: fromCbz };

/**
 * Open a non-PDF book. Returns { pages: [{ html, text }], title?, author? }.
 * Errors: "drm" (protected), "bad-file"/"bad-epub"/"bad-mobi".
 */
export async function openFlowBook(bytes, format) {
  const fn = CONVERT[format];
  if (!fn) throw new Error("unsupported");
  try {
    return await fn(bytes);
  } catch (e) {
    if (["drm", "bad-epub", "bad-mobi", "bad-file"].includes(e.message)) throw e;
    console.warn(e);
    throw new Error("bad-file");
  }
}
