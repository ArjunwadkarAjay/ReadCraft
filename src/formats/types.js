// The book formats ReadCraft opens, by extension and MIME type. No parsing here,
// so storage code can use it without loading the converters.
export const FORMATS = {
  pdf: { label: "PDF", ext: ["pdf"], mime: "application/pdf" },
  epub: { label: "EPUB", ext: ["epub"], mime: "application/epub+zip" },
  mobi: { label: "Kindle (MOBI/AZW3)", ext: ["mobi", "azw3", "azw", "prc"], mime: "application/x-mobipocket-ebook" },
  docx: { label: "Word", ext: ["docx"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  fb2: { label: "FictionBook", ext: ["fb2"], mime: "application/x-fictionbook+xml" },
  html: { label: "HTML", ext: ["html", "htm", "xhtml"], mime: "text/html" },
  md: { label: "Markdown", ext: ["md", "markdown"], mime: "text/markdown" },
  txt: { label: "Text", ext: ["txt"], mime: "text/plain" },
  cbz: { label: "Comic (CBZ)", ext: ["cbz"], mime: "application/vnd.comicbook+zip" },
};
export const EXT_TO_FORMAT = Object.fromEntries(Object.entries(FORMATS).flatMap(([f, d]) => d.ext.map((e) => [e, f])));
export const BOOK_EXTS = Object.keys(EXT_TO_FORMAT);
export const BOOK_RE = new RegExp(`\\.(${BOOK_EXTS.join("|")})$`, "i");
export const ACCEPT = [...BOOK_EXTS.map((e) => `.${e}`), ...new Set(Object.values(FORMATS).map((f) => f.mime))].join(",");
export const isBookFile = (name, type = "") => BOOK_RE.test(name) || Object.values(FORMATS).some((f) => f.mime === type);
export const extOf = (format) => FORMATS[format]?.ext[0] || "pdf";
export const mimeOf = (format) => FORMATS[format]?.mime || "application/octet-stream";
// A title without its file extension, for showing.
export const bookName = (title = "") => title.replace(BOOK_RE, "");

// For pickers that filter by MIME type (Google Drive). Drive often labels
// e-books as octet-stream, so that is included; names are checked after.
export const BOOK_MIMES = [...new Set(Object.values(FORMATS).map((f) => f.mime)), "application/x-mobi8-ebook", "application/vnd.amazon.ebook", "text/x-markdown", "application/octet-stream"].join(",");
