// Settings dialog: connections (providers + keys), routing (which connection
// serves which capability), and storage (GitHub / Google Drive).
import { CAPABILITIES, CONNECTION_TYPES, getSettings, resetSettings, saveSettings } from "../config.js";
import { SARVAM_CHAT_MODELS, SARVAM_TRANSLATE_MODELS, SARVAM_TTS_MODELS, SARVAM_VOICES } from "../providers/sarvam.js";
import { $, $$, esc, toast } from "./dom.js";

const MODEL_HINTS = {
  sarvam: { chat: SARVAM_CHAT_MODELS, translate: SARVAM_TRANSLATE_MODELS, tts: SARVAM_TTS_MODELS },
  "openai-compatible": {
    chat: ["openai/gpt-4o-mini", "gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct", "llama3.2"],
    translate: ["openai/gpt-4o-mini", "gpt-4o-mini"],
    tts: ["gpt-4o-mini-tts", "tts-1"],
    image: ["gpt-image-1", "dall-e-3"],
  },
  huggingface: { image: ["black-forest-labs/FLUX.1-schnell", "stabilityai/stable-diffusion-xl-base-1.0"] },
  browser: { tts: [] },
};
const VOICE_HINTS = { sarvam: SARVAM_VOICES, "openai-compatible": ["alloy", "nova", "shimmer", "echo", "onyx", "fable"] };

export function openSettings() {
  const dlg = $("#settings");
  const s = structuredClone(getSettings());
  render(dlg, s);
  dlg.showModal();
}

