// When an AI action fails in a way another model could fix, ask for one instead
// of only showing the error (ModelDialog.jsx), then do the action again.
import { app } from "./store.js";

// Errors a different model (or provider) can get past: refused or unknown model,
// no credits, busy, too long, a reply that can't be used, a feature with no provider.
// Not: no network, a refused key, a page without text, or something stopped by hand.
export function modelCanFix(e) {
  if (!e || e.name === "AbortError") return false;
  const status = e.status || e.statusCode;
  if (status) return status !== 401;
  if (e.code === "bad-reply" || e.code === "signin" || e.name === "SyntaxError") return true;
  return /valid JSON|returned no image|No provider is set|no longer exists|can't do|can’t do|voice supports/i.test(e.message || "");
}

export const pickModel = (capability, { error = "", retry } = {}) => app.set({ pickModel: { capability, error, retry } });

// Call from a catch: opens the dialog when a model could fix it. Returns the
// parts an error message on screen needs to offer the same later.
export function offerModel(capability, e, retry) {
  if (!modelCanFix(e)) return {};
  pickModel(capability, { error: e.message, retry });
  return { fix: { capability, retry } };
}
