import "../style.css";
import { createRoot } from "react-dom/client";
import { getSettings } from "../config.js";
import { setLocale } from "../i18n/index.js";
import { applyTheme } from "../ui/theme.js";
import { initTooltips } from "../ui/tooltips.js";
import { library } from "./actions.js";
import { App } from "./App.jsx";

async function boot() {
  applyTheme(getSettings().appearance);
  initTooltips();
  await setLocale(getSettings().appearance.uiLang);
  await library.load();
  createRoot(document.getElementById("root")).render(<App />);
}
boot();
