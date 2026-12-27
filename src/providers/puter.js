// Pictures through Puter (docs.puter.com): no key. Each person signs in with
// their own Puter account, which has a free monthly allowance. The library is
// loaded only once Puter is used. Website only: its sign-in window needs a web
// address to return to, which the desktop app doesn't have.
import { blobToDataUrl } from "./util.js";

export const PUTER_IMAGE_MODELS = ["@cf/black-forest-labs/flux-1-schnell", "gpt-image-2.6-flare"];
const TOKEN = "puter.auth.token.v2"; // where the library keeps the sign-in
export const PUTER_EVENT = "readcraft:puter"; // signed in or out

export const puterSignedIn = () => {
  try {
    return Boolean(localStorage.getItem(TOKEN));
  } catch {
    return false;
  }
};
const changed = () => dispatchEvent(new Event(PUTER_EVENT));

let lib;
export function loadPuter() {
  if (lib) return lib;
  globalThis.puter_socket_enabled = false; // no live connection: only pictures are used
  globalThis.PUTER_QUIET = true;
  // The dev server defines `process` (see vite.config.js), which makes the
  // library think it runs in Node, where it doesn't keep the sign-in.
  const node = import.meta.env.DEV && globalThis.process;
  if (node) delete globalThis.process;
  lib = import("@heyputer/puter.js").then((m) => m.puter || m.default).finally(() => node && (globalThis.process = node));
  lib.catch(() => (lib = null));
  return lib;
}

// Opens Puter's sign-in window: call it from a click.
export async function puterSignIn() {
  const puter = await loadPuter();
  try {
    await puter.auth.signIn();
  } catch (e) {
    if (e?.error === "auth_window_closed") return false;
    throw new Error(e?.error === "popup_blocked" ? "Your browser blocked Puter's sign-in window. Allow pop-ups for this site and try again." : e?.msg || e?.message || "Puter sign-in didn't work. Try again.");
  }
  changed();
  return puterSignedIn();
}

export async function puterSignOut() {
  try {
    if (puterSignedIn()) await (await loadPuter()).auth.signOut();
  } catch {}
  for (const k of [TOKEN, "puter.auth.token.origin.v2"]) localStorage.removeItem(k);
  changed();
}

const signInFirst = () => Object.assign(new Error("Sign in to Puter to draw pictures for free."), { code: "signin" });

// Puter rejects with plain objects: { message, code, status } or the same under `error`.
function asError(e) {
  const d = typeof e?.error === "object" && e.error ? e.error : e || {};
  const status = d.status || e?.status;
  if (status === 401 || /^token_/.test(d.code || "")) {
    localStorage.removeItem(TOKEN);
    changed();
    return signInFirst();
  }
  // The library also shows its own box for this; the app explains it and offers other models.
  if (status === 402 || d.code === "insufficient_funds") setTimeout(() => document.querySelector("usage-limit-dialog")?.remove());
  if (status === 402 || d.code === "insufficient_funds") return Object.assign(new Error("Your free Puter allowance for this month is used up. It starts again next month."), { status: 402 });
  return Object.assign(new Error(`Puter: ${d.message || d.code || "the picture couldn't be drawn"}`), { status: status || 500 });
}

export function createPuterProvider() {
  return {
    limits: {},
    async image({ prompt, model }) {
      if (!puterSignedIn()) throw signInFirst();
      const puter = await loadPuter();
      let src;
      try {
        src = (await puter.ai.txt2img(prompt, { model: model || PUTER_IMAGE_MODELS[0] }))?.src;
      } catch (e) {
        throw asError(e);
      }
      if (!src) throw new Error("Image provider returned no image");
      if (src.startsWith("data:")) return src;
      // Hosted links expire; keep a copy when the host allows it.
      try {
        const res = await fetch(src);
        if (res.ok) return blobToDataUrl(await res.blob());
      } catch {}
      if (src.startsWith("blob:")) throw new Error("Image provider returned no image");
      return src;
    },
  };
}
