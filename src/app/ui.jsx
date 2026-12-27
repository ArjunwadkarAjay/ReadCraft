// Small shared components. Text is always rendered by React (escaped); the only
// raw HTML is the output of md(), which escapes its input first.
import { MAX_PANELS, panelCount } from "../features/story.js";
import { pickModel } from "./models.js";
import { forwardRef, useEffect, useState } from "react";
import { P } from "../ui/icons.js";
import { md as mdHtml, hue } from "../ui/dom.js";
import { t } from "../i18n/index.js";
import { INDIAN_LANGUAGES, WORLD_LANGUAGES } from "../config.js";
import { displayLang } from "./actions.js";

// <option>s for a language <select>, grouped: Indian languages, then others.
export const LangOptions = ({ auto = false, none = "" }) => (
  <>
    {none && <option value="">{none}</option>}
    {auto && <option value="auto">{displayLang("auto")}</option>}
    {[["lang.indian", INDIAN_LANGUAGES], ["lang.world", WORLD_LANGUAGES]].map(([label, list]) => (
      <optgroup key={label} label={t(label)}>
        {list.map(([c]) => (
          <option key={c} value={c}>
            {displayLang(c)}
          </option>
        ))}
      </optgroup>
    ))}
  </>
);

export function Icon({ name, size = 20, className = "" }) {
  return (
    <svg className={`i ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[name] || "" }} />
  );
}

// Icon-only button: the tooltip text is also its accessible name.
export const IconBtn = forwardRef(function IconBtn({ icon, size = 20, tip, tipPos, tipAlign, className = "", loading, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={`icon-btn ${className}${loading ? " is-loading" : ""}`}
      data-tip={tip}
      data-tip-pos={tipPos}
      data-tip-align={tipAlign}
      aria-label={tip}
      disabled={loading || rest.disabled}
      {...rest}
    >
      <Icon name={icon} size={size} />
      {children}
    </button>
  );
});

export function Btn({ icon, iconSize = 18, label, className = "", loading, children, type = "button", ...rest }) {
  return (
    <button type={type} className={`btn ${className}${loading ? " is-loading" : ""}`} disabled={loading || rest.disabled} {...rest}>
      {icon && <Icon name={icon} size={iconSize} />}
      {label != null && <span>{label}</span>}
      {children}
    </button>
  );
}

export const Markdown = ({ text, className = "prose", ...rest }) => <div className={className} {...rest} dangerouslySetInnerHTML={{ __html: mdHtml(text || "") }} />;

export const Skeleton = ({ lines = 4 }) => (
  <div className="skeleton">
    {Array.from({ length: lines }, (_, i) => (
      <span key={i} style={{ width: `${i === lines - 1 ? 55 : 85 + ((i * 7) % 15)}%` }} />
    ))}
  </div>
);

// fix: { capability, retry } when another model could do it (see models.js).
export function ErrorBox({ message, onFix, fix }) {
  const fixable = !fix && /Settings|key|token/i.test(message);
  return (
    <div className="error-box" role="alert">
      <Icon name="alert" size={18} />
      <div>
        <p>{message}</p>
        {fixable && onFix && <Btn className="sm" icon="key" iconSize={14} label={t("err.openSettings")} onClick={onFix} />}
        {fix && <Btn className="sm" data-act="pick-model" icon="sparkles" iconSize={14} label={t("mdl.pick")} onClick={() => pickModel(fix.capability, { error: message, retry: fix.retry })} />}
      </div>
    </div>
  );
}

export function Cover({ title, small, thumb }) {
  if (thumb)
    return (
      <div className={`cover page${small ? " small" : ""}`}>
        <img src={thumb} alt="" decoding="async" draggable={false} />
      </div>
    );
  const initials = title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "").split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();
  return (
    <div className={`cover${small ? " small" : ""}`} style={{ "--h": hue(title) }}>
      <span>{initials || "?"}</span>
    </div>
  );
}

export function Switch({ checked, onChange, label }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span>{label}</span>
    </label>
  );
}

export const Field = ({ label, hint, children }) => (
  <label className="field">
    <span className="field-label">{label}</span>
    {children}
    {hint && <small className="field-hint">{hint}</small>}
  </label>
);

export function Empty({ icon, size = 28, children, className = "" }) {
  return (
    <div className={`empty ${className}`}>
      <div className="empty-orb">
        <Icon name={icon} size={size} />
      </div>
      {children}
    </div>
  );
}

// How many panels a story has: any number, by the buttons or typed.
export function PanelCount({ id, value, onChange }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  const set = (v) => {
    const n = panelCount(v);
    setText(String(n));
    onChange(n);
  };
  return (
    <span className="stepper" id={id}>
      <IconBtn className="sm" icon="minus" size={16} tip={t("story.fewer")} disabled={value <= 1} onClick={() => set(value - 1)} />
      <input type="number" min="1" max={MAX_PANELS} inputMode="numeric" aria-label={t("story.panels")} value={text} onChange={(e) => (setText(e.target.value), Number(e.target.value) >= 1 && onChange(panelCount(e.target.value)))} onBlur={(e) => set(e.target.value)} />
      <IconBtn className="sm" icon="plus" size={16} tip={t("story.more")} disabled={value >= MAX_PANELS} onClick={() => set(value + 1)} />
    </span>
  );
}
