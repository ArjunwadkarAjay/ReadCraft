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

// App language code → Tesseract language.
export const OCR_LANGS = [
  ["hin", "हिन्दी · Hindi", ["hi"]],
  ["mar", "मराठी · Marathi", ["mr"]],
  ["san", "संस्कृतम् · Sanskrit", ["sa"]],
  ["nep", "नेपाली · Nepali", ["ne"]],
  ["ben", "বাংলা · Bengali", ["bn"]],
  ["asm", "অসমীয়া · Assamese", ["as"]],
  ["guj", "ગુજરાતી · Gujarati", ["gu"]],
  ["pan", "ਪੰਜਾਬੀ · Punjabi", ["pa"]],
  ["ori", "ଓଡ଼ିଆ · Odia", ["od", "or"]],
  ["tam", "தமிழ் · Tamil", ["ta"]],
  ["tel", "తెలుగు · Telugu", ["te"]],
  ["kan", "ಕನ್ನಡ · Kannada", ["kn"]],
  ["mal", "മലയാളം · Malayalam", ["ml"]],
  ["urd", "اردو · Urdu", ["ur"]],
  ["sin", "සිංහල · Sinhala", ["si"]],
  ["eng", "English", ["en"]],
  ["fra", "Français", ["fr"]],
  ["deu", "Deutsch", ["de"]],
  ["spa", "Español", ["es"]],
  ["por", "Português", ["pt"]],
  ["ita", "Italiano", ["it"]],
  ["rus", "Русский", ["ru"]],
  ["ara", "العربية · Arabic", ["ar"]],
  ["fas", "فارسی · Persian", ["fa"]],
  ["chi_sim", "简体中文", ["zh"]],
  ["jpn", "日本語", ["ja"]],
  ["kor", "한국어", ["ko"]],
  ["tha", "ไทย", ["th"]],
  ["vie", "Tiếng Việt", ["vi"]],
];
export const ocrLangFor = (code) => OCR_LANGS.find(([, , c]) => c.includes(String(code || "").split("-")[0]))?.[0] || null;

const norm = (b, w, h) => [b.x0 / w, b.y0 / h, b.x1 / w, b.y1 / h];

// Read pages (1-based) of an open pdf.js document. onProgress(done, total, note)
// reports pages, and the download while the model loads; onPages({ n: result })
// gets each page as it's read.
export async function ocrPages(pdf, pageNums, { lang = "eng", signal, onProgress, onPages } = {}) {
  const { createWorker } = await import("tesseract.js");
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
      const page = await pdf.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      // About 300 dpi for an A4 page: what Tesseract reads best.
      const viewport = page.getViewport({ scale: Math.min(4, 2480 / Math.max(vp1.width, vp1.height)) });
      const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      const image = await canvas.convertToBlob({ type: "image/png" });
      const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
      out[n] = linesResult(data, canvas.width, canvas.height);
      canvas.width = canvas.height = 0;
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
  return { text: paras.join("\n\n"), blocks };
}
