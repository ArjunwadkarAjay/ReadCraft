// Which language a text is in, found on this device: by its script, then by
// common words where languages share one. Null when it can't tell.
const SCRIPTS = [
  ["bn-IN", /[\u0980-\u09FF]/g], ["pa-IN", /[\u0A00-\u0A7F]/g], ["gu-IN", /[\u0A80-\u0AFF]/g], ["od-IN", /[\u0B00-\u0B7F]/g],
  ["ta-IN", /[\u0B80-\u0BFF]/g], ["te-IN", /[\u0C00-\u0C7F]/g], ["kn-IN", /[\u0C80-\u0CFF]/g], ["ml-IN", /[\u0D00-\u0D7F]/g],
  ["si-LK", /[\u0D80-\u0DFF]/g], ["th-TH", /[\u0E00-\u0E7F]/g], ["my-MM", /[\u1000-\u109F]/g], ["ko-KR", /[\uAC00-\uD7AF\u1100-\u11FF]/g],
  ["ja-JP", /[\u3040-\u30FF]/g], ["zh-CN", /[\u4E00-\u9FFF]/g], ["el-GR", /[\u0370-\u03FF]/g], ["he-IL", /[\u0590-\u05FF]/g],
  ["sat-IN", /[\u1C50-\u1C7F]/g], ["mni-IN", /[\uABC0-\uABFF]/g], ["hi-IN", /[\u0900-\u097F]/g], ["ar-SA", /[\u0600-\u06FF]/g],
  ["ru-RU", /[\u0400-\u04FF]/g], ["en-IN", /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g],
];
// Languages sharing a script: words (or letters) only one of them uses.
const WORDS = {
  "hi-IN": {
    "hi-IN": "है हैं और का की के में से को था नहीं यह पर भी एक",
    "mr-IN": "आहे आहेत आणि होते मध्ये नाही त्या ते हे ची चा च्या केले म्हणून",
    "ne-IN": "छ छन् र को मा थियो गर्न भएको हुन्छ पनि छैन यो लाई",
    "sa-IN": "अस्ति च एव इति तत् न सः भवति अपि तु यत् तस्य सर्वे",
  },
  "ar-SA": { "ar-SA": "في من على إلى أن هذا التي كان عن مع", "ur-IN": "ہے ہیں اور کے کی میں سے کو نہیں یہ", "fa-IR": "است در به از که این را با برای می" },
  "bn-IN": { "bn-IN": "এবং একটি এই করে থেকে না তার হয় ছিল", "as-IN": "আৰু এটা কৰে পৰা নাই তেওঁ হয় আছিল" },
  "ru-RU": { "ru-RU": "и в не на что он был это как", "uk-UA": "і в не на що він був це як та є" },
  "en-IN": {
    "en-IN": "the of and to in is that it was for with as",
    "fr-FR": "le la les des et est une que dans pour pas du",
    "de-DE": "der die und das ist nicht ein zu den mit von sich",
    "es-ES": "el la los de que y en es una por con las",
    "pt-BR": "o de que e do da em um para não uma os",
    "it-IT": "il di che e la per un non sono con del della",
    "nl-NL": "de het een van en is dat niet op te zijn",
    "id-ID": "yang dan di dengan untuk ini itu tidak dari pada",
    "sv-SE": "och att det som en är på för av inte",
    "pl-PL": "nie i w na się z jest to że do",
    "tr-TR": "ve bir bu da de için ile çok olarak gibi",
    "vi-VN": "và của là không một có được cho người trong",
    "ro-RO": "și de la în cu nu este un pe care",
    "cs-CZ": "a se je na v že to s ne jako",
  },
};

export function detectLanguage(text) {
  const s = String(text || "").slice(0, 6000);
  let best = null;
  let most = 7; // a few letters say nothing
  for (const [code, re] of SCRIPTS) {
    const n = (s.match(re) || []).length;
    // Japanese mixes in Chinese characters: any real amount of kana decides it.
    if (code === "ja-JP" && n > 7 && n > 0.1 * (s.match(/[\u4E00-\u9FFF]/g) || []).length) return code;
    if (n > most) (best = code), (most = n);
  }
  const sharing = WORDS[best];
  if (!sharing) return best;
  const words = s.toLowerCase().normalize("NFC").match(/[\p{L}\p{M}]+/gu) || [];
  const count = {};
  for (const w of words) count[w] = (count[w] || 0) + 1;
  const scores = Object.entries(sharing).map(([code, list]) => [code, list.split(" ").reduce((a, w) => a + (count[w] || 0), 0)]);
  scores.sort((a, b) => b[1] - a[1]);
  // No common word found: the main language of the script.
  return scores[0][1] > (scores.find(([c]) => c === best)?.[1] || 0) ? scores[0][0] : best;
}
