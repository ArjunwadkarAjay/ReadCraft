// Free fallback: the browser's own speech synthesis. Voice quality depends on the OS.
export function createBrowserProvider() {
  return {
    limits: { tts: 1000 },
    async tts({ text, lang }) {
      if (!("speechSynthesis" in window)) throw new Error("This browser has no speech synthesis");
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const voice = speechSynthesis.getVoices().find((v) => v.lang?.replace("_", "-").startsWith(lang.split("-")[0]));
      if (voice) u.voice = voice;
      // Where the voice is: from its word events, or guessed from the time for
      // voices that send none (about 14 letters a second).
      let word = 0;
      let began = 0;
      u.onstart = () => (began = Date.now());
      u.onboundary = (e) => (word = e.charIndex);
      return {
        at: () => (word ? word / text.length : began ? Math.min(0.95, ((Date.now() - began) / 1000) * (14 / text.length)) : 0),
        play: () =>
          new Promise((resolve, reject) => {
            u.onend = () => resolve();
            u.onerror = (e) => (e.error === "interrupted" || e.error === "canceled" ? resolve() : reject(new Error(e.error)));
            speechSynthesis.speak(u);
          }),
        stop: () => speechSynthesis.cancel(),
        dispose: () => {},
      };
    },
  };
}
