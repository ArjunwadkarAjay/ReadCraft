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
      return {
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
