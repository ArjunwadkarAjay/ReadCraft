// Toasts, the ask/confirm dialog, the popover menu and the add-to-library dialog.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACCEPT } from "../formats/types.js";
import { getSettings, oauthConfig } from "../config.js";
import { githubToken } from "../storage/auth.js";
import { createGitHubStore } from "../storage/github.js";
import { createDriveStore } from "../storage/gdrive.js";
import { connected } from "../storage/sync.js";
import { addFromDrive, setupState } from "./connect.js";
import { t } from "../i18n/index.js";
import { formatBytes } from "../ui/dom.js";
import { app, busy, closeMenu, dismissToast, ui, useStore, useUi } from "./store.js";
import { addAndOpen, addFiles, addFromUrl, library, openSettings } from "./actions.js";
import { Btn, Icon, IconBtn } from "./ui.jsx";

const TOAST_ICON = { info: "info", success: "check", error: "alert" };
export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div id="toasts" className="toasts" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.kind}${x.leaving ? " leaving" : ""}`} role={x.kind === "error" ? "alert" : "status"} onClick={() => dismissToast(x.id)}>
          <Icon name={TOAST_ICON[x.kind] || "info"} size={18} />
          <span>{x.message}</span>
          {x.action && (
            <button type="button" className="btn sm toast-act" onClick={x.action.run}>
              {x.action.label}
            </button>
          )}
          <button type="button" className="toast-x" aria-label={t("common.close")}>
            <Icon name="x" size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

// A <dialog> that opens as a modal while `open` is true and reports closes.
export function Modal({ open, onClose, className = "modal", children, labelledBy, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    // A dialog opened inside another (GitHub sign-in over Settings or setup)
    // would otherwise close its parent too: React passes "close" up the tree.
    <dialog ref={ref} className={className} onClose={(e) => e.target === e.currentTarget && onClose?.(e)} aria-labelledby={labelledBy} {...rest}>
      {open && children}
    </dialog>
  );
}

export function AskDialog() {
  const a = useUi((s) => s.ask);
  const [value, setValue] = useState("");
  const [choice, setChoice] = useState(null);
  const [pick, setPick] = useState("");
  const input = useRef(null);
  useEffect(() => {
    if (!a) return;
    setValue(a.input ?? a.textarea ?? "");
    setChoice(a.choices ? (a.choice ?? a.choices.find((c) => !c.disabled)?.value) : null);
    setPick(a.select ? a.select.value : "");
    requestAnimationFrame(() => {
      input.current?.focus();
      if (a.input != null) input.current?.select();
    });
  }, [a]);
  const done = (ok) => {
    if (!a) return;
    ui.set({ ask: null });
    // With choices or a select the answer is { choice, select }.
    a.resolve(ok ? (a.choices || a.select ? { choice, select: pick } : a.input != null || a.textarea != null ? value.trim() : true) : null);
  };
  return (
    <Modal open={Boolean(a)} onClose={() => done(false)} className="modal sm" id="ask-dialog" labelledBy="ask-title">
      {a && (
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            done(true);
          }}
        >
          <h3 id="ask-title">{a.title}</h3>
          {a.message && <p className="field-hint pre-line">{a.message}</p>}
          {a.quote && <blockquote className="source">{a.quote}</blockquote>}
          {a.choices && (
            <div className="choice-list" role="radiogroup" id="ask-choices">
              {a.choices.map((c) => (
                <label key={c.value} className={`choice${choice === c.value ? " on" : ""}${c.disabled ? " disabled" : ""}`} data-choice={c.value}>
                  <input type="radio" name="ask-choice" value={c.value} checked={choice === c.value} disabled={c.disabled} onChange={() => setChoice(c.value)} />
                  <span>
                    <strong>
                      {c.label}
                      {c.recommended && <em className="choice-tag">{t("read.recommended")}</em>}
                    </strong>
                    {c.why && <small className="choice-why">{c.why}</small>}
                    {c.hint && <small>{c.hint}</small>}
                  </span>
                </label>
              ))}
            </div>
          )}
          {a.select && (!a.select.for || a.select.for(choice || "")) && (
            <label className="ask-select">
              <span>{a.select.label}</span>
              <select id="ask-select" value={pick} onChange={(e) => setPick(e.target.value)}>
                {a.select.options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
          {a.input != null && <input ref={input} id="ask-input" placeholder={a.placeholder} value={value} onChange={(e) => setValue(e.target.value)} aria-label={a.title} />}
          {a.textarea != null && <textarea ref={input} id="ask-text" rows={4} value={value} onChange={(e) => setValue(e.target.value)} aria-label={a.title} />}
          <footer className="row end">
            <Btn className="ghost" label={t("common.cancel")} onClick={() => done(false)} />
            <Btn type="submit" className={`primary${a.danger ? " danger" : ""}`} id="ask-ok" label={a.ok || t("common.ok")} autoFocus={a.input == null && a.textarea == null} />
          </footer>
        </form>
      )}
    </Modal>
  );
}

export function Menu() {
  const m = useUi((s) => s.menu);
  const ref = useRef(null);
  // Portal into an open modal dialog when the anchor is inside one, so the menu
  // isn't inert; React events still reach it through the portal.
  const host = m?.anchor.closest?.("dialog[open]") || document.body;
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!m) {
      if (menu.matches(":popover-open")) menu.hidePopover();
      return;
    }
    menu.style.left = "0px";
    menu.style.top = "0px";
    if (!menu.matches(":popover-open")) menu.showPopover();
    const r = m.anchor.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const left = Math.min(window.innerWidth - box.width - 8, Math.max(8, r.right - box.width));
    const top = r.bottom + box.height + 8 > window.innerHeight ? r.top - box.height - 6 : r.bottom + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(8, top)}px`;
    menu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [m]);
  // Arrow keys move between items.
  const onKeyDown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...ref.current.querySelectorAll("button:not(:disabled)")];
    const i = items.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  return createPortal(
    <div id="menu" className="menu" popover="auto" role="menu" ref={ref} onToggle={(e) => e.newState === "closed" && ui.get().menu && closeMenu()} onKeyDown={onKeyDown}>
      {m?.items.map((it, i) =>
        it.sep ? (
          <hr key={i} />
        ) : it.header ? (
          <div key={i} className="menu-header">
            {it.header}
          </div>
        ) : (
          <button
            key={`${m.id}-${i}`}
            role="menuitem"
            className={`${it.danger ? "danger" : ""} ${it.active ? "active" : ""}`}
            disabled={it.disabled}
            onClick={() => {
              closeMenu();
              it.action?.();
            }}
          >
            {it.icon && <Icon name={it.icon} size={18} />}
            <span>{it.label}</span>
            {it.hint && <small>{it.hint}</small>}
          </button>
        ),
      )}
    </div>,
    host,
  );
}

