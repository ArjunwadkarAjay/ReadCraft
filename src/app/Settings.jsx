// Settings: sectioned, changes apply immediately.
//   Appearance · AI providers · Features · Reading · Storage & data · Desktop app · About
import { useEffect, useState } from "react";
import { CAPABILITIES, CONNECTION_TYPES, LANGUAGES, getSettings, resetSettings, saveSettings } from "../config.js";
import { SARVAM_CHAT_MODELS, SARVAM_TRANSLATE_MODELS, SARVAM_TTS_MODELS, SARVAM_VOICES } from "../providers/sarvam.js";
import { ai } from "../providers/index.js";
import { UI_LANGS, currentLocale, generateLocale, hasLocale, isBuiltin, setLocale, t } from "../i18n/index.js";
import { host, isDesktop, platformName } from "../platform.js";
import { storageKind, local } from "../storage/local.js";
import { CORNERS, PALETTES } from "../ui/theme.js";
import { formatBytes, hue } from "../ui/dom.js";
import { app, busy, confirmAsk, openMenu, toast, useStore } from "./store.js";
import { useBusy, useSettings } from "./hooks.js";
import { clearAll, exportBackup, importBackup, syncTo } from "./actions.js";
import { Modal } from "./Overlays.jsx";
import { Btn, Field, Icon, IconBtn, Switch } from "./ui.jsx";

