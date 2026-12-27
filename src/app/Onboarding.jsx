// First-run setup: language, an AI provider and where the library is kept.
// Every step can be skipped; it all stays changeable in Settings, and the flow
// can be run again from Settings → About.
import { useEffect, useState } from "react";
import { getSettings, saveSettings } from "../config.js";
import { t } from "../i18n/index.js";
import { isDesktop } from "../platform.js";
import * as C from "./connect.js";
import { GitHubDialog } from "./Connect.jsx";
import { useBusy, useSettings } from "./hooks.js";
import { Modal } from "./Overlays.jsx";
import { app, busy, useStore } from "./store.js";
import { openAdd } from "./actions.js";
import { Btn, Field, Icon } from "./ui.jsx";
import { ProtectForm } from "./Vault.jsx";
import { PuterSignIn } from "./Puter.jsx";
import { PUTER_IMAGE_MODELS } from "../providers/puter.js";
import { LanguagePicker } from "./LanguagePicker.jsx";
import { isProtected } from "../storage/vault.js";

const STEPS = ["welcome", "ai", "storage", "protect", "done"];

const AI = {
  sarvam: { type: "sarvam", keyUrl: "https://dashboard.sarvam.ai/", keyHost: "dashboard.sarvam.ai" },
  openai: { type: "openai-compatible", keyUrl: "https://openrouter.ai/keys", keyHost: "openrouter.ai/keys" },
};

function update(fn) {
  const n = structuredClone(getSettings());
  fn(n);
  saveSettings(n);
}

// The connection of a type, created if the user removed it.
function conn(n, type, extra = {}) {
  let c = n.connections.find((x) => x.type === type);
  if (!c) {
    c = { id: crypto.randomUUID().slice(0, 8), type, name: type, apiKey: "", baseUrl: "", ...extra };
    n.connections.push(c);
  }
  return c;
}

export const needsOnboarding = (s) => !s.onboarded;
export const openOnboarding = () => app.set({ onboarding: true });

function Choice({ on, icon, title, sub, badge, onPick, children, id }) {
  return (
    <div className={`ob-choice${on ? " on" : ""}`} id={id}>
      <button type="button" className="ob-choice-head" aria-pressed={on} onClick={onPick}>
        <span className="ob-icon">
          <Icon name={icon} size={20} />
        </span>
        <span className="ob-text">
          <strong>
            {title}
            {badge && <em className="ob-badge">{badge}</em>}
          </strong>
          <small>{sub}</small>
        </span>
        <span className="ob-radio" aria-hidden="true" />
      </button>
      {on && children && <div className="ob-choice-body">{children}</div>}
    </div>
  );
}

function KeyField({ value, onChange, label, keyUrl, keyHost }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label}>
      <span className="ob-key">
        <input type={show ? "text" : "password"} value={value} autoComplete="off" spellCheck={false} placeholder={t("ob.ai.keyPlaceholder")} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn ghost sm" onClick={() => setShow(!show)}>
          {t(show ? "ob.hide" : "ob.show")}
        </button>
      </span>
      <small className="field-hint">
        {t("ob.ai.getKey")}{" "}
        <a href={keyUrl} target="_blank" rel="noopener">
          {keyHost}
        </a>
      </small>
    </Field>
  );
}

function Welcome() {
  return (
    <div className="ob-pane">
      <span className="ob-hero">
        <Icon name="logo" size={34} />
      </span>
      <h2 id="ob-title">{t("ob.welcome.title")}</h2>
      <p className="ob-lead">{t("ob.welcome.lead")}</p>
      <ul className="ob-points">
        <li><Icon name="sparkles" size={16} /> {t("ob.welcome.p1")}</li>
        <li><Icon name="languages" size={16} /> {t("ob.welcome.p2")}</li>
        <li><Icon name="headphones" size={16} /> {t("ob.welcome.p3")}</li>
      </ul>
      <div className="ob-lang">
        <span className="field-label">{t("ob.welcome.lang")}</span>
        <LanguagePicker id="ob-lang" />
      </div>
    </div>
  );
}

