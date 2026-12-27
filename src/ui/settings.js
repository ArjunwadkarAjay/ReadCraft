// Settings: sectioned, changes apply immediately.
//   Appearance · AI providers · Features · Reading · Storage & data · About
import { CAPABILITIES, CONNECTION_TYPES, LANGUAGES, getSettings, resetSettings, saveSettings } from "../config.js";
import { SARVAM_VOICES } from "../providers/sarvam.js";
import { defaultModel, modelsFor, STATUS_LABEL, statusOf } from "../providers/models.js";
import { UI_LANGS, currentLocale, hasLocale, isBuiltin, t } from "../i18n/index.js";
import { isDesktop } from "../platform.js";
import { storageKind, local } from "../storage/local.js";
import { CORNERS, PALETTES } from "./theme.js";
import { $, $$, busy, esc, formatBytes, hue, langOptions, toast } from "./dom.js";
import { confirmAsk, openMenu } from "./dialogs.js";
import { icon } from "./icons.js";

const VOICE_HINTS = { sarvam: SARVAM_VOICES, "openai-compatible": ["alloy", "nova", "shimmer", "echo", "onyx", "fable"] };
const SECTIONS = [
  ["appearance", "palette"],
  ["providers", "key"],
  ["features", "zap"],
  ["reading", "book"],
  ["storage", "database"],
  ["about", "shield"],
];

let actions = {};
let section = "appearance";
let s;
const openCards = new Set();

export function initSettings(a) {
  actions = a;
}

export function openSettings(sec) {
  const dlg = $("#settings");
  s = structuredClone(getSettings());
  if (sec) section = sec;
  if (section === "providers" && !s.connections.some((c) => c.apiKey)) openCards.add(s.connections[0]?.id);
  render();
  if (!dlg.open) dlg.showModal();
}

const commit = () => saveSettings(structuredClone(s));

function render() {
  const dlg = $("#settings");
  dlg.innerHTML = `
  <div class="settings">
    <aside class="settings-nav">
      <h2>${esc(t("settings.title"))}</h2>
      ${SECTIONS.map(([id, ic]) => `<button data-sec="${id}" class="${id === section ? "active" : ""}">${icon(ic, 18)}<span>${esc(t(`settings.${id}`))}</span></button>`).join("")}
    </aside>
    <div class="settings-main">
      <header class="settings-head">
        <div><h3>${esc(t(`settings.${section}`))}</h3><p>${esc(t(`settings.${section}.sub`))}</p></div>
        <button class="icon-btn" data-close data-tip="${esc(t("common.close"))}" aria-label="${esc(t("common.close"))}">${icon("x", 20)}</button>
      </header>
      <div class="settings-body" data-sec-body="${section}">${SECTION_RENDER[section]()}</div>
    </div>
  </div>`;
  $$("[data-sec]", dlg).forEach((b) => b.addEventListener("click", () => ((section = b.dataset.sec), render())));
  $("[data-close]", dlg).addEventListener("click", () => dlg.close());
  SECTION_BIND[section]?.(dlg);
}

const field = (label, control, hint = "") =>
  `<label class="field"><span class="field-label">${esc(label)}</span>${control}${hint ? `<small class="field-hint">${esc(hint)}</small>` : ""}</label>`;
const swtch = (attr, checked, label) =>
  `<label class="switch"><input type="checkbox" ${attr} ${checked ? "checked" : ""} /><span class="track"></span><span>${esc(label)}</span></label>`;

