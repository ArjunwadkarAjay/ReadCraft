import "../style.css";
import { createRoot } from "react-dom/client";
import { getSettings, loadSecrets, whenSecretAdded } from "../config.js";
import { isLocked } from "../storage/vault.js";
import { setLocale } from "../i18n/index.js";
import { applyTheme } from "../ui/theme.js";
import { initTooltips } from "../ui/tooltips.js";
import { handleOAuthRedirect } from "../storage/auth.js";
import { library, offerProtect, startSync } from "./actions.js";
import { LockScreen } from "./Vault.jsx";

// The app fills the screen and scrolls inside; the page behind it never should.
// Some browser features (scrolling an element into view, the keyboard opening)
// can still move it on phones, which cuts off the top bar: put it back.
addEventListener("scroll", () => (scrollX || scrollY) && scrollTo(0, 0), { passive: true });
import { App } from "./App.jsx";
import { loadJobs } from "./jobs.js";

async function boot() {
  // This window was only GitHub's sign-in popup: hand the code back and close.
  if (handleOAuthRedirect()) return;
  applyTheme(getSettings().appearance);
  initTooltips();
  await setLocale(getSettings().appearance.uiLang);
  const root = createRoot(document.getElementById("root"));
  // Protected with a passphrase: nothing is read until it's entered.
  if (isLocked()) await new Promise((done) => root.render(<LockScreen onUnlocked={done} />));
  await loadSecrets();
  document.title = "ReadCraft";
  await library.load();
  await loadJobs();
  root.render(<App />);
  startSync();
  // A key was added for the first time: offer to protect it.
  whenSecretAdded(() => setTimeout(() => offerProtect("key"), 600));
}
boot();
