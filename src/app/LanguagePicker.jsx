// The app's own language: English and Hindi are built in; every other language
// is translated once (by the browser on this device when it can, else by the AI
// model) and kept on this device. Used in Settings and in first-run setup.
import { useEffect, useState } from "react";
import { getSettings, saveSettings } from "../config.js";
import { UI_LANGS, browserTranslator, currentLocale, generateLocale, hasLocale, isBuiltin, missingStrings, setLocale, t } from "../i18n/index.js";
import { ai, isReady } from "../providers/index.js";
import { app, toast } from "./store.js";
import { Btn } from "./ui.jsx";

const keep = (code) => {
  const s = structuredClone(getSettings());
  s.appearance.uiLang = code;
  saveSettings(s);
};

export function LanguagePicker({ id = "ui-lang" }) {
  const [lang, setLang] = useState(currentLocale());
  // what choosing `lang` needs: null (ready) | { engine: "browser"|"ai"|"none", missing, partial }
  const [need, setNeed] = useState(null);
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const ready = await hasLocale(lang);
      const missing = await missingStrings(lang);
      if (ready && lang !== currentLocale()) keep(lang), await setLocale(lang);
      if (!live) return;
      if (isBuiltin(lang) || (ready && !missing)) return setNeed(null);
      const browser = await browserTranslator(lang);
      if (live) setNeed({ engine: browser ? "browser" : isReady("chat") ? "ai" : "none", missing, partial: ready });
    })();
    return () => {
      live = false;
    };
  }, [lang]);

  const translate = async () => {
    setProgress({ i: 0, n: need.missing });
    try {
      await generateLocale(lang, need.engine === "ai" ? (m, o) => ai.chat(m, o) : null, (i, n, dl) => setProgress({ i, n, dl }));
      keep(lang);
      await setLocale(lang);
      setNeed(null);
      toast(t("appearance.generatedToast"), "success");
    } catch (e) {
      toast(e.message === "no-engine" ? t("lang.noEngine") : e.message, "error");
    } finally {
      setProgress(null);
    }
  };

  const groups = [
    ["in", "lang.indian"],
    ["world", "lang.world"],
  ];
  return (
    <div className="lang-picker">
      <select id={id} data-uilang className="grow" value={lang} aria-label={t("appearance.language")} onChange={(e) => setLang(e.target.value)}>
        {groups.map(([g, label]) => (
          <optgroup key={g} label={t(label)}>
            {UI_LANGS.filter((l) => l[3] === g).map(([c, native, english]) => (
              <option key={c} value={c}>
                {native === english ? native : `${native} · ${english}`}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {need && (
        <div className="lang-need" id="lang-need">
          <p className="field-hint">
            {need.partial ? t("lang.newStrings", { n: need.missing }) : t(`lang.how.${need.engine}`)}
            {progress && ` ${progress.dl != null && progress.i === 0 ? t("lang.downloading", { pct: progress.dl }) : t("appearance.generating", { i: progress.i, n: progress.n })}`}
          </p>
          {need.engine === "none" ? (
            <Btn className="sm" id="lang-connect" icon="sparkles" iconSize={16} label={t("cai.pill")} onClick={() => app.set({ connectAi: { capability: "chat", retry: () => setLang((l) => (setNeed(null), l)) } })} />
          ) : (
            <Btn className="primary sm" id="lang-translate" icon="languages" iconSize={16} label={t("lang.translate")} loading={Boolean(progress)} onClick={translate} />
          )}
        </div>
      )}
    </div>
  );
}
