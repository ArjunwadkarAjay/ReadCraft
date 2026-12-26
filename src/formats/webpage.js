// Add → Link for web pages: keep a clean copy of the page's article as an
// HTML book, with its pictures built in, so it reads offline and highlights
// stay where they were put even if the site changes.
import { host } from "../platform.js";

// Links that point at a page about a file, rewritten to the file itself (or to
// an address that lets other sites read it).
export function directLink(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  // github.com/o/r/blob/branch/path → raw file
  const gh = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u.pathname);
  if (u.hostname === "github.com" && gh) return `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`;
  // arxiv.org/abs/ID → the PDF
  const ax = /^\/abs\/(.+)$/.exec(u.pathname);
  if (u.hostname.endsWith("arxiv.org") && ax) return `https://arxiv.org/pdf/${ax[1]}`;
  // Wikipedia articles: its page API allows reading from other sites
  const wp = /^([a-z-]+)\.(?:m\.)?wikipedia\.org$/.exec(u.hostname);
  const title = /^\/wiki\/(.+)$/.exec(u.pathname)?.[1];
  if (wp && title) return `https://${wp[1]}.wikipedia.org/api/rest_v1/page/html/${title}`;
  return url;
}

// Fetch a link's bytes: through the desktop app when there is one (no
// cross-site limits), else straight from the browser.
export async function fetchLink(url) {
  if (host?.fetchUrl) {
    const r = await host.fetchUrl(url);
    return { ok: r.ok, status: r.status, type: r.type, url: r.url, bytes: new Uint8Array(r.bytes) };
  }
  let res;
  try {
    res = await fetch(url, { redirect: "follow" });
  } catch {
    const e = new Error("blocked");
    e.blocked = true;
    throw e;
  }
  return { ok: res.ok, status: res.status, type: res.headers.get("content-type") || "", url: res.url || url, bytes: new Uint8Array(await res.arrayBuffer()) };
}

const DROP = "script, style, noscript, template, iframe, object, embed, form, button, input, select, textarea, nav, header, footer, aside, dialog, [role=navigation], [role=banner], [role=contentinfo], [role=complementary], [aria-hidden=true], [hidden], .advertisement, .ad, .ads, .cookie, .newsletter, .share, .social, .related, .comments, #comments, .mw-editsection, .navbox, .reference, sup.reference";

// The main text of a page: <article>, <main>, or the body element that
// holds the most paragraph text.
function mainContent(doc) {
  const cands = [...doc.querySelectorAll("article, main, [role=main], #content, .post, .entry-content, .article-body")];
  const score = (el) => [...el.querySelectorAll("p")].reduce((n, p) => n + p.textContent.trim().length, 0);
  const best = cands.map((el) => [el, score(el)]).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] > 400) return best[0];
  // densest block of paragraphs
  const parents = new Map();
  for (const p of doc.querySelectorAll("p")) {
    const par = p.parentElement;
    parents.set(par, (parents.get(par) || 0) + p.textContent.trim().length);
  }
  const top = [...parents].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] > 400 ? top[0] : doc.body;
}

async function toDataUrl(src) {
  try {
    const r = await fetchLink(src);
    const type = (r.type || "").split(";")[0];
    if (!r.ok || !/^image\//.test(type) || r.bytes.length > 4 * 1024 * 1024) return null;
    let bin = "";
    for (let i = 0; i < r.bytes.length; i += 0x8000) bin += String.fromCharCode(...r.bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(bin)}`;
  } catch {
    return null; // a site that won't share its pictures: the text still comes
  }
}

/**
 * html: the page's text, pageUrl: where it came from.
 * Returns { title, bytes } of a small self-contained HTML file.
 */
export async function snapshotPage(html, pageUrl) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const title =
    doc.querySelector('meta[property="og:title"]')?.content?.trim() || doc.querySelector("title")?.textContent?.trim() || doc.querySelector("h1")?.textContent?.trim() || new URL(pageUrl).hostname;
  const base = doc.querySelector("base[href]")?.getAttribute("href");
  const abs = (u) => {
    try {
      return new URL(u, new URL(base || pageUrl, pageUrl)).href;
    } catch {
      return null;
    }
  };
  const main = mainContent(doc);
  for (const el of main.querySelectorAll(DROP)) el.remove();
  // pictures: the largest candidate of srcset/lazy-load attributes, built in
  const imgs = [...main.querySelectorAll("img")].slice(0, 40);
  await Promise.all(
    imgs.map(async (img) => {
      const set = (img.getAttribute("srcset") || img.getAttribute("data-srcset") || "").split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      const src = abs(img.getAttribute("data-src") || img.getAttribute("data-original") || set.at(-1) || img.getAttribute("src") || "");
      const data = src && /^https?:/.test(src) ? await toDataUrl(src) : null;
      if (data) {
        const clean = doc.createElement("img");
        clean.src = data;
        clean.alt = img.getAttribute("alt") || "";
        img.replaceWith(clean);
      } else img.remove();
    }),
  );
  for (const el of main.querySelectorAll("picture source")) el.remove();
  const h1 = main.querySelector("h1") ? "" : `<h1>${escape(title)}</h1>`;
  const out = `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><meta name="source" content="${escape(pageUrl)}"></head><body>${h1}${main.innerHTML}<p><small>${escape(pageUrl)}</small></p></body></html>`;
  return { title, bytes: new TextEncoder().encode(out) };
}
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
