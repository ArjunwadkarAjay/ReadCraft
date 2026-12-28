// Settings: sectioned, changes apply immediately.
//   Appearance · AI providers · Features · Reading · Storage & data · Desktop app · About
import { useEffect, useState } from "react";
import { SearchSettings } from "./Search.jsx";
import { SITE, CAPABILITIES, CONNECTION_TYPES, DEVICE, DEVICE_ENGINES, LANGUAGES, getSettings, resetSettings, saveSettings } from "../config.js";
import { SARVAM_CHAT_MODELS, SARVAM_OCR_MODELS, SARVAM_TRANSLATE_MODELS, SARVAM_TTS_MODELS, SARVAM_VOICES } from "../providers/sarvam.js";
import { currentLocale, t } from "../i18n/index.js";
import { ocrLangFor, ocrLanguages, paddleMissing } from "../reader/ocr.js";
import { LanguagePicker } from "./LanguagePicker.jsx";
import { host, isDesktop, platformName } from "../platform.js";
import { storageKind, local } from "../storage/local.js";
import { formatBytes, hue } from "../ui/dom.js";
import { app, busy, confirmAsk, openMenu, toast, useStore } from "./store.js";
import { useBusy, useSettings } from "./hooks.js";
import { clearAll, exportBackup, fitReaders, importBackup, setPageText } from "./actions.js";
import { StorageConnections } from "./Connect.jsx";
import { Modal } from "./Overlays.jsx";
import { Btn, Field, Icon, IconBtn, LangOptions, Switch } from "./ui.jsx";
import { PrivacySection } from "./Vault.jsx";
import { INSTALL_CMDS, INSTALL_STEPS } from "../installSteps.js";
import { ai } from "../providers/index.js";
import { PUTER_IMAGE_MODELS, puterSignOut } from "../providers/puter.js";
import { PuterSignIn, usePuter } from "./Puter.jsx";
import { checkConnection, hasKey, usable } from "../providers/models.js";

const MODEL_HINTS = {
  sarvam: { chat: SARVAM_CHAT_MODELS, translate: SARVAM_TRANSLATE_MODELS, tts: SARVAM_TTS_MODELS, ocr: SARVAM_OCR_MODELS },
  "openai-compatible": {
    chat: ["openai/gpt-4o-mini", "gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct", "llama3.2"],
    translate: ["openai/gpt-4o-mini", "gpt-4o-mini"],
    tts: ["gpt-4o-mini-tts", "tts-1"],
    image: ["gpt-image-1", "dall-e-3"],
    ocr: ["openai/gpt-4o-mini", "gpt-4o-mini", "llama3.2-vision"],
  },
  huggingface: { image: ["black-forest-labs/FLUX.1-schnell", "stabilityai/stable-diffusion-xl-base-1.0"] },
  puter: { image: PUTER_IMAGE_MODELS },
  browser: {},
};
const VOICE_HINTS = { sarvam: SARVAM_VOICES, "openai-compatible": ["alloy", "nova", "shimmer", "echo", "onyx", "fable"] };
const SECTIONS = [
  ["appearance", "sun"],
  ["providers", "key"],
  ["features", "zap"],
  ["reading", "book"],
  ["search", "search"],
  ["storage", "database"],
  ["desktop", "laptop"],
  ["privacy", "lock"],
  ["about", "shield"],
];

// Edit a deep copy, commit on every change (the app re-renders from settings).
function useDraft() {
  const s = useSettings();
  const update = (fn) => {
    const next = structuredClone(getSettings());
    fn(next);
    saveSettings(next);
  };
  return [s, update];
}

function Secret({ value, onChange, label }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="secret">
      <input type={shown ? "text" : "password"} autoComplete="off" spellCheck={false} defaultValue={value} placeholder="••••••••" aria-label={label} onChange={(e) => onChange(e.target.value.trim())} />
      <IconBtn icon="eye" size={18} tip={t("prov.show")} aria-pressed={shown} onClick={() => setShown(!shown)} />
    </div>
  );
}

