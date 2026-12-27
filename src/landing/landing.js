// Intro page: same theme, colours and icons as the app, no app code.
import "../style.css";
import "./landing.css";
import { getSettings } from "../config.js";
import { applyTheme } from "../ui/theme.js";
import { hydrateIcons, icon } from "../ui/icons.js";
import { INSTALL_CMDS } from "../installSteps.js";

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

// Download section: point out the file for this computer. (Browsers don't say
// whether a Mac is Apple silicon or Intel; new Macs are Apple silicon.)
{
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? "win" : /Macintosh/.test(ua) && navigator.maxTouchPoints < 2 ? "mac-arm" : /Ubuntu|Debian/i.test(ua) ? "deb" : /Linux/.test(ua) && !/Android/.test(ua) ? "linux" : null;
  const mine = os && document.querySelector(`.l-dl-item[data-os="${os}"]`);
  if (mine) {
    mine.classList.add("mine");
    mine.insertAdjacentHTML("beforeend", '<em class="l-dl-tag">This computer</em>');
  }
  // ...and put the first-open steps for this computer first.
  const step = os && document.querySelector(`.l-first [data-os="${os.startsWith("mac") ? "mac" : os === "win" ? "win" : "linux"}"]`);
  if (step) {
    step.classList.add("mine");
    step.parentElement.prepend(step);
  }
}

// First-time steps: the commands (shared with the app's Settings), each with a Copy button.
for (const box of document.querySelectorAll(".l-cmd[data-cmd]")) {
  const cmd = INSTALL_CMDS[box.dataset.cmd];
  const code = document.createElement("code");
  code.textContent = cmd;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "l-copy";
  const label = (done) => (btn.innerHTML = `${icon(done ? "check" : "copy", 14)}<span>${done ? "Copied" : "Copy"}</span>`);
  label(false);
  btn.addEventListener("click", () => navigator.clipboard?.writeText(cmd).then(() => (label(true), setTimeout(() => label(false), 1500))));
  box.append(code, btn);
}
