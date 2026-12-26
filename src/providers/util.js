export function stripThinking(text = "") {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

// Split text into chunks of at most `max` chars, preferring sentence boundaries.
export function chunkText(text, max) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean ? [clean] : [];
  const sentences = clean.match(/[^.!?।॥\n]+[.!?।॥]*\s*/g) || [clean];
  const chunks = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      chunks.push(cur.trim());
      cur = "";
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) chunks.push(s.slice(i, i + max).trim());
    } else cur += s;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

export function base64ToBlob(b64, mime) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// Pictures are kept inside the book (and synced), so store them as data URLs,
// never as blob: or expiring web links.
export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Optional hook so the UI can visualise audio (set by the app, ignored by providers).
export const playback = { onAudio: null };

// A playable clip with a uniform interface across providers.
export function clipFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  playback.onAudio?.(audio);
  return {
    blob,
    play: () =>
      new Promise((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error("Audio playback failed"));
        audio.play().catch(reject);
      }),
    stop: () => {
      audio.pause();
      audio.onended?.();
    },
    dispose: () => URL.revokeObjectURL(url),
  };
}

export function translationPrompt(text, source, target, sourceName, targetName) {
  return [
    {
      role: "system",
      content:
        "You are a professional translator. Translate the user's text faithfully and naturally. " +
        "Return only the translation, no notes, no quotes.",
    },
    { role: "user", content: `Translate from ${sourceName} (${source}) to ${targetName} (${target}):\n\n${text}` },
  ];
}
