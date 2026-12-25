// Promise-based dialogs and a popover menu (replace window.prompt/confirm).
import { t } from "../i18n/index.js";
import { $, esc } from "./dom.js";
import { icon } from "./icons.js";

export function ask({ title, message = "", quote = "", input = null, textarea = null, ok = t("common.ok"), danger = false }) {
  const dlg = $("#ask-dialog");
  $("#ask-title", dlg).textContent = title;
  $("#ask-msg", dlg).textContent = message;
  $("#ask-msg", dlg).hidden = !message;
  $("#ask-quote", dlg).textContent = quote;
  $("#ask-quote", dlg).hidden = !quote;
  const inp = $("#ask-input", dlg);
  const ta = $("#ask-text", dlg);
  inp.hidden = input === null;
  ta.hidden = textarea === null;
  inp.value = input ?? "";
  ta.value = textarea ?? "";
  const okBtn = $("#ask-ok", dlg);
  okBtn.textContent = ok;
  okBtn.classList.toggle("danger", danger);
  dlg.returnValue = "";
  dlg.showModal();
  (input !== null ? inp : textarea !== null ? ta : okBtn).focus();
  if (input !== null) inp.select();
  return new Promise((resolve) => {
    dlg.addEventListener(
      "close",
      () => {
        if (dlg.returnValue !== "ok") return resolve(null);
        resolve(input !== null ? inp.value.trim() : textarea !== null ? ta.value.trim() : true);
      },
      { once: true },
    );
  });
}
export const confirmAsk = (opts) => ask(opts).then(Boolean);

// items: [{ icon, label, action, danger, disabled } | { sep: true } | { header: "…" }]
export function openMenu(anchor, items) {
  const menu = $("#menu");
  if (menu.matches(":popover-open")) menu.hidePopover();
  menu.innerHTML = items
    .map((it, i) =>
      it.sep
        ? `<hr />`
        : it.header
          ? `<div class="menu-header">${esc(it.header)}</div>`
          : `<button role="menuitem" data-i="${i}" class="${it.danger ? "danger" : ""} ${it.active ? "active" : ""}" ${it.disabled ? "disabled" : ""}>${it.icon ? icon(it.icon, 18) : ""}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}</button>`,
    )
    .join("");
  menu.querySelectorAll("button[data-i]").forEach((b) =>
    b.addEventListener("click", () => {
      menu.hidePopover();
      items[b.dataset.i].action?.();
    }),
  );
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.showPopover();
  const r = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const left = Math.min(window.innerWidth - m.width - 8, Math.max(8, r.right - m.width));
  const top = r.bottom + m.height + 8 > window.innerHeight ? r.top - m.height - 6 : r.bottom + 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}
