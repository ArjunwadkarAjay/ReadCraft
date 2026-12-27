// Voice input for talking to the book. Uses Sarvam speech-to-text when a key
// is set (best for Indian languages; works in every browser and the desktop
// app), else the browser's own speech recognition (Chrome, Edge, Safari).
// It stops by itself after a short pause, or when stop() is called.
import { ai } from "../providers/index.js";
import { isDesktop } from "../platform.js";

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export const voiceInputAvailable = (lang) => Boolean(ai.sttConnection(lang) || (Recognition && !isDesktop)) && Boolean(navigator.mediaDevices || Recognition);

/**
 * @param {{ lang: string, onLevel?: (0..1) => void, onInterim?: (text) => void }} opts
 * @returns {{ result: Promise<string>, stop: () => void, cancel: () => void }}
 */
export function listen({ lang, onLevel, onInterim }) {
  return ai.sttConnection(lang) ? recordAndTranscribe({ lang, onLevel }) : recognise({ lang, onInterim, onLevel });
}

function recognise({ lang, onInterim, onLevel }) {
  if (!Recognition || isDesktop) {
    const err = Promise.reject(new Error("no-voice"));
    err.catch(() => {});
    return { result: err, stop() {}, cancel() {} };
  }
  const r = new Recognition();
  if (lang) r.lang = lang; // else the browser's own language
  r.interimResults = true;
  r.continuous = false;
  let text = "";
  let cancelled = false;
  const result = new Promise((resolve, reject) => {
    r.onresult = (e) => {
      text = [...e.results].map((x) => x[0].transcript).join(" ");
      onInterim?.(text);
      onLevel?.(0.6);
    };
    r.onerror = (e) => (e.error === "no-speech" || e.error === "aborted" ? resolve("") : reject(new Error(e.error === "not-allowed" ? "mic-denied" : e.error)));
    r.onend = () => resolve(cancelled ? "" : text.trim());
  });
  r.start();
  return {
    result,
    stop: () => r.stop(),
    cancel: () => ((cancelled = true), r.abort()),
  };
}

function recordAndTranscribe({ lang, onLevel }) {
  let stopRec = () => {};
  let cancelled = false;
  const result = (async () => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      throw new Error("mic-denied");
    }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const ended = new Promise((res) => (rec.onstop = res));

    // Level meter + stop after ~1.4 s of quiet once speech has started (max 30 s).
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let spoke = false, quietSince = 0, raf = 0;
    const started = performance.now();
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += (v - 128) ** 2;
      const level = Math.min(1, Math.sqrt(sum / buf.length) / 40);
      onLevel?.(level);
      const now = performance.now();
      if (level > 0.12) (spoke = true), (quietSince = 0);
      else if (spoke && !quietSince) quietSince = now;
      if ((spoke && quietSince && now - quietSince > 1400) || now - started > 30000 || (!spoke && now - started > 8000)) return stopRec();
      raf = requestAnimationFrame(tick);
    };
    stopRec = () => {
      cancelAnimationFrame(raf);
      if (rec.state !== "inactive") rec.stop();
    };
    rec.start();
    tick();
    await ended;
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
    onLevel?.(0);
    if (cancelled || !spoke || !chunks.length) return "";
    const { text } = await ai.transcribe(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }), lang);
    return text;
  })();
  return {
    result,
    stop: () => stopRec(),
    cancel: () => ((cancelled = true), stopRec()),
  };
}