function render(dlg, s) {
  const connOpts = (cap, selected) =>
    `<option value="">— none —</option>` +
    s.connections
      .filter((c) => CONNECTION_TYPES[c.type].capabilities.includes(cap))
      .map((c) => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${esc(c.name)}</option>`)
      .join("");

  dlg.innerHTML = `
  <form method="dialog" class="settings">
    <header><h2>Settings</h2><button value="cancel" class="icon" aria-label="Close">✕</button></header>
    <p class="muted">Keys are stored only in this browser (localStorage) and are sent only to the provider they belong to.</p>

    <h3>Connections</h3>
    <div class="conns">
      ${s.connections
        .map(
          (c, i) => `
        <fieldset class="conn" data-i="${i}">
          <div class="row">
            <input data-f="name" value="${esc(c.name)}" placeholder="Name" />
            <select data-f="type">${Object.entries(CONNECTION_TYPES).map(([t, d]) => `<option value="${t}" ${t === c.type ? "selected" : ""}>${esc(d.label)}</option>`).join("")}</select>
            <button type="button" class="icon danger" data-del="${i}" title="Remove">🗑</button>
          </div>
          ${c.type === "browser" ? "" : `<div class="row">
            <input data-f="baseUrl" value="${esc(c.baseUrl)}" placeholder="${c.type === "sarvam" ? "Base URL (optional, default https://api.sarvam.ai)" : "Base URL"}" />
            <input data-f="apiKey" type="password" autocomplete="off" value="${esc(c.apiKey)}" placeholder="API key" />
          </div>`}
        </fieldset>`,
        )
        .join("")}
    </div>
    <button type="button" id="add-conn">+ Add connection</button>

    <h3>Routing</h3>
    <p class="muted">Choose which connection serves each feature. Switch any feature to another provider at any time.</p>
    <table class="routing">
      ${Object.entries(CAPABILITIES)
        .map(([cap, label]) => {
          const r = s.routing[cap];
          const type = s.connections.find((c) => c.id === r.connection)?.type;
          const hints = MODEL_HINTS[type]?.[cap] || [];
          return `<tr data-cap="${cap}">
            <th>${label}</th>
            <td><select data-r="connection">${connOpts(cap, r.connection)}</select></td>
            <td>${type === "browser" ? "" : `<input data-r="model" list="dl-${cap}" value="${esc(r.model || "")}" placeholder="model" /><datalist id="dl-${cap}">${hints.map((m) => `<option value="${m}">`).join("")}</datalist>`}</td>
            <td>${cap === "tts" && VOICE_HINTS[type] ? `<input data-r="voice" list="dl-voice" value="${esc(r.voice || "")}" placeholder="voice" /><datalist id="dl-voice">${VOICE_HINTS[type].map((v) => `<option value="${v}">`).join("")}</datalist>` : ""}</td>
          </tr>`;
        })
        .join("")}
    </table>

    <h3>Storage</h3>
    <div class="grid2">
      <label>GitHub repo <input data-s="github.repo" value="${esc(s.storage.github.repo)}" placeholder="owner/repo" /></label>
      <label>Branch <input data-s="github.branch" value="${esc(s.storage.github.branch)}" /></label>
      <label>Folder for ReadCraft data <input data-s="github.folder" value="${esc(s.storage.github.folder)}" /></label>
      <label>GitHub token (only to save) <input type="password" autocomplete="off" data-s="github.token" value="${esc(s.storage.github.token)}" placeholder="fine-grained, Contents: read/write" /></label>
      <label>Google API key (open public Drive links) <input type="password" autocomplete="off" data-s="gdrive.apiKey" value="${esc(s.storage.gdrive.apiKey)}" /></label>
      <label>Google OAuth client ID (save to Drive) <input data-s="gdrive.clientId" value="${esc(s.storage.gdrive.clientId)}" /></label>
      <label>Drive folder link/ID <input data-s="gdrive.folderId" value="${esc(s.storage.gdrive.folderId)}" /></label>
    </div>

    <footer>
      <button type="button" id="reset" class="ghost danger">Reset all</button>
      <span class="spacer"></span>
      <button value="cancel" class="ghost">Cancel</button>
      <button type="button" id="save" class="primary">Save</button>
    </footer>
  </form>`;

  const collect = () => {
    $$(".conn", dlg).forEach((fs) => {
      const c = s.connections[fs.dataset.i];
      $$("[data-f]", fs).forEach((inp) => (c[inp.dataset.f] = inp.value.trim()));
    });
    $$(".routing tr", dlg).forEach((tr) => {
      const r = s.routing[tr.dataset.cap];
      $$("[data-r]", tr).forEach((inp) => (r[inp.dataset.r] = inp.value.trim() || (inp.dataset.r === "connection" ? null : "")));
    });
    $$("[data-s]", dlg).forEach((inp) => {
      const [group, key] = inp.dataset.s.split(".");
      s.storage[group][key] = inp.value.trim();
    });
  };

  // Re-render on structural changes so dependent fields (models, voices) update.
  dlg.querySelectorAll("[data-f=type], [data-r=connection]").forEach((el) =>
    el.addEventListener("change", () => {
      collect();
      if (el.dataset.r === "connection") {
        const cap = el.closest("tr").dataset.cap;
        const type = s.connections.find((c) => c.id === s.routing[cap].connection)?.type;
        s.routing[cap].model = MODEL_HINTS[type]?.[cap]?.[0] || "";
        if (cap === "tts") s.routing.tts.voice = VOICE_HINTS[type]?.[0] || "";
      }
      render(dlg, s);
    }),
  );
  $$("[data-del]", dlg).forEach((b) =>
    b.addEventListener("click", () => {
      collect();
      const [removed] = s.connections.splice(Number(b.dataset.del), 1);
      for (const r of Object.values(s.routing)) if (r.connection === removed.id) r.connection = null;
      render(dlg, s);
    }),
  );
  $("#add-conn", dlg).addEventListener("click", () => {
    collect();
    s.connections.push({ id: crypto.randomUUID().slice(0, 8), type: "openai-compatible", name: "New provider", apiKey: "", baseUrl: "" });
    render(dlg, s);
  });
  $("#save", dlg).addEventListener("click", () => {
    collect();
    saveSettings(s);
    dlg.close();
    toast("Settings saved");
  });
  $("#reset", dlg).addEventListener("click", () => {
    if (confirm("Reset all settings and keys in this browser?")) {
      resetSettings();
      dlg.close();
      toast("Settings reset");
    }
  });
}
