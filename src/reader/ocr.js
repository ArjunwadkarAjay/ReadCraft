// Reading pages on this device with Tesseract (tesseract.js), free and open
// source. Used for pages whose text can't be read (scans, old non-Unicode
// fonts); the other option is Sarvam Document AI (docai.js).
//
// The engine (about 4 MB) and each language's model (1 to 10 MB) download from
// jsDelivr the first time and are kept by the browser (IndexedDB), so later
// pages and books need no download. Nothing about the book leaves the device.
//
// Results have the same shape as docai.js: { text, blocks: [{ tag, box, text, words }] },
// one block per line, each word with its own box so the text layer matches the page.

// Every language Tesseract reads (its "best" models, all served by jsDelivr):
// Tesseract code → language tag, for names and for matching the book's language.
const CODES = {
  afr: "af", amh: "am", ara: "ar", asm: "as", aze: "az", aze_cyrl: "az-Cyrl", bel: "be", ben: "bn", bod: "bo", bos: "bs", bre: "br",
  bul: "bg", cat: "ca", ceb: "ceb", ces: "cs", chi_sim: "zh-Hans", chi_sim_vert: "zh-Hans", chi_tra: "zh-Hant", chi_tra_vert: "zh-Hant",
  chr: "chr", cos: "co", cym: "cy", dan: "da", deu: "de", div: "dv", dzo: "dz", ell: "el", eng: "en", enm: "enm", epo: "eo", est: "et",
  eus: "eu", fao: "fo", fas: "fa", fil: "fil", fin: "fi", fra: "fr", frk: "de", frm: "frm", fry: "fy", gla: "gd", gle: "ga", glg: "gl",
  grc: "grc", guj: "gu", hat: "ht", heb: "he", hin: "hi", hrv: "hr", hun: "hu", hye: "hy", iku: "iu", ind: "id", isl: "is", ita: "it",
  ita_old: "it", jav: "jv", jpn: "ja", jpn_vert: "ja", kan: "kn", kat: "ka", kat_old: "ka", kaz: "kk", khm: "km", kir: "ky", kmr: "ku",
  kor: "ko", kor_vert: "ko", lao: "lo", lat: "la", lav: "lv", lit: "lt", ltz: "lb", mal: "ml", mar: "mr", mkd: "mk", mlt: "mt", mon: "mn",
  mri: "mi", msa: "ms", mya: "my", nep: "ne", nld: "nl", nor: "no", oci: "oc", ori: "or", pan: "pa", pol: "pl", por: "pt", pus: "ps",
  que: "qu", ron: "ro", rus: "ru", san: "sa", sin: "si", slk: "sk", slv: "sl", snd: "sd", spa: "es", spa_old: "es", sqi: "sq",
  srp: "sr-Cyrl", srp_latn: "sr-Latn", sun: "su", swa: "sw", swe: "sv", syr: "syr", tam: "ta", tat: "tt", tel: "te", tgk: "tg",
  tha: "th", tir: "ti", ton: "to", tur: "tr", uig: "ug", ukr: "uk", urd: "ur", uzb: "uz", uzb_cyrl: "uz-Cyrl", vie: "vi", yid: "yi", yor: "yo",
};
const VARIANT = { _vert: "vertical", _old: "old", frk: "Fraktur", _cyrl: "", _latn: "" };
// Some browsers lack these names in their own language.
const NATIVE = { sa: "संस्कृतम्", ne: "नेपाली", as: "অসমীয়া", or: "ଓଡ଼ିଆ", si: "සිංහල", bo: "བོད་སྐད་", dz: "རྫོང་ཁ" };
const INDIAN = ["hin", "mar", "san", "nep", "ben", "asm", "guj", "pan", "ori", "tam", "tel", "kan", "mal", "urd", "snd", "sin"];

function nameOf(code, locale) {
  const tag = CODES[code];
  const own = (l) => {
    try {
      return new Intl.DisplayNames([l], { type: "language" }).of(tag);
    } catch {
      return null;
    }
  };
  const here = own(locale) || code;
  const native = NATIVE[tag] || own(tag);
  const v = Object.entries(VARIANT).find(([k]) => (k.startsWith("_") ? code.endsWith(k) : code === k))?.[1];
  const base = native && native.toLowerCase() !== here.toLowerCase() ? `${native} · ${here}` : here;
  return v ? `${base} (${v})` : base;
}

// [code, label] for a select: the book's language first, then Indian
// languages, then the rest by name.
export function ocrLanguages(locale = "en", first) {
  const all = Object.keys(CODES).map((c) => [c, nameOf(c, locale)]);
  const rank = (c) => (c === first ? 0 : INDIAN.includes(c) ? 1 + INDIAN.indexOf(c) / 100 : 2);
  return all.sort((a, b) => rank(a[0]) - rank(b[0]) || a[1].localeCompare(b[1], locale));
}

// App language code ("hi", "zh-Hant", "od") → Tesseract code.
export function ocrLangFor(code) {
  const c = String(code || "").replace("od", "or");
  if (!c || c === "auto") return null;
  const plain = Object.keys(CODES).filter((k) => !/_(vert|old)$|^(frk|enm|frm)$/.test(k));
  return plain.find((k) => CODES[k].toLowerCase() === c.toLowerCase()) || plain.find((k) => CODES[k].split("-")[0] === c.split("-")[0]) || null;
}

const norm = (b, w, h) => [b.x0 / w, b.y0 / h, b.x1 / w, b.y1 / h];