function Appearance() {
  const [s, update] = useDraft();
  const a = s.appearance;
  const set = (patch) => update((n) => Object.assign(n.appearance, patch));
  return (
    <>
      <section className="group">
        <h4>{t("appearance.mode")}</h4>
        <div className="seg big" role="radiogroup" aria-label={t("appearance.mode")}>
          {[["light", "sun"], ["dark", "moon"], ["system", "monitor"]].map(([m, ic]) => (
            <button key={m} data-mode={m} className={a.mode === m ? "active" : ""} role="radio" aria-checked={a.mode === m} onClick={() => set({ mode: m })}>
              <Icon name={ic} size={18} />
              <span>{t(`appearance.${m}`)}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="group">
        <h4>{t("appearance.language")}</h4>
        <LanguagePicker />
      </section>
    </>
  );
}

function Providers() {
  const [s, update] = useDraft();
  const [open, setOpen] = useState(() => new Set(s.connections.some((c) => c.apiKey) ? [] : [s.connections[0]?.id]));
  const setConn = (i, patch) =>
    update((n) => {
      const c = n.connections[i];
      Object.assign(c, patch);
      if ("type" in patch) for (const [cap, r] of Object.entries(n.routing)) if (r.connection === c.id && !CONNECTION_TYPES[c.type].capabilities.includes(cap)) r.connection = null;
    });
  const remove = async (i) => {
    const c = s.connections[i];
    if (!(await confirmAsk({ title: t("prov.removeTitle"), message: t("prov.removeMsg", { name: c.name }), ok: t("common.remove"), danger: true }))) return;
    update((n) => {
      n.connections.splice(i, 1);
      for (const r of Object.values(n.routing)) if (r.connection === c.id) r.connection = null;
    });
  };
  const puterIn = usePuter();
  const add = (e) =>
    openMenu(
      e.currentTarget,
      Object.entries(CONNECTION_TYPES).filter(([, d]) => !(d.webOnly && isDesktop)).map(([type, d]) => ({
        label: d.label,
        hint: d.sdk,
        action: () => {
          const id = crypto.randomUUID().slice(0, 8);
          update((n) => n.connections.push({ id, type, name: d.label, apiKey: "", baseUrl: type === "openai-compatible" ? "https://api.openai.com/v1" : "" }));
          setOpen((o) => new Set([...o, id]));
        },
      })),
    );
  return (
    <>
      <div className="provider-list">
        {s.connections.map((c, i) => {
          const type = CONNECTION_TYPES[c.type];
          const status = type.signIn ? (puterIn ? ["ok", t("prov.ready")] : ["warn", t("puter.needsSignIn")]) : !type.needsKey ? ["ok", t("prov.noKey")] : hasKey(c) ? ["ok", t("prov.ready")] : ["warn", t("prov.needsKey")];
          return (
            <details
              key={c.id}
              className="provider"
              open={open.has(c.id)}
              onToggle={(e) => {
                const isOpen = e.currentTarget.open;
                setOpen((o) => {
                  const n = new Set(o);
                  isOpen ? n.add(c.id) : n.delete(c.id);
                  return n;
                });
              }}
            >
              <summary>
                <span className="avatar" style={{ "--h": hue(c.type) }}>
                  {c.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="provider-title">
                  <strong>{c.name}</strong>
                  <small>
                    {c.name === type.label ? "" : `${type.label} · `}
                    {type.sdk}
                  </small>
                </span>
                <span className="caps">
                  {type.capabilities.map((cap) => (
                    <span key={cap} className="cap" data-tip={t(CAPABILITIES[cap].label)} aria-label={t(CAPABILITIES[cap].label)}>
                      <Icon name={CAPABILITIES[cap].icon} size={14} />
                    </span>
                  ))}
                </span>
                <span className={`status ${status[0]}`}>
                  <i />
                  {status[1]}
                </span>
                <Icon name="chevronDown" size={18} className="chev" />
              </summary>
              <div className="provider-body">
                <p className="field-hint">{t(type.desc)}</p>
                <div className="grid2">
                  <Field label={t("prov.name")}>
                    <input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && setConn(i, { name: e.target.value.trim() })} />
                  </Field>
                  <Field label={t("prov.type")}>
                    <select value={c.type} onChange={(e) => setConn(i, { type: e.target.value })}>
                      {Object.entries(CONNECTION_TYPES).filter(([k, d]) => k === c.type || !(d.webOnly && isDesktop)).map(([k, d]) => (
                        <option key={k} value={k}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {type.needsKey && (
                    <Field label={t("prov.baseUrl")} hint={c.type === "sarvam" ? t("prov.baseUrlHint") : ""}>
                      <input defaultValue={c.baseUrl} placeholder={c.type === "sarvam" ? "https://api.sarvam.ai" : "https://…/v1"} onBlur={(e) => setConn(i, { baseUrl: e.target.value.trim() })} />
                    </Field>
                  )}
                  {type.needsKey && (
                    <Field label={t("prov.key")}>
                      <Secret value={c.apiKey} label={t("prov.key")} onChange={(v) => setConn(i, { apiKey: v })} />
                    </Field>
                  )}
                </div>
                {type.signIn && !isDesktop && <PuterSignIn />}
                <div className="row end">
                  <Btn className="ghost danger" icon="trash" iconSize={16} label={t("common.remove")} onClick={() => remove(i)} />
                </div>
              </div>
            </details>
          );
        })}
      </div>
      <Btn className="dashed block" icon="plus" label={t("prov.add")} onClick={add} />
      <p className="field-hint">
        <Icon name="shield" size={14} /> {t("prov.privacy")}
      </p>
    </>
  );
}

// The settings, and a way to change who runs a feature.
export function useFeatureRoute() {
  const [s, update] = useDraft();
  const setR = (cap, patch) =>
    update((n) => {
      Object.assign(n.routing[cap], patch);
      // Chosen here: reading pages by hand doesn't ask again.
      if (cap === "ocr") n.reading.pageRead = { ...n.reading.pageRead, chosen: true };
    });
  return [s, setR];
}

function Features() {
  const [s, setR] = useFeatureRoute();
  return (
    <div className="feature-list">
      {Object.entries(CAPABILITIES).map(([cap, meta]) => (
        <FeatureRow key={cap} cap={cap} meta={meta} s={s} setR={(patch) => setR(cap, patch)} />
      ))}
    </div>
  );
}

// One feature: only providers that have their key (and address) can be picked;
// the chosen one is checked once, which also brings its list of models.
export function FeatureRow({ cap, meta, s, setR, onProviders = () => app.set({ settingsSection: "providers" }) }) {
  const r = s.routing[cap];
  const conn = s.connections.find((c) => c.id === r.connection);
  const onDevice = meta.device && !conn; // nothing to connect: runs in the app
  const type = conn?.type;
  const able = s.connections.filter((c) => CONNECTION_TYPES[c.type].capabilities.includes(cap) && !(CONNECTION_TYPES[c.type].webOnly && isDesktop));
  const signedIn = usePuter();
  const free = type !== "puter" && able.find((c) => c.type === "puter");
  const ready = able.filter(usable);
  const [check, setCheck] = useState(null); // null | "busy" | result
  useEffect(() => {
    setCheck(null);
    if (!conn || !usable(conn)) return;
    let live = true;
    setCheck("busy");
    checkConnection(conn).then((res) => live && setCheck(res));
    return () => {
      live = false;
    };
  }, [conn?.id, conn?.apiKey, conn?.baseUrl]);
  const fetched = check && check !== "busy" && check.ok ? check.models?.[cap] : null;
  const models = fetched?.length ? fetched : (MODEL_HINTS[type]?.[cap] || []).map((id) => ({ id, label: id }));
  const [other, setOther] = useState(false);
  const inList = models.some((m) => m.id === r.model);
  const status = !conn
    ? null
    : type === "puter" && !signedIn
      ? ["warn", t("puter.needsSignIn")]
    : !usable(conn)
      ? ["warn", t("feat.needsKey", { name: conn.name })]
      : check === "busy" || !check
        ? ["busy", t("feat.checking")]
        : check.ok
          ? ["ok", fetched?.length ? t("feat.readyModels", { n: fetched.length }) : t("feat.ready")]
          : ["warn", t(check.reason === "key" ? "feat.badKey" : check.reason === "http" ? "feat.httpError" : "feat.unreachable", { name: conn.name, status: check.status })];
  return (
    <div className="feature-row" data-cap={cap}>
      <div className="feat-icon">
        <Icon name={meta.icon} size={20} />
      </div>
      <div className="feat-text">
        <strong>
          {t(meta.label)}
          {status?.[0] === "ok" && <Icon name="check" size={15} className="feat-ok" />}
        </strong>
        <small>{t(meta.hint)}</small>
      </div>
      <div className="feat-controls">
        <Field label={t("feat.provider")}>
          <select
            value={conn?.id || (meta.device ? `${DEVICE}:${r.model in DEVICE_ENGINES ? r.model : ""}` : "")}
            onChange={(e) => {
              if (e.target.value.startsWith(`${DEVICE}:`)) return setR({ connection: DEVICE, model: e.target.value.slice(DEVICE.length + 1) });
              const connection = e.target.value || null;
              const ty = s.connections.find((c) => c.id === connection)?.type;
              setOther(false);
              setR({ connection, model: MODEL_HINTS[ty]?.[cap]?.[0] || "", ...(cap === "tts" ? { voice: VOICE_HINTS[ty]?.[0] || "" } : {}) });
            }}
          >
            {meta.device ? fitReaders(Object.entries(DEVICE_ENGINES).map(([m, name]) => ({ value: `device:${m}`, label: t("read.deviceWith", { name }) })), { lang: s.reading.pageRead?.lang }).map((c) => (
              <option key={c.value} value={`${DEVICE}:${c.value.slice(7)}`} disabled={c.disabled} title={c.why || c.hint || undefined}>
                {c.recommended ? `${c.label} · ${t("read.recommended")}` : c.disabled ? `${c.label} · ${c.hint}` : c.label}
              </option>
            )) : <option value="">{t("feat.off")}</option>}
            {ready.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {conn && !usable(conn) && <option value={conn.id}>{t("feat.noKeyOption", { name: conn.name })}</option>}
          </select>
        </Field>
        {conn && type !== "browser" && usable(conn) && (
          <Field label={t("feat.model")}>
            {other || !models.length ? (
              <input key={`${cap}:${r.connection}`} defaultValue={r.model || ""} placeholder={t("feat.modelId")} onBlur={(e) => setR({ model: e.target.value.trim() })} autoFocus={other} />
            ) : (
              <select
                value={r.model || ""}
                onChange={(e) => (e.target.value === "\u0000other" ? setOther(true) : setR({ model: e.target.value }))}
              >
                {!r.model && <option value="">{t("feat.pickModel")}</option>}
                {r.model && !inList && <option value={r.model}>{r.model}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value={"\u0000other"}>{t("feat.otherModel")}</option>
              </select>
            )}
          </Field>
        )}
        {cap === "ocr" && onDevice && <OcrLanguage />}
        {cap === "tts" && VOICE_HINTS[type] && usable(conn) && (
          <Field label={t("feat.voice")}>
            <select value={r.voice || ""} onChange={(e) => setR({ voice: e.target.value })}>
              {!VOICE_HINTS[type].includes(r.voice) && r.voice && <option value={r.voice}>{r.voice}</option>}
              {VOICE_HINTS[type].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {cap === "ocr" && <p className="feat-status">{t(onDevice ? `feat.ocr.${r.model in DEVICE_ENGINES && r.model ? r.model : "paddle"}` : type === "sarvam" ? "feat.ocr.sarvam" : "feat.ocr.vision", { name: conn?.name, langs: paddleList() })}</p>}
      {(status || !ready.length) && !onDevice && (
        <p className={`feat-status ${status?.[0] || "warn"}`} role="status">
          {status?.[0] === "ok" && <Icon name="check" size={14} />}
          <span>{status ? status[1] : t("feat.noneReady")}</span>
          {(status?.[0] === "warn" || !ready.length) && type !== "puter" && (
            <button type="button" className="btn ghost sm" onClick={onProviders}>
              {t("feat.openProviders")}
            </button>
          )}
          {status?.[0] === "warn" && check && check !== "busy" && !check.ok && (
            <button type="button" className="btn ghost sm" onClick={() => (setCheck("busy"), checkConnection(conn, { fresh: true }).then(setCheck))}>
              {t("feat.retry")}
            </button>
          )}
        </p>
      )}
      {type === "puter" && !isDesktop && <PuterSignIn />}
      {free && (
        <div className="puter-box">
          <p>{t("puter.offer")}</p>
          <Btn className="sm" id="puter-use" icon="image" iconSize={15} label={t("puter.use")} onClick={() => setR({ connection: free.id, model: PUTER_IMAGE_MODELS[0] })} />
        </div>
      )}
    </div>
  );
}

function Reading() {
  const [s, update] = useDraft();
  const r = s.reading;
  const set = (patch) => update((n) => Object.assign(n.reading, patch));
  return (
    <>
      <section className="group grid2">
        <Field label={t("reading.target")} hint={`${t("reading.targetHint")} ${t("reading.worldHint")}`}>
          <select value={r.targetLang} onChange={(e) => set({ targetLang: e.target.value })}>
            <LangOptions none={t("lang.same")} />
          </select>
        </Field>
        <Field label={t("reading.source")} hint={t("reading.sourceHint")}>
          <select value={r.sourceLang} onChange={(e) => set({ sourceLang: e.target.value })}>
            <LangOptions auto />
          </select>
        </Field>
      </section>
      <section className="group">
        <h4>{t("reading.level")}</h4>
        <div className="seg" role="radiogroup" aria-label={t("reading.level")}>
          {["kid", "simple", "student", "expert"].map((l) => (
            <button key={l} role="radio" aria-checked={r.level === l} className={r.level === l ? "active" : ""} onClick={() => set({ level: l })}>
              {t(`level.${l}`)}
            </button>
          ))}
        </div>
      </section>
      <section className="group">
        <h4>{t("reading.pageText")}</h4>
        <div className="seg" role="radiogroup" aria-label={t("reading.pageText")} id="page-text">
          {["changed", "original"].map((m) => (
            <button key={m} role="radio" data-mode={m} aria-checked={(r.pageText || "changed") === m} className={(r.pageText || "changed") === m ? "active" : ""} onClick={() => setPageText(m)}>
              {t(`reading.pageText.${m}`)}
            </button>
          ))}
        </div>
        <small className="field-hint">{t("reading.pageTextHint")}</small>
      </section>
      <section className="group">
        <Switch checked={r.autoContinue} onChange={(v) => set({ autoContinue: v })} label={t("listen.continue")} />
      </section>
      <PageReading />
    </>
  );
}

// The language pages are read in (Settings → Features, when pages are read on this device).
function OcrLanguage() {
  const [s, update] = useDraft();
  return (
    <Field label={t("read.lang")} hint={t("read.langHint")}>
      <select id="page-read-lang" value={s.reading.pageRead?.lang || "auto"} onChange={(e) => update((n) => (n.reading.pageRead = { ...n.reading.pageRead, lang: e.target.value }))}>
        <option value="auto">{t("read.langAuto")}</option>
        {ocrLanguages(currentLocale()).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
}

// Pages without usable text (scans, old fonts): whether to read them when a PDF
// is added. Who reads them is chosen with the other features.
function PageReading() {
  const [s, update] = useDraft();
  const reader = ai.pageReader();
  const name = reader.engine === "device" ? t("read.deviceWith", { name: reader.name }) : reader.engine === "sarvam" ? t("read.sarvam") : [reader.name, reader.model].filter(Boolean).join(" · ");
  return (
    <section className="group" id="page-read">
      <h4>{t("read.settings")}</h4>
      <small className="field-hint">{t("read.settingsHint")}</small>
      <Switch checked={s.reading.pageRead?.auto !== false} onChange={(v) => update((n) => (n.reading.pageRead = { ...n.reading.pageRead, auto: v }))} label={t("read.auto")} id="page-read-auto" />
      <p className="feat-status">
        <span>
          {t("read.engine")}: <strong>{name}</strong>
        </span>
        <button type="button" className="btn ghost sm" id="page-read-change" onClick={() => app.set({ settingsSection: "features" })}>
          {t("read.change")}
        </button>
      </p>
    </section>
  );
}

function Storage() {
  const [s, update] = useDraft();
  const [usage, setUsage] = useState(null);
  const [rev, setRev] = useState(0);
  const [exporting, runExport] = useBusy();
  useEffect(() => {
    local.usage().then(setUsage);
  }, [rev]);
  const pct = usage?.quota ? Math.max(1, Math.round((usage.used / usage.quota) * 100)) : 0;
  return (
    <>
      <StorageConnections />
      <section className="store-card local">
        <header>
          <Icon name={isDesktop ? "laptop" : "database"} size={22} />
          <div>
            <strong>{t(isDesktop ? "store.desktop" : "store.browser")}</strong>
            <small>{t("store.alwaysOn")}</small>
          </div>
          <span className="status ok">
            <i />
            {t("store.active")}
          </span>
        </header>
        <div className="usage">
          <div className="usage-bar">
            <span style={{ width: `${pct}%` }} />
          </div>
          <small>{usage ? (usage.quota ? t("store.usage", { used: formatBytes(usage.used), quota: formatBytes(usage.quota) }) : usage.location || "") : "…"}</small>
        </div>
        <p className="field-hint">{usage && storageKind === "indexeddb" ? t(usage.persisted ? "store.persisted" : "store.notPersisted") : ""}</p>
        <div className="row wrap">
          <Btn data-export icon="download" iconSize={16} label={t("store.export")} loading={exporting} onClick={() => runExport(() => busy(exportBackup)).catch(() => {})} />
          <label className="btn" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.currentTarget.querySelector("input").click()}>
            <Icon name="upload" size={16} />
            <span>{t("store.import")}</span>
            <input
              type="file"
              accept=".json,application/json"
              hidden
              data-import
              onChange={async (e) => {
                const file = e.target.files[0];
                e.target.value = "";
                if (!file) return;
                const replace = await confirmAsk({ title: t("store.importTitle"), message: t("store.importMsg"), ok: t("store.importReplace") });
                await busy(() => importBackup(file, { replace })).catch(() => {});
                setRev(rev + 1);
              }}
            />
          </label>
          {storageKind === "indexeddb" && usage && !usage.persisted && (
            <Btn
              className="ghost"
              icon="shield"
              iconSize={16}
              label={t("store.persist")}
              onClick={async () => {
                toast(t((await local.persist()) ? "store.persisted" : "store.persistDenied"));
                setRev(rev + 1);
              }}
            />
          )}
          <span className="spacer" />
          <Btn
            data-clear
            className="ghost danger"
            icon="trash"
            iconSize={16}
            label={t("store.clear")}
            onClick={async () => {
              if (await confirmAsk({ title: t("store.clear"), message: t("store.clearMsg"), ok: t("store.clear"), danger: true })) await clearAll(), setRev(rev + 1);
            }}
          />
        </div>
      </section>

    </>
  );
}

const RELEASES = "https://github.com/ArjunwadkarAjay/ReadCraft/releases";
const DL = `${RELEASES}/latest/download/`;
// [platform, name, [[label, file], …]]: files of the latest release (fixed names)
const OS = [
  ["win32", "Windows", [[".exe", "ReadCraft-win-x64.exe"]]],
  ["darwin", "macOS", [["Apple silicon", "ReadCraft-mac-arm64.dmg"], ["Intel", "ReadCraft-mac-x64.dmg"]]],
  ["linux", "Linux", [["AppImage", "ReadCraft-linux-x86_64.AppImage"], [".deb", "ReadCraft-linux-amd64.deb"]]],
];

// First-time steps per system, with commands to copy (same as the intro page).
function InstallSteps({ mine }) {
  const [os, setOs] = useState(mine || "darwin");
  const [copied, setCopied] = useState(null);
  const [, steps, alt, altCmd] = INSTALL_STEPS.find(([id]) => id === os);
  const Cmd = ({ name }) => (
    <div className="cmd">
      <code>{INSTALL_CMDS[name]}</code>
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => navigator.clipboard?.writeText(INSTALL_CMDS[name]).then(() => (setCopied(name), setTimeout(() => setCopied(null), 1500)))}
      >
        <Icon name={copied === name ? "check" : "copy"} size={14} />
        {t(copied === name ? "inst.copied" : "inst.copy")}
      </button>
    </div>
  );
  return (
    <section className="install-steps" id="install-steps">
      <h4>{t("inst.title")}</h4>
      <p className="field-hint">{t("inst.why")}</p>
      <div className="seg" role="tablist" aria-label={t("inst.title")}>
        {OS.map(([id, name]) => (
          <button key={id} role="tab" aria-selected={os === id} data-os={id} className={os === id ? "active" : ""} onClick={() => setOs(id)}>
            {name}
          </button>
        ))}
      </div>
      <ol>
        {steps.map(([k, cmd]) => (
          <li key={k}>
            <span>{t(k)}</span>
            {cmd && <Cmd name={cmd} />}
          </li>
        ))}
      </ol>
      {alt && (
        <div className="install-alt">
          <span>{t(alt)}</span>
          {altCmd && <Cmd name={altCmd} />}
        </div>
      )}
    </section>
  );
}

function Desktop() {
  const [location, setLocation] = useState("");
  useEffect(() => {
    if (isDesktop) local.usage().then((u) => setLocation(u.location || ""));
  }, []);
  if (isDesktop)
    return (
      <section className="store-card local">
        <header>
          <Icon name="laptop" size={22} />
          <div>
            <strong>{t("desktop.running", { os: OS.find(([p]) => p === platformName)?.[1] || platformName })}</strong>
            <small>{t("desktop.runningSub")}</small>
          </div>
          <span className="status ok">
            <i />
            {t("store.active")}
          </span>
        </header>
        {location && <p className="field-hint mono">{location}</p>}
        <div className="row wrap">
          {host.openDataFolder && <Btn icon="folder" iconSize={16} label={t("desktop.openFolder")} onClick={() => host.openDataFolder()} />}
          <Btn className="ghost" icon="download" iconSize={16} label={t("desktop.checkUpdates")} onClick={() => (host.openExternal ? host.openExternal(RELEASES) : window.open(RELEASES, "_blank", "noopener"))} />
        </div>
      </section>
    );
  const ua = navigator.userAgent;
  const mine = /Windows/.test(ua) ? "win32" : /Mac OS X/.test(ua) && !/iPhone|iPad/.test(ua) ? "darwin" : /Linux/.test(ua) && !/Android/.test(ua) ? "linux" : null;
  return (
    <>
      <p className="field-hint">{t("desktop.intro")}</p>
      <div className="desktop-grid">
        {OS.map(([id, name, files]) => (
          <div key={id} className={`desktop-tile${mine === id ? " mine" : ""}`} data-os={id}>
            <Icon name="laptop" size={22} />
            <strong>{name}</strong>
            <span className="desktop-files">
              {files.map(([label, file]) => (
                <a key={file} className="btn sm" href={DL + file} download>
                  <Icon name="download" size={14} />
                  {label}
                </a>
              ))}
            </span>
            {mine === id && <span className="chip accent">{t("desktop.thisDevice")}</span>}
          </div>
        ))}
      </div>
      <InstallSteps mine={mine} />
      <ul className="checklist">
        {["desktop.p1", "desktop.p2", "desktop.p3"].map((k) => (
          <li key={k}>
            <Icon name="check" size={16} />
            <span>{t(k)}</span>
          </li>
        ))}
      </ul>
      <p className="field-hint">{t("desktop.build")}</p>
      <pre className="code">npm run desktop:build</pre>
    </>
  );
}

function About() {
  return (
    <section className="about">
      <div className="about-logo">
        <Icon name="logo" size={34} />
      </div>
      <h3>
        ReadCraft <small>v0.3</small>
      </h3>
      <p>{t("about.text")}</p>
      <ul className="checklist">
        {["about.p1", "about.p2", "about.p3", "about.p4", "about.p5"].map((k) => (
          <li key={k}>
            <Icon name="check" size={16} />
            <span>{t(k)}</span>
          </li>
        ))}
      </ul>
      <p className="about-legal">
        <a href={`${SITE}privacy/`} target="_blank" rel="noopener">{t("about.privacy")}</a>
        <a href={`${SITE}terms/`} target="_blank" rel="noopener">{t("about.terms")}</a>
      </p>
      <Btn
        id="run-setup"
        icon="sparkles"
        iconSize={16}
        label={t("ob.again")}
        onClick={() => app.set({ settingsOpen: false, onboarding: true })}
      />
      <Btn
        className="ghost danger"
        icon="refresh"
        iconSize={16}
        label={t("about.reset")}
        onClick={async () => {
          if (await confirmAsk({ title: t("about.reset"), message: t("about.resetMsg"), ok: t("about.reset"), danger: true })) puterSignOut().then(resetSettings);
        }}
      />
    </section>
  );
}

function SearchSection() {
  const [, update] = useDraft();
  return (
    <section className="group">
      <SearchSettings update={update} />
    </section>
  );
}

const BODY = { appearance: Appearance, providers: Providers, features: Features, reading: Reading, search: SearchSection, storage: Storage, desktop: Desktop, privacy: PrivacySection, about: About };

export function Settings() {
  const open = useStore((s) => s.settingsOpen);
  const section = useStore((s) => s.settingsSection);
  const Body = BODY[section] || Appearance;
  const close = () => app.set({ settingsOpen: false });
  return (
    <Modal open={open} onClose={close} className="modal xl" id="settings" labelledBy="settings-head">
      <div className="settings">
        <aside className="settings-nav" role="tablist" aria-orientation="vertical" aria-label={t("settings.title")}>
          <h2>{t("settings.title")}</h2>
          {SECTIONS.map(([id, ic]) => (
            <button key={id} role="tab" aria-selected={id === section} data-sec={id} className={id === section ? "active" : ""} onClick={() => app.set({ settingsSection: id })}>
              <Icon name={ic} size={18} />
              <span>{t(`settings.${id}`)}</span>
            </button>
          ))}
        </aside>
        <div className="settings-main">
          <header className="settings-head">
            <div>
              <h3 id="settings-head">{t(`settings.${section}`)}</h3>
              <p>{t(`settings.${section}.sub`)}</p>
            </div>
            <IconBtn icon="x" tip={t("common.close")} onClick={close} />
          </header>
          <div className="settings-body" data-sec-body={section} role="tabpanel" key={section}>
            <Body />
          </div>
        </div>
      </div>
    </Modal>
  );
}

// Some of the languages PaddleOCR has no model for, the reader's own first.
function paddleList() {
  const locale = currentLocale();
  const r = getSettings().reading || {};
  const lang = r.pageRead?.lang && r.pageRead.lang !== "auto" ? r.pageRead.lang : ocrLangFor(r.sourceLang && r.sourceLang !== "auto" ? r.sourceLang : locale);
  const names = paddleMissing(locale, lang);
  const shown = names.slice(0, 5);
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names.length > shown.length ? [...shown, t("feat.ocr.more", { n: names.length - shown.length })] : shown);
}