const MODEL_HINTS = {
  sarvam: { chat: SARVAM_CHAT_MODELS, translate: SARVAM_TRANSLATE_MODELS, tts: SARVAM_TTS_MODELS },
  "openai-compatible": {
    chat: ["openai/gpt-4o-mini", "gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct", "llama3.2"],
    translate: ["openai/gpt-4o-mini", "gpt-4o-mini"],
    tts: ["gpt-4o-mini-tts", "tts-1"],
    image: ["gpt-image-1", "dall-e-3"],
  },
  huggingface: { image: ["black-forest-labs/FLUX.1-schnell", "stabilityai/stable-diffusion-xl-base-1.0"] },
  browser: {},
};
const VOICE_HINTS = { sarvam: SARVAM_VOICES, "openai-compatible": ["alloy", "nova", "shimmer", "echo", "onyx", "fable"] };
const SECTIONS = [
  ["appearance", "palette"],
  ["providers", "key"],
  ["features", "zap"],
  ["reading", "book"],
  ["storage", "database"],
  ["desktop", "laptop"],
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
  const [lang, setLang] = useState(a.uiLang);
  const [ready, setReady] = useState(true);
  const [hint, setHint] = useState("");
  const [generating, run] = useBusy();
  useEffect(() => {
    let live = true;
    hasLocale(lang).then(async (ok) => {
      if (!live) return;
      setReady(ok);
      setHint(isBuiltin(lang) ? "" : ok ? t("appearance.generated") : t("appearance.needsGenerate"));
      if (ok && lang !== currentLocale()) {
        set({ uiLang: lang });
        await setLocale(lang);
      }
    });
    return () => (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  const generate = () =>
    run(() =>
      busy(async () => {
        await generateLocale(lang, (m, o) => ai.chat(m, o), (i, n) => setHint(t("appearance.generating", { i, n })));
        setReady(true);
        set({ uiLang: lang });
        await setLocale(lang);
        toast(t("appearance.generatedToast"), "success");
      }),
    ).catch(() => {});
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
        <h4>{t("appearance.colors")}</h4>
        <div className="swatches" role="radiogroup" aria-label={t("appearance.colors")}>
          {Object.entries(PALETTES).map(([id, [p, q]]) => (
            <button key={id} role="radio" aria-checked={a.palette === id} className={`swatch${a.palette === id ? " active" : ""}`} data-palette={id} style={{ "--p": p, "--q": q }} data-tip={t(`palette.${id}`)} aria-label={t(`palette.${id}`)} onClick={() => set({ palette: id })}>
              <span />
            </button>
          ))}
          <button role="radio" aria-checked={a.palette === "custom"} className={`swatch custom${a.palette === "custom" ? " active" : ""}`} data-palette="custom" style={{ "--p": a.primary, "--q": a.secondary }} data-tip={t("palette.custom")} aria-label={t("palette.custom")} onClick={() => set({ palette: "custom" })}>
            <span />
          </button>
        </div>
        <div className={`color-pickers${a.palette === "custom" ? "" : " muted-block"}`}>
          {["primary", "secondary"].map((k) => (
            <label key={k} className="color-field">
              <input type="color" data-color={k} value={a[k]} onChange={(e) => set({ [k]: e.target.value, palette: "custom" })} />
              <span>{t(`appearance.${k}`)}</span>
            </label>
          ))}
        </div>
      </section>
      <section className="group">
        <h4>{t("appearance.corners")}</h4>
        <div className="corner-tiles" role="radiogroup" aria-label={t("appearance.corners")}>
          {Object.keys(CORNERS).map((c) => (
            <button key={c} role="radio" aria-checked={a.corners === c} className={`corner-tile${a.corners === c ? " active" : ""}`} data-corners={c} style={{ "--rb": `${CORNERS[c].btn}px`, "--rc": `${CORNERS[c].m}px` }} onClick={() => set({ corners: c })}>
              <span className="demo">
                <i />
                <b />
              </span>
              <span>{t(`corners.${c}`)}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="group">
        <h4>{t("appearance.language")}</h4>
        <div className="row">
          <select data-uilang className="grow" value={lang} aria-label={t("appearance.language")} onChange={(e) => setLang(e.target.value)}>
            {UI_LANGS.map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
          {!ready && <Btn icon="sparkles" iconSize={16} label={t("appearance.generate")} loading={generating} onClick={generate} />}
        </div>
        <small className="field-hint">{hint}</small>
      </section>
      <section className="group preview">
        <h4>{t("appearance.preview")}</h4>
        <div className="preview-card">
          <div className="preview-head">
            <Icon name="sparkles" size={18} />
            <strong>{t("appearance.previewTitle")}</strong>
            <span className="chip">{t("kind.summary")}</span>
          </div>
          <p>{t("appearance.previewText")}</p>
          <div className="row">
            <Btn className="primary" label={t("explain.page")} />
            <Btn label={t("common.copy")} />
            <input placeholder={t("ask.ph")} aria-label={t("ask.ph")} />
          </div>
        </div>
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
  const add = (e) =>
    openMenu(
      e.currentTarget,
      Object.entries(CONNECTION_TYPES).map(([type, d]) => ({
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
          const status = !type.needsKey ? ["ok", t("prov.noKey")] : c.apiKey ? ["ok", t("prov.ready")] : ["warn", t("prov.needsKey")];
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
                      {Object.entries(CONNECTION_TYPES).map(([k, d]) => (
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

function Features() {
  const [s, update] = useDraft();
  const setR = (cap, patch) => update((n) => Object.assign(n.routing[cap], patch));
  return (
    <div className="feature-list">
      {Object.entries(CAPABILITIES).map(([cap, meta]) => {
        const r = s.routing[cap];
        const type = s.connections.find((c) => c.id === r.connection)?.type;
        const hints = MODEL_HINTS[type]?.[cap] || [];
        return (
          <div className="feature-row" data-cap={cap} key={cap}>
            <div className="feat-icon">
              <Icon name={meta.icon} size={20} />
            </div>
            <div className="feat-text">
              <strong>{t(meta.label)}</strong>
              <small>{t(meta.hint)}</small>
            </div>
            <div className="feat-controls">
              <Field label={t("feat.provider")}>
                <select
                  value={r.connection || ""}
                  onChange={(e) => {
                    const connection = e.target.value || null;
                    const ty = s.connections.find((c) => c.id === connection)?.type;
                    setR(cap, { connection, model: MODEL_HINTS[ty]?.[cap]?.[0] || "", ...(cap === "tts" ? { voice: VOICE_HINTS[ty]?.[0] || "" } : {}) });
                  }}
                >
                  <option value="">{t("feat.off")}</option>
                  {s.connections
                    .filter((c) => CONNECTION_TYPES[c.type].capabilities.includes(cap))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </Field>
              {r.connection && type !== "browser" && (
                <Field label={t("feat.model")}>
                  <input key={`${cap}:${r.connection}`} list={`dl-${cap}`} defaultValue={r.model || ""} onBlur={(e) => setR(cap, { model: e.target.value.trim() })} />
                  <datalist id={`dl-${cap}`}>
                    {hints.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </Field>
              )}
              {cap === "tts" && VOICE_HINTS[type] && (
                <Field label={t("feat.voice")}>
                  <input key={`voice:${r.connection}`} list="dl-voice" defaultValue={r.voice || ""} onBlur={(e) => setR(cap, { voice: e.target.value.trim() })} />
                  <datalist id="dl-voice">
                    {VOICE_HINTS[type].map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </Field>
              )}
            </div>
          </div>
        );
      })}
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
        <Field label={t("reading.target")} hint={t("reading.targetHint")}>
          <select value={r.targetLang} onChange={(e) => set({ targetLang: e.target.value })}>
            {LANGUAGES.map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("reading.source")} hint={t("reading.sourceHint")}>
          <select value={r.sourceLang} onChange={(e) => set({ sourceLang: e.target.value })}>
            {[["auto", t("lang.auto")], ...LANGUAGES].map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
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
        <Switch checked={r.autoContinue} onChange={(v) => set({ autoContinue: v })} label={t("listen.continue")} />
      </section>
    </>
  );
}

function Storage() {
  const [s, update] = useDraft();
  const g = s.storage.github;
  const d = s.storage.gdrive;
  const set = (group, patch) => update((n) => Object.assign(n.storage[group], patch));
  const [usage, setUsage] = useState(null);
  const [rev, setRev] = useState(0);
  const [syncing, runSync] = useBusy();
  const [exporting, runExport] = useBusy();
  useEffect(() => {
    local.usage().then(setUsage);
  }, [rev]);
  const pct = usage?.quota ? Math.max(1, Math.round((usage.used / usage.quota) * 100)) : 0;
  const text = (key, group, k, hint, placeholder) => (
    <Field label={t(key)} hint={hint}>
      <input defaultValue={s.storage[group][k]} placeholder={placeholder} onBlur={(e) => set(group, { [k]: e.target.value.trim() })} />
    </Field>
  );
  return (
    <>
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

      <details className="store-card" open={Boolean(g.repo)}>
        <summary>
          <Icon name="github" size={22} />
          <div>
            <strong>GitHub</strong>
            <small>{g.repo ? `${g.repo}@${g.branch} · ${g.folder}/` : t("store.github.sub")}</small>
          </div>
          <span className={`status ${g.repo && g.token ? "ok" : g.repo ? "warn" : "off"}`}>
            <i />
            {g.repo && g.token ? t("store.syncReady") : g.repo ? t("store.readOnly") : t("store.notSet")}
          </span>
          <Icon name="chevronDown" size={18} className="chev" />
        </summary>
        <div className="grid2">
          {text("store.repo", "github", "repo", "", "owner/repo")}
          {text("store.branch", "github", "branch")}
          {text("store.folder", "github", "folder", t("store.folderHint"))}
          <Field label={t("store.token")} hint={t("store.tokenHint")}>
            <Secret value={g.token} label={t("store.token")} onChange={(v) => set("github", { token: v })} />
          </Field>
        </div>
        <div className="row">
          <Switch checked={g.uploadPdfs} onChange={(v) => set("github", { uploadPdfs: v })} label={t("store.uploadPdfs")} />
          <span className="spacer" />
          <Btn className="primary" data-sync="github" icon="refresh" iconSize={16} label={t("store.syncNow")} disabled={!(g.repo && g.token)} loading={syncing} onClick={() => runSync(() => busy(() => syncTo("github"))).catch(() => {})} />
        </div>
      </details>

      <details className="store-card" open={Boolean(d.apiKey || d.clientId)}>
        <summary>
          <Icon name="cloud" size={22} />
          <div>
            <strong>Google Drive</strong>
            <small>{t("store.drive.sub")}</small>
          </div>
          <span className={`status ${d.clientId ? "ok" : d.apiKey ? "warn" : "off"}`}>
            <i />
            {d.clientId ? t("store.syncReady") : d.apiKey ? t("store.readOnly") : t("store.notSet")}
          </span>
          <Icon name="chevronDown" size={18} className="chev" />
        </summary>
        <div className="grid2">
          <Field label={t("store.apiKey")} hint={t("store.apiKeyHint")}>
            <Secret value={d.apiKey} label={t("store.apiKey")} onChange={(v) => set("gdrive", { apiKey: v })} />
          </Field>
          {text("store.clientId", "gdrive", "clientId", t("store.clientIdHint"))}
          {text("store.driveFolder", "gdrive", "folderId", t("store.driveFolderHint"))}
        </div>
        <div className="row">
          <Switch checked={d.uploadPdfs} onChange={(v) => set("gdrive", { uploadPdfs: v })} label={t("store.uploadPdfs")} />
          <span className="spacer" />
          <Btn className="primary" data-sync="gdrive" icon="refresh" iconSize={16} label={t("store.syncNow")} disabled={!d.clientId} loading={syncing} onClick={() => runSync(() => busy(() => syncTo("gdrive"))).catch(() => {})} />
        </div>
      </details>
    </>
  );
}

const RELEASES = "https://github.com/ArjunwadkarAjay/ReadCraft/releases";
const OS = [
  ["win32", "Windows", ".exe"],
  ["darwin", "macOS", ".dmg"],
  ["linux", "Linux", ".AppImage · .deb"],
];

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
        {OS.map(([id, name, ext]) => (
          <a key={id} className={`desktop-tile${mine === id ? " mine" : ""}`} href={`${RELEASES}/latest`} target="_blank" rel="noopener noreferrer">
            <Icon name="laptop" size={22} />
            <strong>{name}</strong>
            <small>{ext}</small>
            {mine === id && <span className="chip accent">{t("desktop.thisDevice")}</span>}
          </a>
        ))}
      </div>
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
      <Btn
        className="ghost danger"
        icon="refresh"
        iconSize={16}
        label={t("about.reset")}
        onClick={async () => {
          if (await confirmAsk({ title: t("about.reset"), message: t("about.resetMsg"), ok: t("about.reset"), danger: true })) resetSettings();
        }}
      />
    </section>
  );
}

const BODY = { appearance: Appearance, providers: Providers, features: Features, reading: Reading, storage: Storage, desktop: Desktop, about: About };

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
