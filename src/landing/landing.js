// Intro page: same theme, colours and icons as the app, no app code.
import "../style.css";
import "./landing.css";
import { getSettings } from "../config.js";
import { applyTheme } from "../ui/theme.js";
import { hydrateIcons } from "../ui/icons.js";

hydrateIcons();
applyTheme(getSettings().appearance);

// Fade sections in as they scroll into view.
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
  { threshold: 0.15 },
);
document.querySelectorAll(".l-section, .l-final").forEach((s) => io.observe(s));

// "Open the app" links open the app in its own tab (target="readcraft-app"),
// so clicking again switches to that tab instead of opening another.