export function AiStep({ connect = false }) {
  const s = useSettings();
  const route = s.routing.chat.connection;
  const current = s.connections.find((c) => c.id === route);
  const [pick, setPick] = useState(route === null && !connect ? "later" : current?.type === "openai-compatible" ? "openai" : "sarvam");
  const sarvam = s.connections.find((c) => c.type === "sarvam");
  const openai = s.connections.find((c) => c.type === "openai-compatible");
  const hf = s.connections.find((c) => c.type === "huggingface");

  const choose = (p) => {
    setPick(p);
    update((n) => {
      if (p === "sarvam") {
        const c = conn(n, "sarvam", { name: "Sarvam AI" });
        n.routing.chat.connection = n.routing.translate.connection = n.routing.tts.connection = c.id;
        n.routing.chat.model = "sarvam-105b";
        n.routing.translate.model = "sarvam-translate:v1";
        n.routing.tts.model = "bulbul:v3";
      } else if (p === "openai") {
        const c = conn(n, "openai-compatible", { name: "OpenAI-compatible", baseUrl: "https://openrouter.ai/api/v1" });
        n.routing.chat.connection = n.routing.translate.connection = c.id;
        n.routing.chat.model = n.fallbackChatModel || "openai/gpt-4o-mini";
        n.routing.translate.model = "";
        // OpenRouter has no voices: read aloud with the browser's voice.
        n.routing.tts.connection = conn(n, "browser", { name: "Browser voice" }).id;
      }
    });
  };
  const setKey = (type, apiKey) =>
    update((n) => {
      conn(n, type).apiKey = apiKey.trim();
    });
  const setBase = (baseUrl) => update((n) => (conn(n, "openai-compatible").baseUrl = baseUrl.trim()));
  const pictures = Boolean(s.routing.image.connection);
  // In the Connect AI dialog nothing is chosen yet: start on Sarvam.
  useEffect(() => {
    if (connect && !current) choose("sarvam");
  }, []);

  return (
    <div className="ob-pane">
      {!connect && <h2 id="ob-title">{t("ob.ai.title")}</h2>}
      {!connect && <p className="ob-lead">{t("ob.ai.lead")}</p>}
      <div className="ob-choices">
        <Choice id="ob-ai-sarvam" on={pick === "sarvam"} icon="sparkles" title="Sarvam AI" badge={t("ob.recommended")} sub={t("ob.ai.sarvam")} onPick={() => choose("sarvam")}>
          <KeyField label={t("ob.ai.sarvamKey")} value={sarvam?.apiKey || ""} onChange={(v) => setKey("sarvam", v)} {...AI.sarvam} />
        </Choice>
        <Choice id="ob-ai-openai" on={pick === "openai"} icon="link" title={t("ob.ai.openaiTitle")} sub={t("ob.ai.openai")} onPick={() => choose("openai")}>
          <KeyField label={t("prov.key")} value={openai?.apiKey || ""} onChange={(v) => setKey("openai-compatible", v)} {...AI.openai} />
          <Field label={t("prov.baseUrl")} hint={t("ob.ai.baseHint")}>
            <input defaultValue={openai?.baseUrl || "https://openrouter.ai/api/v1"} spellCheck={false} onBlur={(e) => setBase(e.target.value)} />
          </Field>
        </Choice>
        {!connect && <Choice id="ob-ai-later" on={pick === "later"} icon="clock" title={t("ob.later")} sub={t("ob.ai.later")} onPick={() => setPick("later")} />}
      </div>
      {pick !== "later" && !connect && (
        <details className="ob-extra" open={pictures}>
          <summary>
            <Icon name="image" size={16} /> {t("ob.ai.pictures")}
          </summary>
          <p className="field-hint">{t("ob.ai.picturesHint")}</p>
          {!isDesktop && (
            <PuterSignIn
              onDone={() =>
                update((n) => {
                  n.routing.image = { ...n.routing.image, connection: conn(n, "puter", { name: "Puter" }).id, model: PUTER_IMAGE_MODELS[0] };
                })
              }
            />
          )}
          <KeyField
            label={t("ob.ai.hfKey")}
            value={hf?.apiKey || ""}
            keyUrl="https://huggingface.co/settings/tokens"
            keyHost="huggingface.co/settings/tokens"
            onChange={(v) =>
              update((n) => {
                const c = conn(n, "huggingface", { name: "Hugging Face", baseUrl: "https://router.huggingface.co/hf-inference/models" });
                c.apiKey = v.trim();
                if (c.apiKey) n.routing.image = { ...n.routing.image, connection: c.id, model: "" };
                else if (n.routing.image.connection === c.id) n.routing.image.connection = null;
              })
            }
          />
        </details>
      )}
    </div>
  );
}