// ---------------- Appearance ----------------
function appearance() {
  const a = s.appearance;
  return `
  <section class="group">
    <h4>${esc(t("appearance.mode"))}</h4>
    <div class="seg big" role="radiogroup">
      ${[["light", "sun"], ["dark", "moon"], ["system", "monitor"]].map(([m, ic]) => `<button data-mode="${m}" class="${a.mode === m ? "active" : ""}" role="radio" aria-checked="${a.mode === m}">${icon(ic, 18)}<span>${esc(t(`appearance.${m}`))}</span></button>`).join("")}
    </div>
  </section>
  <section class="group">
    <h4>${esc(t("appearance.colors"))}</h4>
    <div class="swatches">
      ${Object.entries(PALETTES).map(([id, [p, q]]) => `<button class="swatch ${a.palette === id ? "active" : ""}" data-palette="${id}" style="--p:${p};--q:${q}" data-tip="${esc(t(`palette.${id}`))}" aria-label="${esc(t(`palette.${id}`))}"><span></span></button>`).join("")}
      <button class="swatch custom ${a.palette === "custom" ? "active" : ""}" data-palette="custom" style="--p:${a.primary};--q:${a.secondary}" data-tip="${esc(t("palette.custom"))}" aria-label="${esc(t("palette.custom"))}"><span></span></button>
    </div>
    <div class="color-pickers ${a.palette === "custom" ? "" : "muted-block"}">
      <label class="color-field"><input type="color" data-color="primary" value="${a.primary}" /><span>${esc(t("appearance.primary"))}</span></label>
      <label class="color-field"><input type="color" data-color="secondary" value="${a.secondary}" /><span>${esc(t("appearance.secondary"))}</span></label>
    </div>
  </section>
  <section class="group">
    <h4>${esc(t("appearance.corners"))}</h4>
    <div class="corner-tiles">
      ${Object.keys(CORNERS).map((c) => `<button class="corner-tile ${a.corners === c ? "active" : ""}" data-corners="${c}" style="--rb:${CORNERS[c].btn}px;--rc:${CORNERS[c].m}px"><span class="demo"><i></i><b></b></span><span>${esc(t(`corners.${c}`))}</span></button>`).join("")}
    </div>
  </section>
  <section class="group">
    <h4>${esc(t("appearance.language"))}</h4>
    <div class="row">
      <select data-uilang class="grow">${UI_LANGS.map(([c, n]) => `<option value="${c}" ${a.uiLang === c ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
      <button class="btn" data-genlocale hidden>${icon("sparkles", 16)}<span>${esc(t("appearance.generate"))}</span></button>
    </div>
    <small class="field-hint" data-locale-hint></small>
  </section>
  <section class="group preview">
    <h4>${esc(t("appearance.preview"))}</h4>
    <div class="preview-card">
      <div class="preview-head">${icon("sparkles", 18)}<strong>${esc(t("appearance.previewTitle"))}</strong><span class="chip">${esc(t("kind.summary"))}</span></div>
      <p>${esc(t("appearance.previewText"))}</p>
      <div class="row"><button class="btn primary">${esc(t("explain.page"))}</button><button class="btn">${esc(t("common.copy"))}</button><input placeholder="${esc(t("ask.ph"))}" /></div>
    </div>
  </section>`;
}
async function bindAppearance(dlg) {
  const a = s.appearance;
  $$("[data-mode]", dlg).forEach((b) => b.addEventListener("click", () => ((a.mode = b.dataset.mode), commit(), render())));
  $$("[data-palette]", dlg).forEach((b) => b.addEventListener("click", () => ((a.palette = b.dataset.palette), commit(), render())));
  $$("[data-color]", dlg).forEach((inp) =>
    inp.addEventListener("input", () => {
      a[inp.dataset.color] = inp.value;
      a.palette = "custom";
      commit();
      $(".swatch.custom", dlg).style.setProperty(inp.dataset.color === "primary" ? "--p" : "--q", inp.value);
      $$(".swatch", dlg).forEach((x) => x.classList.toggle("active", x.dataset.palette === "custom"));
      $(".color-pickers", dlg).classList.remove("muted-block");
    }),
  );
  $$("[data-corners]", dlg).forEach((b) => b.addEventListener("click", () => ((a.corners = b.dataset.corners), commit(), render())));
  const sel = $("[data-uilang]", dlg);
  const gen = $("[data-genlocale]", dlg);
  const hint = $("[data-locale-hint]", dlg);
  const refresh = async () => {
    const code = sel.value;
    const ready = await hasLocale(code);
    gen.hidden = ready;
    hint.textContent = isBuiltin(code) ? "" : ready ? t("appearance.generated") : t("appearance.needsGenerate");
    if (ready && code !== currentLocale()) {
      a.uiLang = code;
      commit();
      await actions.onLocale?.(code);
      render();
    }
  };
  sel.addEventListener("change", refresh);
  gen.addEventListener("click", () =>
    busy(gen, async () => {
      await actions.onGenerateLocale(sel.value, (i, n) => (hint.textContent = t("appearance.generating", { i, n })));
      await refresh();
      toast(t("appearance.generatedToast"), "success");
    }),
  );
  refresh();
}

// ---------------- Providers ----------------
function providers() {
  return `
  <div class="provider-list">
    ${s.connections
      .map((c, i) => {
        const type = CONNECTION_TYPES[c.type];
        const status = !type.needsKey ? ["ok", t("prov.noKey")] : c.apiKey ? ["ok", t("prov.ready")] : ["warn", t("prov.needsKey")];
        return `
      <details class="provider" data-i="${i}" ${openCards.has(c.id) ? "open" : ""}>
        <summary>
          <span class="avatar" style="--h:${hue(c.type)}">${esc(c.name.slice(0, 1).toUpperCase())}</span>
          <span class="provider-title"><strong>${esc(c.name)}</strong><small>${c.name === type.label ? "" : `${esc(type.label)} · `}${esc(type.sdk)}</small></span>
          <span class="caps">${type.capabilities.map((cap) => `<span class="cap" data-tip="${esc(t(CAPABILITIES[cap].label))}">${icon(CAPABILITIES[cap].icon, 14)}</span>`).join("")}</span>
          <span class="status ${status[0]}"><i></i>${esc(status[1])}</span>
          ${icon("chevronDown", 18, "chev")}
        </summary>
        <div class="provider-body">
          <p class="field-hint">${esc(t(type.desc))}</p>
          <div class="grid2">
            ${field(t("prov.name"), `<input data-f="name" value="${esc(c.name)}" />`)}
            ${field(t("prov.type"), `<select data-f="type">${Object.entries(CONNECTION_TYPES).map(([k, d]) => `<option value="${k}" ${k === c.type ? "selected" : ""}>${esc(d.label)}</option>`).join("")}</select>`)}
            ${type.needsKey && c.type !== "huggingface" ? field(t("prov.baseUrl"), `<input data-f="baseUrl" value="${esc(c.baseUrl)}" placeholder="${c.type === "sarvam" ? "https://api.sarvam.ai" : "https://…/v1"}" />`, c.type === "sarvam" ? t("prov.baseUrlHint") : "") : ""}
            ${type.needsKey ? field(t("prov.key"), `<div class="secret"><input data-f="apiKey" type="password" autocomplete="off" spellcheck="false" value="${esc(c.apiKey)}" placeholder="••••••••" /><button type="button" class="icon-btn" data-reveal data-tip="${esc(t("prov.show"))}" aria-label="${esc(t("prov.show"))}">${icon("eye", 18)}</button></div>`) : ""}
          </div>
          <div class="row end"><button class="btn ghost danger" data-del="${i}">${icon("trash", 16)}<span>${esc(t("common.remove"))}</span></button></div>
        </div>
      </details>`;
      })
      .join("")}
  </div>
  <button class="btn dashed block" data-add-provider>${icon("plus", 18)}<span>${esc(t("prov.add"))}</span></button>
  <p class="field-hint">${icon("shield", 14)} ${esc(t("prov.privacy"))}</p>`;
}
function bindProviders(dlg) {
  $$("details.provider", dlg).forEach((d) =>
    d.addEventListener("toggle", () => {
      const id = s.connections[d.dataset.i].id;
      d.open ? openCards.add(id) : openCards.delete(id);
    }),
  );
  $$("details.provider [data-f]", dlg).forEach((inp) =>
    inp.addEventListener("change", () => {
      const c = s.connections[inp.closest("details").dataset.i];
      c[inp.dataset.f] = inp.value.trim();
      if (inp.dataset.f === "type") {
        for (const [cap, r] of Object.entries(s.routing)) if (r.connection === c.id && !CONNECTION_TYPES[c.type].capabilities.includes(cap)) r.connection = null;
      }
      commit();
      render();
    }),
  );
  $$("[data-reveal]", dlg).forEach((b) =>
    b.addEventListener("click", () => {
      const inp = b.previousElementSibling;
      inp.type = inp.type === "password" ? "text" : "password";
    }),
  );
  $$("[data-del]", dlg).forEach((b) =>
    b.addEventListener("click", async () => {
      const c = s.connections[b.dataset.del];
      if (!(await confirmAsk({ title: t("prov.removeTitle"), message: t("prov.removeMsg", { name: c.name }), ok: t("common.remove"), danger: true }))) return;
      s.connections.splice(Number(b.dataset.del), 1);
      for (const r of Object.values(s.routing)) if (r.connection === c.id) r.connection = null;
      commit();
      render();
    }),
  );
  const add = $("[data-add-provider]", dlg);
  add.addEventListener("click", () =>
    openMenu(
      add,
      Object.entries(CONNECTION_TYPES).map(([type, d]) => ({
        label: d.label,
        hint: d.sdk,
        action: () => {
          const id = crypto.randomUUID().slice(0, 8);
          s.connections.push({ id, type, name: d.label, apiKey: "", baseUrl: type === "openai-compatible" ? "https://api.openai.com/v1" : "" });
          openCards.add(id);
          commit();
          render();
        },
      })),
    ),
  );
}

// ---------------- Features (routing) ----------------
function features() {
  return `<div class="feature-list">${Object.entries(CAPABILITIES)
    .map(([cap, meta]) => {
      const r = s.routing[cap];
      const type = s.connections.find((c) => c.id === r.connection)?.type;
      const models = modelsFor(type, cap);
      // Closed catalogues always show a model that is in the list, so the dropdown and the app agree.
      const current = r.model && (statusOf(type, cap, r.model) || !["sarvam", "huggingface"].includes(type)) ? r.model : defaultModel(type, cap);
      const modelOptions = models
        .map((m) => `<option value="${esc(m.id)}" ${m.id === current ? "selected" : ""}>${esc(m.id)} — ${esc(t(`model.${m.status}`))}${m.note ? ` · ${esc(m.note)}` : ""}</option>`)
        .join("");
      const customOption = current && !models.some((m) => m.id === current) ? `<option value="${esc(current)}" selected>${esc(current)} — ${esc(t("model.custom"))}</option>` : "";
      const options =
        `<option value="">${esc(t("feat.off"))}</option>` +
        s.connections.filter((c) => CONNECTION_TYPES[c.type].capabilities.includes(cap)).map((c) => `<option value="${c.id}" ${c.id === r.connection ? "selected" : ""}>${esc(c.name)}</option>`).join("");
      return `<div class="feature-row" data-cap="${cap}">
        <div class="feat-icon">${icon(meta.icon, 20)}</div>
        <div class="feat-text"><strong>${esc(t(meta.label))}</strong><small>${esc(t(meta.hint))}</small></div>
        <div class="feat-controls">
          ${field(t("feat.provider"), `<select data-r="connection">${options}</select>`)}
          ${r.connection && type !== "browser" ? field(t("feat.model"), `<select data-r="model">${modelOptions}${customOption}</select>`) : ""}
          ${cap === "tts" && VOICE_HINTS[type] ? field(t("feat.voice"), `<input data-r="voice" list="dl-voice" value="${esc(r.voice || "")}" /><datalist id="dl-voice">${VOICE_HINTS[type].map((v) => `<option value="${v}">`).join("")}</datalist>`) : ""}
        </div>
      </div>`;
    })
    .join("")}</div>`;
}
function bindFeatures(dlg) {
  $$(".feature-row [data-r]", dlg).forEach((inp) =>
    inp.addEventListener("change", () => {
      const cap = inp.closest(".feature-row").dataset.cap;
      const r = s.routing[cap];
      r[inp.dataset.r] = inp.value.trim() || (inp.dataset.r === "connection" ? null : "");
      if (inp.dataset.r === "connection") {
        const type = s.connections.find((c) => c.id === r.connection)?.type;
        r.model = defaultModel(type, cap);
        if (cap === "tts") r.voice = VOICE_HINTS[type]?.[0] || "";
        commit();
        render();
      } else commit();
    }),
  );
}

// ---------------- Reading ----------------
function reading() {
  const r = s.reading;
  const level = ["kid", "simple", "student", "expert"].map((l) => `<button data-level="${l}" class="${r.level === l ? "active" : ""}">${esc(t(`level.${l}`))}</button>`).join("");
  return `
  <section class="group grid2">
    ${field(t("reading.target"), `<select data-read="targetLang">${langOptions(LANGUAGES, r.targetLang)}</select>`, t("reading.targetHint"))}
    ${field(t("reading.source"), `<select data-read="sourceLang">${langOptions([["auto", t("lang.auto")], ...LANGUAGES], r.sourceLang)}</select>`, t("reading.sourceHint"))}
  </section>
  <section class="group"><h4>${esc(t("reading.level"))}</h4><div class="seg">${level}</div></section>
  <section class="group">${swtch("data-read-check=autoContinue", r.autoContinue, t("listen.continue"))}</section>`;
}
function bindReading(dlg) {
  $$("[data-read]", dlg).forEach((sel) => sel.addEventListener("change", () => ((s.reading[sel.dataset.read] = sel.value), commit())));
  $$("[data-level]", dlg).forEach((b) => b.addEventListener("click", () => ((s.reading.level = b.dataset.level), commit(), render())));
  $$("[data-read-check]", dlg).forEach((c) => c.addEventListener("change", () => ((s.reading[c.dataset.readCheck] = c.checked), commit())));
}

// ---------------- Storage & data ----------------
function storage() {
  const g = s.storage.github;
  const d = s.storage.gdrive;
  return `
  <section class="store-card local">
    <header>${icon(isDesktop ? "laptop" : "database", 22)}<div><strong>${esc(t(isDesktop ? "store.desktop" : "store.browser"))}</strong><small>${esc(t("store.alwaysOn"))}</small></div><span class="status ok"><i></i>${esc(t("store.active"))}</span></header>
    <div class="usage"><div class="usage-bar"><span data-usage-bar></span></div><small data-usage>…</small></div>
    <p class="field-hint" data-persist-hint></p>
    <div class="row wrap">
      <button class="btn" data-export>${icon("download", 16)}<span>${esc(t("store.export"))}</span></button>
      <label class="btn">${icon("upload", 16)}<span>${esc(t("store.import"))}</span><input type="file" accept=".json,application/json" data-import hidden /></label>
      <button class="btn ghost" data-persist hidden>${icon("shield", 16)}<span>${esc(t("store.persist"))}</span></button>
      <span class="spacer"></span>
      <button class="btn ghost danger" data-clear>${icon("trash", 16)}<span>${esc(t("store.clear"))}</span></button>
    </div>
  </section>

  <details class="store-card" ${g.repo ? "open" : ""}>
    <summary>${icon("github", 22)}<div><strong>GitHub</strong><small>${esc(g.repo ? `${g.repo}@${g.branch} · ${g.folder}/` : t("store.github.sub"))}</small></div><span class="status ${g.repo && g.token ? "ok" : g.repo ? "warn" : "off"}"><i></i>${esc(g.repo && g.token ? t("store.syncReady") : g.repo ? t("store.readOnly") : t("store.notSet"))}</span>${icon("chevronDown", 18, "chev")}</summary>
    <div class="grid2">
      ${field(t("store.repo"), `<input data-s="github.repo" value="${esc(g.repo)}" placeholder="owner/repo" />`)}
      ${field(t("store.branch"), `<input data-s="github.branch" value="${esc(g.branch)}" />`)}
      ${field(t("store.folder"), `<input data-s="github.folder" value="${esc(g.folder)}" />`, t("store.folderHint"))}
      ${field(t("store.token"), `<div class="secret"><input data-s="github.token" type="password" autocomplete="off" value="${esc(g.token)}" /><button type="button" class="icon-btn" data-reveal aria-label="${esc(t("prov.show"))}">${icon("eye", 18)}</button></div>`, t("store.tokenHint"))}
    </div>
    <div class="row">${swtch('data-s-check="github.uploadPdfs"', g.uploadPdfs, t("store.uploadPdfs"))}<span class="spacer"></span><button class="btn primary" data-sync="github" ${g.repo && g.token ? "" : "disabled"}>${icon("refresh", 16)}<span>${esc(t("store.syncNow"))}</span></button></div>
  </details>

  <details class="store-card" ${d.apiKey || d.clientId ? "open" : ""}>
    <summary>${icon("cloud", 22)}<div><strong>Google Drive</strong><small>${esc(t("store.drive.sub"))}</small></div><span class="status ${d.clientId ? "ok" : d.apiKey ? "warn" : "off"}"><i></i>${esc(d.clientId ? t("store.syncReady") : d.apiKey ? t("store.readOnly") : t("store.notSet"))}</span>${icon("chevronDown", 18, "chev")}</summary>
    <div class="grid2">
      ${field(t("store.apiKey"), `<div class="secret"><input data-s="gdrive.apiKey" type="password" autocomplete="off" value="${esc(d.apiKey)}" /><button type="button" class="icon-btn" data-reveal aria-label="${esc(t("prov.show"))}">${icon("eye", 18)}</button></div>`, t("store.apiKeyHint"))}
      ${field(t("store.clientId"), `<input data-s="gdrive.clientId" value="${esc(d.clientId)}" />`, t("store.clientIdHint"))}
      ${field(t("store.driveFolder"), `<input data-s="gdrive.folderId" value="${esc(d.folderId)}" />`, t("store.driveFolderHint"))}
    </div>
    <div class="row">${swtch('data-s-check="gdrive.uploadPdfs"', d.uploadPdfs, t("store.uploadPdfs"))}<span class="spacer"></span><button class="btn primary" data-sync="gdrive" ${d.clientId ? "" : "disabled"}>${icon("refresh", 16)}<span>${esc(t("store.syncNow"))}</span></button></div>
  </details>`;
}
async function bindStorage(dlg) {
  $$("[data-s]", dlg).forEach((inp) =>
    inp.addEventListener("change", () => {
      const [g, k] = inp.dataset.s.split(".");
      s.storage[g][k] = inp.value.trim();
      commit();
      render();
    }),
  );
  $$("[data-s-check]", dlg).forEach((inp) =>
    inp.addEventListener("change", () => {
      const [g, k] = inp.dataset.sCheck.split(".");
      s.storage[g][k] = inp.checked;
      commit();
    }),
  );
  $$("[data-reveal]", dlg).forEach((b) => b.addEventListener("click", () => {
    const inp = b.previousElementSibling;
    inp.type = inp.type === "password" ? "text" : "password";
  }));
  $$("[data-sync]", dlg).forEach((b) => b.addEventListener("click", () => busy(b, () => actions.onSync(b.dataset.sync))));
  $("[data-export]", dlg).addEventListener("click", (e) => busy(e.currentTarget, actions.onExport));
  $("[data-import]", dlg).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const replace = await confirmAsk({ title: t("store.importTitle"), message: t("store.importMsg"), ok: t("store.importReplace") });
    await busy(null, () => actions.onImport(file, { replace }));
    e.target.value = "";
  });
  $("[data-clear]", dlg).addEventListener("click", async () => {
    if (await confirmAsk({ title: t("store.clear"), message: t("store.clearMsg"), ok: t("store.clear"), danger: true })) await actions.onClear();
  });
  const u = await local.usage();
  const pct = u.quota ? Math.max(1, Math.round((u.used / u.quota) * 100)) : 0;
  $("[data-usage-bar]", dlg).style.width = `${pct}%`;
  $("[data-usage]", dlg).textContent = u.quota ? t("store.usage", { used: formatBytes(u.used), quota: formatBytes(u.quota) }) : u.location || "";
  $("[data-persist-hint]", dlg).textContent = storageKind === "indexeddb" ? t(u.persisted ? "store.persisted" : "store.notPersisted") : "";
  const pb = $("[data-persist]", dlg);
  pb.hidden = storageKind !== "indexeddb" || u.persisted;
  pb.addEventListener("click", async () => {
    toast(t((await local.persist()) ? "store.persisted" : "store.persistDenied"));
    render();
  });
}

// ---------------- About ----------------
function about() {
  return `
  <section class="about">
    <div class="about-logo">${icon("logo", 34)}</div>
    <h3>ReadCraft <small>v0.2</small></h3>
    <p>${esc(t("about.text"))}</p>
    <ul class="checklist">
      <li>${icon("check", 16)}<span>${esc(t("about.p1"))}</span></li>
      <li>${icon("check", 16)}<span>${esc(t("about.p2"))}</span></li>
      <li>${icon("check", 16)}<span>${esc(t("about.p3"))}</span></li>
      <li>${icon("check", 16)}<span>${esc(t("about.p4"))}</span></li>
    </ul>
    <button class="btn ghost danger" data-reset>${icon("refresh", 16)}<span>${esc(t("about.reset"))}</span></button>
  </section>`;
}
function bindAbout(dlg) {
  $("[data-reset]", dlg).addEventListener("click", async () => {
    if (await confirmAsk({ title: t("about.reset"), message: t("about.resetMsg"), ok: t("about.reset"), danger: true })) {
      resetSettings();
      s = structuredClone(getSettings());
      render();
    }
  });
}

const SECTION_RENDER = { appearance, providers, features, reading, storage, about };
const SECTION_BIND = { appearance: bindAppearance, providers: bindProviders, features: bindFeatures, reading: bindReading, storage: bindStorage, about: bindAbout };