// Read pages (1-based) of an open pdf.js document. onProgress(done, total, note)
// reports pages, and the download while the model loads; onPages({ n: result })
// gets each page as it's read.
// Writing system (as Tesseract's script detection names it) → languages written in it.
const SCRIPTS = {
  Devanagari: ["hin", "mar", "san", "nep"], Bengali: ["ben", "asm"], Kannada: ["kan"], Tamil: ["tam"], Telugu: ["tel"], Malayalam: ["mal"],
  Gujarati: ["guj"], Gurmukhi: ["pan"], Oriya: ["ori"], Sinhala: ["sin"], Arabic: ["ara", "urd", "fas", "pus", "snd", "uig"],
  Cyrillic: ["rus", "ukr", "bul", "srp", "mkd", "bel", "kaz", "kir", "mon", "tgk", "tat"], Greek: ["ell", "grc"], Hebrew: ["heb", "yid"],
  Han: ["chi_sim", "chi_tra"], HanS: ["chi_sim"], HanT: ["chi_tra"], Japanese: ["jpn"], Hangul: ["kor"], Thai: ["tha"], Lao: ["lao"],
  Khmer: ["khm"], Myanmar: ["mya"], Tibetan: ["bod", "dzo"], Ethiopic: ["amh", "tir"], Georgian: ["kat"], Armenian: ["hye"],
  Syriac: ["syr"], Thaana: ["div"], Cherokee: ["chr"], Canadian_Aboriginal: ["iku"],
};
const NON_LATIN = new Set(Object.values(SCRIPTS).flat());

// Find which writing system pages are in (Tesseract's script detection, which
// needs no language model), then the language for it: the book's own if it is
// written that way, else the main one. Many books are set to the app's default
// language, so this is what makes "Automatic" work for, say, a Kannada scan.
async function detectLang(pdf, pageNums, hint) {
  const { createWorker } = await import("tesseract.js");
  const w = await createWorker("osd", 0, { legacyCore: true, legacyLang: true });
  const votes = {};
  try {
    for (const n of pageNums.slice(0, 3)) {
      const { blob } = await renderPage(pdf, n, 1600);
      const { data } = await w.detect(blob).catch(() => ({ data: {} }));
      if (data.script) votes[data.script] = (votes[data.script] || 0) + (data.script_confidence || 1);
    }
  } finally {
    w.terminate().catch(() => {});
  }
  const script = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!script) return hint || "eng";
  if (script === "Latin") return hint && !NON_LATIN.has(hint) ? hint : "eng";
  const langs = SCRIPTS[script];
  if (!langs) return hint || "eng";
  return langs.includes(hint) ? hint : langs[0];
}

async function renderPage(pdf, n, longSide) {
  const page = await pdf.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(4, longSide / Math.max(vp1.width, vp1.height)) });
  const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const { width, height } = canvas;
  canvas.width = canvas.height = 0;
  return { blob, width, height };
}

// A page read this badly (or with nothing found on it) keeps its own text and
// is offered to Document AI instead: wrong text is worse than none.
export const CLEAR_ENOUGH = 55;

// lang: a Tesseract code, or "auto" with hint (the book's language) to detect it.
export async function ocrPages(pdf, pageNums, { lang = "eng", hint, signal, onProgress, onPages } = {}) {
  const { createWorker } = await import("tesseract.js");
  if (!lang || lang === "auto") lang = await detectLang(pdf, pageNums, hint).catch(() => hint || "eng");
  // Latin letters and digits inside Indian-language books (numbers, English words).
  const langs = lang === "eng" ? "eng" : `${lang}+eng`;
  let done = 0;
  const worker = await createWorker(langs, 1, {
    logger: (m) => m.status === "loading language traineddata" && onProgress?.(done, pageNums.length, Math.round((m.progress || 0) * 100)),
  });
  const stop = () => worker.terminate().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  const out = {};
  try {
    for (const n of pageNums) {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      // About 300 dpi for an A4 page: what Tesseract reads best.
      const { blob, width, height } = await renderPage(pdf, n, 2480);
      const { data } = await worker.recognize(blob, {}, { blocks: true, text: false });
      out[n] = linesResult(data, width, height);
      out[n].lang = lang;
      await onPages?.({ [n]: out[n] });
      onProgress?.(++done, pageNums.length);
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
  return out;
}

export function linesResult(data, w, h) {
  const blocks = [];
  const paras = [];
  const all = (data.blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || []))).filter((x) => x.text.trim());
  const conf = all.length ? all.reduce((a, x) => a + x.confidence, 0) / all.length : 0;
  for (const block of data.blocks || []) {
    for (const p of block.paragraphs || []) {
      const lines = [];
      for (const line of p.lines || []) {
        const words = (line.words || []).filter((x) => x.text.trim() && x.confidence > 20).map((x) => ({ t: x.text, box: norm(x.bbox, w, h) }));
        if (!words.length) continue;
        const text = words.map((x) => x.t).join(" ");
        blocks.push({ tag: "line", box: norm(line.bbox, w, h), text, words });
        lines.push(text);
      }
      // Lines of a paragraph wrap: join them into one, rejoining hyphenated words.
      if (lines.length) paras.push(lines.join(" ").replace(/(\p{L})- (\p{L})/gu, "$1$2"));
    }
  }
  const text = paras.join("\n\n");
  // Too few words or too unsure: not clear enough to use (see CLEAR_ENOUGH).
  if (all.length < 3 || conf < CLEAR_ENOUGH) return { unclear: true, conf: Math.round(conf), text: "", blocks: [] };
  return { text, blocks, conf: Math.round(conf) };
}
