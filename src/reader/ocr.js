// OCR for scanned pages. Runs in the browser with Tesseract.js (no key, no server).
// The worker is created on first use and reused for the same language.
let workerPromise = null;
let workerLang = null;

async function getWorker(lang) {
  if (!workerPromise || workerLang !== lang) {
    const previous = workerPromise;
    workerLang = lang;
    workerPromise = (async () => {
      if (previous) await previous.then((w) => w.terminate()).catch(() => {});
      const { createWorker } = await import("tesseract.js");
      return createWorker(lang);
    })();
  }
  return workerPromise;
}

// Returns the recognised text for a canvas, or "" when nothing was found.
export async function ocrCanvas(canvas, lang = "eng+hin") {
  const worker = await getWorker(lang);
  const { data } = await worker.recognize(canvas);
  return (data.text || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
