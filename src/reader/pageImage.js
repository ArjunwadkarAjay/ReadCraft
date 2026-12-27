// A PDF page drawn as a picture, for whatever reads it (OCR, Document AI, a
// model that sees). longSide: pixels of the longer side.
export async function pageImage(pdf, n, { longSide, maxScale = 4, type = "image/png", quality } = {}) {
  const page = await pdf.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(maxScale, longSide / Math.max(vp1.width, vp1.height)) });
  const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await canvas.convertToBlob({ type, quality });
  const { width, height } = canvas;
  canvas.width = canvas.height = 0;
  return { blob, width, height };
}