function FileList({ items }) {
  const [busyIndex, setBusyIndex] = useState(-1);
  if (!items) return null;
  return (
    <ul className="file-list">
      {items.length ? (
        items.map((it, i) => (
          <li key={it.label} style={{ "--i": i }}>
            <button
              className={busyIndex === i ? "is-loading" : ""}
              onClick={async () => {
                setBusyIndex(i);
                await busy(it.open).catch(() => {});
                setBusyIndex(-1);
              }}
            >
              <Icon name="file" size={18} />
              <span>{it.label}</span>
              <small>{it.meta || ""}</small>
              <Icon name="arrowRight" size={16} />
            </button>
          </li>
        ))
      ) : (
        <li className="field-hint">{t("add.noPdfs")}</li>
      )}
    </ul>
  );
}

const PANES = [
  ["device", "laptop", "add.device"],
  ["link", "link", "add.link"],
  ["github", "github", null, "GitHub"],
  ["drive", "cloud", null, "Drive"],
];

export function AddDialog() {
  const open = useStore((s) => s.addOpen);
  const folder = useStore((s) => s.addFolder);
  const [pane, setPane] = useState("device");
  const [loading, setLoading] = useState(false);
  const st = getSettings().storage;
  const [url, setUrl] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [drive, setDrive] = useState("");
  const driveOn = connected() && st.target === "gdrive";
  const setup = setupState();
  const quietly = async (fn) => {
    setLoading(true);
    try {
      await busy(fn);
    } catch {
    } finally {
      setLoading(false);
    }
  };
  const [ghList, setGhList] = useState(null);
  const [driveList, setDriveList] = useState(null);
  const close = () => app.set({ addOpen: false });
  const target = ["readcraft", t("lib.root.library"), ...library.pathOf(folder).map((f) => f.name)].join(" / ");
  const submit = (fn) => async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await busy(fn);
    } catch {
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={close} id="add-dialog" labelledBy="add-title">
      <header className="modal-head">
        <div>
          <h2 id="add-title">{t("add.title")}</h2>
          <p className="field-hint">
            {t("add.into")} <strong id="add-target">{target}</strong>
          </p>
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>
      <nav className="seg wide" id="add-tabs" role="tablist">
        {PANES.map(([id, ic, key, label]) => (
          <button key={id} role="tab" aria-selected={pane === id} data-pane={id} className={pane === id ? "active" : ""} onClick={() => setPane(id)}>
            <Icon name={ic} size={18} />
            <span>{key ? t(key) : label}</span>
          </button>
        ))}
      </nav>
      {pane === "device" && (
        <div className="add-pane">
          <label className={`dropzone${loading ? " is-loading" : ""}`} id="dropzone">
            <span className="dz-orb">
              <Icon name="upload" size={28} />
            </span>
            <strong className="pointer-only">{t("add.drop")}</strong>
            <span className="field-hint pointer-only">{t("add.browse")}</span>
            <strong className="touch-only">{t("add.tap")}</strong>
            <span className="field-hint touch-only">{t("add.tapHint")}</span>
            <span className="field-hint formats-hint">{t("add.formats")}</span>
            <input
              type="file"
              id="file-input"
              accept={ACCEPT}
              multiple
              hidden
              onChange={async (e) => {
                const files = [...e.target.files];
                e.target.value = "";
                setLoading(true);
                await busy(() => addFiles(files, folder)).catch(() => {});
                setLoading(false);
              }}
            />
          </label>
        </div>
      )}
      {pane === "link" && (
        <form className="add-pane" id="link-form" onSubmit={submit(() => addFromUrl(url.trim(), folder))}>
          <div className="row">
            <input className="grow" id="link-url" type="text" inputMode="url" required placeholder="https://en.wikipedia.org/wiki/…" aria-label={t("add.link")} value={url} onChange={(e) => setUrl(e.target.value)} />
            <Btn type="submit" className="primary" label={t("common.open")} loading={loading} />
          </div>
          <p className="field-hint">{t("add.linkHint")}</p>
        </form>
      )}
      {pane === "github" && (
        <div className="add-pane">
          <form
            className="row"
            id="gh-form"
            onSubmit={submit(async () => {
              // The signed-in account can also browse its private repos.
              const token = getSettings().storage.target === "github" ? await githubToken().catch(() => "") : "";
              const store = createGitHubStore({ repo: repo.trim(), branch: branch.trim() || "main", token });
              const docs = await store.listDocuments();
              setGhList(
                docs.map((d) => ({
                  label: d.path,
                  meta: formatBytes(d.size || 0),
                  open: async () => addAndOpen(await store.readFile(d.path), { title: d.path.split("/").pop(), source: { type: "github", ref: `${store.label}:${d.path}` }, id: `github-${store.label}:${d.path}`, folder }),
                })),
              );
            })}
          >
            <input className="grow" id="gh-repo" required placeholder="owner/repo" aria-label={t("store.repo")} value={repo} onChange={(e) => setRepo(e.target.value)} />
            <input className="narrow" id="gh-branch" placeholder="main" aria-label={t("store.branch")} value={branch} onChange={(e) => setBranch(e.target.value)} />
            <Btn type="submit" className="primary" label={t("add.browseBtn")} loading={loading} />
          </form>
          <p className="field-hint">{t("add.githubHint")}</p>
          <FileList items={ghList} />
        </div>
      )}
      {pane === "drive" && (
        <div className="add-pane">
          {driveOn && setup.picker ? (
            <div className="pick-drive">
              <Btn className="primary lg" id="pick-drive" icon="cloud" label={t("add.pickDrive")} loading={loading} onClick={() => quietly(() => addFromDrive(folder))} />
              <p className="field-hint">{t("add.pickDriveHint")}</p>
            </div>
          ) : !driveOn ? (
            <div className="pick-drive">
              <Btn className="primary" id="connect-drive-add" icon="cloud" label={t("add.connectDrive")} onClick={() => (close(), openSettings("storage"))} />
              <p className="field-hint">{t("add.connectDriveHint")}</p>
            </div>
          ) : null}
          <p className="or">{t("add.orLink")}</p>
          <form
            className="row"
            id="drive-form"
            onSubmit={submit(async () => {
              const link = drive.trim();
              const store = createDriveStore({ apiKey: oauthConfig().googleApiKey });
              if (/folders\//.test(link)) {
                const files = await store.listDocuments(link);
                setDriveList(
                  files.map((f) => ({
                    label: f.name,
                    meta: f.size ? formatBytes(Number(f.size)) : "",
                    open: async () => addAndOpen((await store.readFile(f.id)).bytes, { title: f.name, source: { type: "gdrive", ref: f.id }, id: `gdrive-${f.id}`, folder }),
                  })),
                );
              } else {
                const { name, bytes } = await store.readFile(link);
                await addAndOpen(bytes, { title: name, source: { type: "gdrive", ref: link }, id: `gdrive-${link}`, folder });
              }
            })}
          >
            <input className="grow" id="drive-link" required placeholder={t("add.driveLink")} aria-label={t("add.driveLink")} value={drive} onChange={(e) => setDrive(e.target.value)} />
            <Btn type="submit" className="primary" label={t("common.open")} loading={loading} />
          </form>
          <p className="field-hint">{t("add.driveHint")}</p>
          <FileList items={driveList} />
        </div>
      )}
    </Modal>
  );
}