function StorageStep() {
  const s = useSettings();
  const connected = C.connected() ? s.storage.target : "local";
  const [pick, setPick] = useState(connected);
  const [gh, setGh] = useState(false);
  const [loading, run] = useBusy();
  const setup = C.setupState();
  const g = s.storage.gdrive;
  const r = s.storage.github;
  const done = (where) => connected === where && (
    <p className="ob-ok">
      <Icon name="check" size={16} /> {where === "gdrive" ? t("ob.store.driveOk", { where: `${g.parentName || "My Drive"} › ${g.rootName}` }) : t("ob.store.ghOk", { where: `${r.repo} · ${r.folder}/` })}
    </p>
  );
  return (
    <div className="ob-pane">
      <h2 id="ob-title">{t("ob.store.title")}</h2>
      <p className="ob-lead">{t("ob.store.lead")}</p>
      <div className="ob-choices">
        <Choice id="ob-store-local" on={pick === "local"} icon={isDesktop ? "laptop" : "database"} title={t(isDesktop ? "ob.store.computer" : "ob.store.device")} sub={t("ob.store.deviceSub")} onPick={() => setPick("local")} />
        <Choice id="ob-store-gdrive" on={pick === "gdrive"} icon="cloud" title="Google Drive" sub={t("conn.drive.sub")} onPick={() => setPick("gdrive")}>
          {done("gdrive") || (
            <>
              <p className="field-hint">{t("conn.drive.p2")}</p>
              <div className="row wrap">
                <Btn className="primary" id="ob-connect-gdrive" icon="cloud" iconSize={16} label={t("conn.drive.signin")} disabled={!setup.google} loading={loading} onClick={() => run(() => busy(C.connectDrive)).catch(() => {})} />
                {!setup.google && <small className="field-hint">{t("conn.notSetUp")}</small>}
              </div>
            </>
          )}
        </Choice>
        <Choice id="ob-store-github" on={pick === "github"} icon="github" title="GitHub" sub={t("conn.github.sub")} onPick={() => setPick("github")}>
          {done("github") || (
            <>
              <p className="field-hint">{t("ob.store.ghHint")}</p>
              <div className="row wrap">
                <Btn className="primary" id="ob-connect-github" icon="github" iconSize={16} label={t("conn.github.signin")} onClick={() => setGh(true)} />
              </div>
            </>
          )}
        </Choice>
      </div>
      <p className="field-hint">
        <Icon name="shield" size={14} /> {t("ob.store.always")}
      </p>
      <GitHubDialog open={gh} onClose={() => setGh(false)} />
    </div>
  );
}

