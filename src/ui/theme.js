// Theme: light, dark, or follow the system. One neutral look, no colour themes.
const media = window.matchMedia("(prefers-color-scheme: dark)");
let current = null;

export function resolvedMode(a = current) {
  return a?.mode === "system" || !a?.mode ? (media.matches ? "dark" : "light") : a.mode;
}

export function applyTheme(a) {
  current = a;
  const mode = resolvedMode(a);
  document.documentElement.dataset.mode = mode;
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute("content", mode === "dark" ? "#0a0a0a" : "#ffffff");
}

media.addEventListener("change", () => current?.mode === "system" && applyTheme(current));
