// PaddleOCR's models: PaddlePaddle's own ONNX files on Hugging Face, each
// pinned to one revision. `bytes` is the size of the download.
export const PADDLE_DETECT = { name: "PP-OCRv6_small_det", rev: "28fe5895c24fd108c19eb3e8479f4ab385fbfc62", bytes: 9880512 };

// One reading model per writing system, and the Tesseract codes of the
// languages it reads (ocr.js keeps the list of languages under those codes).
export const PADDLE_MODELS = {
  // PP-OCRv6: English and other Latin-script languages, Chinese and Japanese.
  main: {
    name: "PP-OCRv6_small_rec",
    rev: "b8f84f0b80c529de40b4fbb3544b84fa7233a513",
    bytes: 21159378,
    langs: "eng afr aze bos cat ces cym dan deu est eus fra gle glg hrv hun ind isl ita kmr lat lav lit ltz mlt mri msa nld nor oci pol por que ron slk slv spa sqi srp_latn swa swe fil fin tur uzb vie chi_sim chi_tra jpn",
  },
  devanagari: { name: "devanagari_PP-OCRv5_mobile_rec", rev: "251aec19e36739540d35e2cc943f6aa7503b98e5", bytes: 7912311, langs: "hin mar nep san" },
  tamil: { name: "ta_PP-OCRv5_mobile_rec", rev: "0db89798af0d5218fad9ea7ace0557526e9077f1", bytes: 7885691, langs: "tam" },
  telugu: { name: "te_PP-OCRv5_mobile_rec", rev: "f1197c83430241c58c64b0952b3a80366d04eeba", bytes: 7898759, langs: "tel" },
  arabic: { name: "arabic_PP-OCRv5_mobile_rec", rev: "14aaedcd75825982689ecf5cd64ab33ee083215a", bytes: 7998947, langs: "ara fas urd uig pus snd", rtl: true },
  korean: { name: "korean_PP-OCRv5_mobile_rec", rev: "5c6f574b8e2230adf4287b33e736d71b9fabd28e", bytes: 13418787, langs: "kor" },
  cyrillic: { name: "cyrillic_PP-OCRv5_mobile_rec", rev: "2cef88145434beb8afa9dd82d77d799eb1ad7b29", bytes: 8048799, langs: "rus bel ukr bul srp mkd kaz kir mon tgk tat" },
  greek: { name: "el_PP-OCRv5_mobile_rec", rev: "8152b89d2ee0e1d4c92decab75fe75e5e3d836b6", bytes: 7808735, langs: "ell" },
  thai: { name: "th_PP-OCRv5_mobile_rec", rev: "1d4adbbafb1034a2fd6618498575b81ea7b69f69", bytes: 7891015, langs: "tha" },
};

// The model for a language, or null: PaddleOCR has none for it (Kannada,
// Malayalam, Bengali, Gujarati, Punjabi, Odia, Hebrew, ...).
export const paddleModelFor = (lang) => Object.keys(PADDLE_MODELS).find((k) => PADDLE_MODELS[k].langs.split(" ").includes(lang)) || null;
