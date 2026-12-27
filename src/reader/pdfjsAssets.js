// pdf.js needs a few files of its own to show every PDF: image decoders for
// scans stored as JBIG2 or JPEG 2000 (without them those pages are blank),
// character maps for Chinese, Japanese and Korean fonts, the 14 standard
// fonts, and a colour profile. vite.config.js copies them to pdfjs/ next to
// the app's assets; this gives the options that point pdf.js at them.
const base = new URL("../pdfjs/", import.meta.url).href;

export const pdfOptions = (bytes) => ({
  data: bytes.slice(),
  wasmUrl: `${base}wasm/`,
  cMapUrl: `${base}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${base}standard_fonts/`,
  iccUrl: `${base}iccs/`,
});
