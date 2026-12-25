// Runtime host detection. The web build runs with no host. A future desktop shell
// (e.g. Electron) exposes `window.readcraftHost` from its preload script; see
// docs/desktop.md for the contract. Nothing in the app may assume a backend server.
export const host = typeof window !== "undefined" ? window.readcraftHost ?? null : null;
export const isDesktop = Boolean(host);
export const platformName = host?.platform ?? "web"; // "web" | "win32" | "darwin" | "linux"
