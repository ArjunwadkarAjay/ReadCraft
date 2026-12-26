import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getSettings, onSettingsChange } from "../config.js";
import { currentLocale, onLocaleChange } from "../i18n/index.js";

// config.js and i18n keep their own listener sets; adapt them for React.
const settingsListeners = new Set();
let settingsSnap = getSettings();
onSettingsChange((s) => {
  settingsSnap = s;
  settingsListeners.forEach((l) => l());
});
export const useSettings = () =>
  useSyncExternalStore((l) => (settingsListeners.add(l), () => settingsListeners.delete(l)), () => settingsSnap);

const localeListeners = new Set();
onLocaleChange(() => localeListeners.forEach((l) => l()));
export const useLocale = () =>
  useSyncExternalStore((l) => (localeListeners.add(l), () => localeListeners.delete(l)), currentLocale);

export function useMedia(query) {
  const get = useCallback(() => matchMedia(query).matches, [query]);
  return useSyncExternalStore(
    useCallback((l) => {
      const m = matchMedia(query);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    }, [query]),
    get,
  );
}

// Same query as the compact (bottom-sheet) reader in style.css.
// Phones (portrait) and portrait tablets: full-width page, tools in a bottom sheet.
export const PHONE = "(max-width: 760px) and (min-height: 501px), (max-width: 1100px) and (orientation: portrait)";
// Phones held sideways: page full width, tools slide over it from the right.
export const LANDSCAPE_PHONE = "(orientation: landscape) and (max-height: 500px)";

// Run an async handler while flagging a loading state (for buttons).
export function useBusy() {
  const [loading, setLoading] = useState(false);
  const run = useCallback(async (fn) => {
    setLoading(true);
    try {
      return await fn();
    } finally {
      setLoading(false);
    }
  }, []);
  return [loading, run];
}

export function useEvent(target, type, handler, deps = []) {
  useEffect(() => {
    const el = typeof target === "function" ? target() : target;
    if (!el) return;
    el.addEventListener(type, handler);
    return () => el.removeEventListener(type, handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
