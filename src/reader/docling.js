// Reading scanned pages with IBM Docling's page model, Granite-Docling 258M
// (Apache-2.0), on this device through Transformers.js. It reads a page's
// layout too: headings, paragraphs, lists, tables and captions, in reading
// order. The model (about 1.3 GB) comes from Hugging Face once, then the
// browser caches it, and runs on the processor, a few minutes a page. Its
// lighter weights (8-bit, 4-bit, 16-bit) invented or repeated text in tests,
// so the full ones are used.
import { scriptOf } from "./ocr.js";
import { pageImage } from "./pageImage.js";

const MODEL = "onnx-community/granite-docling-258M-ONNX";

// Granite-Docling reads English and other Latin-script text; Chinese, Japanese
// and Arabic are early support. Other writing systems aren't read.
const SCRIPTS = new Set(["Latin", "Han", "Japanese", "Arabic"]);
export const doclingReads = (lang) => !lang || lang === "auto" || SCRIPTS.has(scriptOf(lang));
let loading = null;
async function load(onLoad) {
  if (!loading) {
    loading = (async () => {
      const tf = await import("@huggingface/transformers");
      const progress = (p) => p.status === "progress" && p.total && onLoad?.(Math.round((p.loaded / p.total) * 100));
      const processor = await tf.AutoProcessor.from_pretrained(MODEL);
      const model = await tf.AutoModelForVision2Seq.from_pretrained(MODEL, {
        device: "wasm",
        dtype: "fp32",
        progress_callback: progress,
      });
      return { tf, processor, model };
    })().catch((e) => {
      loading = null;
      throw e;
    });
  }
  return loading;
}

export class DoclingUnavailable extends Error {
  name = "DoclingUnavailable";
}

// lang: a Tesseract code, already found by ocr.js. out collects the pages read.
export async function doclingPages(pdf, pageNums, { lang, signal, onProgress, onPages, out = {} } = {}) {
  if (!doclingReads(lang)) throw new DoclingUnavailable(lang);
  let done = 0;
  onProgress?.(0, pageNums.length, 0);
  const { tf, processor, model } = await load((pct) => onProgress?.(done, pageNums.length, pct));
  const messages = [{ role: "user", content: [{ type: "image" }, { type: "text", text: "Convert this page to docling." }] }];
  const prompt = processor.apply_chat_template(messages, { add_generation_prompt: true });
  for (const n of pageNums) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const { blob } = await pageImage(pdf, n, { longSide: 1600 });
    // The model takes RGB; a canvas gives RGBA.
    const image = (await tf.RawImage.fromBlob(blob)).rgb();
    const inputs = await processor(prompt, [image], { do_image_splitting: true });
    const stop = new tf.InterruptableStoppingCriteria();
    const onAbort = () => stop.interrupt();
    signal?.addEventListener("abort", onAbort, { once: true });
    let ids;
    try {
      ids = await model.generate({ ...inputs, max_new_tokens: 4096, stopping_criteria: [stop] });
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const fresh = ids.slice(null, [inputs.input_ids.dims.at(-1), null]);
    const [tags] = processor.batch_decode(fresh, { skip_special_tokens: false });
    if (globalThis.localStorage?.getItem("readcraft.debug")) console.debug("docling", n, tags);
    out[n] = { ...fromDocTags(tags), lang, by: "docling" };
    await onPages?.({ [n]: out[n] });
    onProgress?.(++done, pageNums.length);
  }
  return out;
}

// DocTags: <kind><loc_x1><loc_y1><loc_x2><loc_y2>text</kind>, boxes on a 0-500 grid.
const SKIP = new Set(["picture", "page_header", "page_footer"]);
export function fromDocTags(tags) {
  const blocks = [];
  const paras = [];
  const re = /<([a-z_0-9]+)><loc_(\d+)><loc_(\d+)><loc_(\d+)><loc_(\d+)>([\s\S]*?)<\/\1>/g;
  for (const m of String(tags).matchAll(re)) {
    const [, kind, x1, y1, x2, y2, body] = m;
    let text = body;
    if (kind === "otsl") {
      text = body
        .split(/<nl>/)
        .map((row) => row.split(/<(?:fcel|ecel|lcel|ucel|xcel|ched|rhed|srow)>/).map((c) => c.replace(/<[^>]+>/g, "").trim()).filter(Boolean).join(" | "))
        .filter(Boolean)
        .join("\n");
    } else text = body.replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    const box = [x1 / 500, y1 / 500, x2 / 500, y2 / 500];
    blocks.push({ tag: kind, box, text });
    if (!SKIP.has(kind)) paras.push(text);
  }
  const words = paras.join(" ").split(/\s+/).filter(Boolean).length;
  // A small model can get stuck repeating itself: that isn't the page.
  const seen = {};
  for (const b of blocks) seen[b.text] = (seen[b.text] || 0) + 1;
  const looping = blocks.length >= 6 && Math.max(...Object.values(seen)) > blocks.length / 3;
  // …or counting: blocks that are only numbers.
  const numbers = blocks.filter((b) => /^[\d\s.,:-]+$/.test(b.text)).length;
  if (words < 3 || looping || (blocks.length >= 6 && numbers > blocks.length * 0.6) || !String(tags).includes("</doctag>")) return { unclear: true, conf: 0, text: "", blocks: [] };
  return { text: paras.join("\n\n"), blocks, conf: 90 };
}
