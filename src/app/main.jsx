import "../style.css";
import { createRoot } from "react-dom/client";
import { getSettings } from "../config.js";
import { setLocale } from "../i18n/index.js";
import { applyTheme } from "../ui/theme.js";
import { initTooltips } from "../ui/tooltips.js";
import { handleOAuthRedirect } from "../storage/auth.js";
import { library, startSync } from "./actions.js";
import { App } from "./App.jsx";
import { loadJobs } from "./jobs.js";

async function boot() {
  // This window was only GitHub's sign-in popup: hand the code back and close.
  if (handleOAuthRedirect()) return;
  applyTheme(getSettings().appearance);
  initTooltips();
  await setLocale(getSettings().appearance.uiLang);
  await library.load();
  await loadJobs();
  createRoot(document.getElementById("root")).render(<App />);
  startSync();
}
boot();
