import { useEffect, useLayoutEffect, useRef } from "react";
import { IndexingBar } from "./Search.jsx";
import { applyTheme } from "../ui/theme.js";
import { isDesktop } from "../platform.js";
import { storageKind } from "../storage/local.js";
import { t } from "../i18n/index.js";
import { app, useStore } from "./store.js";
import { useLocale, useSettings } from "./hooks.js";
import { connectAi, addFiles, goHome, openAdd, openSettings, showView, toggleTheme } from "./actions.js";
import { LibraryView } from "./Library.jsx";
import { ReaderView } from "./Reader.jsx";
import { AddDialog, AskDialog, Menu, Toasts } from "./Overlays.jsx";
import { Settings } from "./Settings.jsx";
import { syncLine, useSync } from "./Connect.jsx";
import { AgentTools } from "./AgentTools.jsx";
import { Onboarding } from "./Onboarding.jsx";
import { TalkDialog } from "./Talk.jsx";
import { JobsButton, JobsDialog } from "./Jobs.jsx";
import { BookDataDialog } from "./BookData.jsx";
import { VaultDialog } from "./Vault.jsx";
import { ConnectAiDialog } from "./ConnectAi.jsx";
import { PaletteDialog, SearchButton, useSearchKeys } from "./Palette.jsx";
import { ModelDialog } from "./ModelDialog.jsx";
import { isReady } from "../providers/index.js";
import { Icon, IconBtn } from "./ui.jsx";

function ViewSwitch() {
  const view = useStore((s) => s.view);
  const book = useStore((s) => s.book);
  const nav = useRef(null);
  const glider = useRef(null);
  const locale = useLocale();
  useLayoutEffect(() => {
    const place = () => {
      const active = nav.current.querySelector("button.active");
      if (!active) return;
      glider.current.style.width = `${active.offsetWidth}px`;
      glider.current.style.transform = `translateX(${active.offsetLeft - 4}px)`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [view, book, locale]);
  return (
    <nav className="viewswitch" role="tablist" ref={nav}>
      <span className="viewswitch-glider" aria-hidden="true" ref={glider} />
      <button role="tab" aria-selected={view === "library"} data-view="library" className={view === "library" ? "active" : ""} onClick={() => showView("library")}>
        <Icon name="library" size={18} />
        <span>{t("nav.library")}</span>
      </button>
      <button role="tab" aria-selected={view === "reader"} data-view="reader" className={view === "reader" ? "active" : ""} disabled={!book} onClick={() => showView("reader")}>
        <Icon name="book" size={18} />
        <span id="nav-book">{book ? book.title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "") : t("nav.reader")}</span>
      </button>
    </nav>
  );
}

function StoragePill() {
  useSettings();
  const sync = useSync();
  const on = sync.target !== "local";
  const where = sync.target === "gdrive" ? "Drive" : sync.target === "github" ? "GitHub" : isDesktop ? t("store.pillDevice") : t("store.pillLocal");
  const tip = on ? syncLine(sync) : t(storageKind === "indexeddb" ? "store.pillLocalTip" : "store.pillDeviceTip");
  const state = on ? { syncing: "busy", signin: "warn", error: "err", offline: "warn" }[sync.status] || (sync.pending ? "busy" : "ok") : "";
  return (
    <button className={`storage-pill${on ? " synced" : ""}${state ? ` ${state}` : ""}`} id="storage-pill" data-tip={tip} data-tip-pos="bottom" data-tip-align="end" aria-label={`${where}. ${tip}`} onClick={() => openSettings("storage")}>
      <span className="dot" />
      <span id="storage-label">{where}</span>
    </button>
  );
}

// Until an AI provider can run, a button that opens "Connect AI".
function AiPill() {
  useSettings();
  if (isReady("chat")) return null;
  return (
    <button type="button" className="storage-pill ai-pill" id="ai-pill" data-tip={t("cai.pillTip")} data-tip-pos="bottom" data-tip-align="end" aria-label={t("cai.pillTip")} onClick={connectAi}>
      <Icon name="sparkles" size={14} />
      <span>{t("cai.pill")}</span>
    </button>
  );
}

// Drop PDFs anywhere in the window.
function useFileDrop() {
  useEffect(() => {
    let depth = 0;
    const has = (e) => e.dataTransfer?.types.includes("Files");
    const enter = (e) => has(e) && (depth++, document.body.classList.add("file-drag"));
    const leave = () => --depth <= 0 && ((depth = 0), document.body.classList.remove("file-drag"));
    const over = (e) => has(e) && e.preventDefault();
    const drop = (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      depth = 0;
      document.body.classList.remove("file-drag");
      const s = app.get();
      addFiles(e.dataTransfer.files, s.view === "library" ? s.libFolder : "library").catch(() => {});
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
}

export function App() {
  const settings = useSettings();
  const view = useStore((s) => s.view);
  const page = useStore((s) => s.page);
  const numPages = useStore((s) => s.numPages);
  useLocale(); // re-render everything when the interface language changes
  useFileDrop();
  useSearchKeys();
  useEffect(() => {
    applyTheme(settings.appearance);
  }, [settings.appearance]);
  useEffect(() => {
    document.body.classList.add("ready");
  }, []);

  return (
    <>
      <div className="app">
        <header className="topbar">
          <a className="brand" href="./" data-tip={t("tip.home")} data-tip-pos="bottom" aria-label={t("tip.home")} onClick={(e) => (e.preventDefault(), goHome())}>
            <span className="logo">
              <Icon name="logo" size={20} />
            </span>
            <span className="brand-name">ReadCraft</span>
          </a>
          <ViewSwitch />
          <span className="spacer" />
          <SearchButton />
          <AiPill />
          <StoragePill />
          <JobsButton />
          <IconBtn id="btn-add" icon="upload" tip={t("tip.add")} tipPos="bottom" onClick={() => openAdd(view === "library" ? app.get().libFolder : "library")} />
          <button type="button" className="icon-btn" id="btn-theme" data-tip={t("tip.theme")} data-tip-pos="bottom" aria-label={t("tip.theme")} onClick={toggleTheme}>
            <span className="theme-icon">
              <Icon name="sun" className="sun" />
              <Icon name="moon" className="moon" />
            </span>
          </button>
          <IconBtn id="btn-settings" icon="settings" tip={t("tip.settings")} tipPos="bottom" tipAlign="end" onClick={() => openSettings()} />
        </header>
        <div className="progress" aria-hidden="true">
          <span id="read-progress" style={{ width: `${numPages ? (page / numPages) * 100 : 0}%` }} />
        </div>
        <main className="views">
          <LibraryView hidden={view !== "library"} />
          <ReaderView hidden={view !== "reader"} />
        </main>
      </div>
      <AddDialog />
      <Settings />
      <Onboarding />
      <TalkDialog />
      <JobsDialog />
      <BookDataDialog />
      <VaultDialog />
      <ConnectAiDialog />
      <ModelDialog />
      <PaletteDialog />
      <IndexingBar />
      <AskDialog />
      <Menu />
      <Toasts />
      <div id="drop-overlay" className="drop-overlay">
        <div>
          <span className="dz-orb">
            <Icon name="upload" size={34} />
          </span>
          <p>{t("add.drop")}</p>
        </div>
      </div>
      <AgentTools />
    </>
  );
}
