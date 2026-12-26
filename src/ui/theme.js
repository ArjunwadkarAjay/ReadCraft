// Theme engine: light/dark/system mode, a primary+secondary colour pair, and corner style.
export const PALETTES = {
  // Default: deep teal into violet, like ink turning to light.
  enchanted: ["#0e7f76", "#7c3aed"],
  iris: ["#6d5efc", "#c026d3"],
  ocean: ["#0284c7", "#6366f1"],
  forest: ["#059669", "#0ea5e9"],
  saffron: ["#ea580c", "#16a34a"],
  sunset: ["#f43f5e", "#f59e0b"],
  graphite: ["#334155", "#0ea5e9"],
};

export const CORNERS = {
  sharp: { xs: 0, s: 0, m: 0, l: 0, btn: 0 },
  soft: { xs: 3, s: 5, m: 8, l: 12, btn: 6 },
  rounded: { xs: 6, s: 10, m: 14, l: 22, btn: 12 },
  pill: { xs: 8, s: 14, m: 20, l: 28, btn: 999 },
};

const media = window.matchMedia("(prefers-color-scheme: dark)");
let current = null;

function inkFor(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.45 ? "#0b0c10" : "#ffffff";
}

export function resolvedMode(a = current) {
  return a?.mode === "system" || !a?.mode ? (media.matches ? "dark" : "light") : a.mode;
}

export function applyTheme(a) {
  current = a;
  const root = document.documentElement;
  const [p, s] = a.palette === "custom" ? [a.primary, a.secondary] : PALETTES[a.palette] || PALETTES.enchanted;
  const c = CORNERS[a.corners] || CORNERS.rounded;
  root.dataset.mode = resolvedMode(a);
  root.dataset.corners = a.corners;
  root.style.setProperty("--accent", p);
  root.style.setProperty("--accent-2", s);
  root.style.setProperty("--accent-ink", inkFor(p));
  for (const [k, v] of Object.entries(c)) root.style.setProperty(`--r-${k}`, `${v}px`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", p);
}

media.addEventListener("change", () => current?.mode === "system" && applyTheme(current));