function Done() {
  const s = useSettings();
  const chat = s.connections.find((c) => c.id === s.routing.chat.connection);
  const aiReady = chat && (chat.type === "browser" || chat.apiKey);
  const target = C.connected() ? s.storage.target : "local";
  const where = target === "gdrive" ? "Google Drive" : target === "github" ? "GitHub" : t(isDesktop ? "ob.store.computer" : "ob.store.device");
  return (
    <div className="ob-pane">
      <span className="ob-hero">
        <Icon name="check" size={34} />
      </span>
      <h2 id="ob-title">{t("ob.done.title")}</h2>
      <ul className="ob-summary">
        <li className={aiReady ? "ok" : "warn"}>
          <Icon name={aiReady ? "check" : "info"} size={16} />
          <span>{aiReady ? t("ob.done.ai", { name: chat.name }) : t("ob.done.noAi")}</span>
        </li>
        <li className="ok">
          <Icon name="check" size={16} />
          <span>{t("ob.done.store", { where })}</span>
        </li>
      </ul>
      <p className="field-hint">{t("ob.done.later")}</p>
    </div>
  );
}

// Optional: a passphrase that encrypts the keys and books kept on this device.
function ProtectStep({ next }) {
  const on = isProtected();
  return (
    <div className="ob-pane">
      <h2 id="ob-title">{t("ob.protect.title")}</h2>
      <p className="ob-lead">{t("ob.protect.lead")}</p>
      {on ? (
        <p className="vault-done">
          <Icon name="check" size={16} /> {t("vault.on")}
        </p>
      ) : (
        <ProtectForm compact onDone={next} />
      )}
      <p className="field-hint">{t("ob.protect.later")}</p>
    </div>
  );
}

export function Onboarding() {
  const open = useStore((s) => s.onboarding);
  const [i, setI] = useState(0);
  const step = STEPS[i];
  // Start on the main button (the dialog would focus "Skip setup" first),
  // without a focus ring: keyboard users still see it once they press a key.
  useEffect(() => {
    if (open) requestAnimationFrame(() => document.querySelector("#ob-next, #ob-add")?.focus({ preventScroll: true, focusVisible: false }));
  }, [open, i]);
  const finish = (addPdf) => {
    update((n) => (n.onboarded = true));
    app.set({ onboarding: false });
    setI(0);
    if (addPdf) openAdd("library");
  };
  return (
    <Modal open={open} onClose={() => finish(false)} className="modal ob" id="onboarding" labelledBy="ob-title">
      <div className="ob-top">
        <ol className="ob-steps" aria-label={t("ob.progress", { i: i + 1, n: STEPS.length })}>
          {STEPS.map((x, k) => (
            <li key={x} className={k < i ? "past" : k === i ? "now" : ""} aria-current={k === i ? "step" : undefined} />
          ))}
        </ol>
        {step !== "done" && (
          <button type="button" className="btn ghost sm" id="ob-skip" onClick={() => finish(false)}>
            {t("ob.skip")}
          </button>
        )}
      </div>
      <div className="ob-body" key={step}>
        {step === "welcome" && <Welcome />}
        {step === "ai" && <AiStep />}
        {step === "storage" && <StorageStep />}
        {step === "protect" && <ProtectStep next={() => setI(i + 1)} />}
        {step === "done" && <Done />}
      </div>
      <footer className="modal-foot">
        {i > 0 && step !== "done" && <Btn className="ghost" id="ob-back" icon="chevronLeft" iconSize={16} label={t("common.back")} onClick={() => setI(i - 1)} />}
        <span className="spacer" />
        {step === "done" ? (
          <>
            <Btn id="ob-finish" label={t("ob.done.library")} onClick={() => finish(false)} />
            <Btn className="primary" id="ob-add" icon="upload" iconSize={16} label={t("ob.done.add")} onClick={() => finish(true)} />
          </>
        ) : (
          <Btn className={step === "protect" && !isProtected() ? "" : "primary"} id="ob-next" label={t(i === 0 ? "ob.start" : step === "protect" && !isProtected() ? "ob.protect.skip" : "ob.next")} onClick={() => setI(i + 1)} />
        )}
      </footer>
    </Modal>
  );
}
