// Passphrase protection screens: the lock screen on start, the dialog that
// sets, changes or removes the passphrase, and the offer to set one when a
// key or the first book is added. The work is in storage/vault.js.
import { useEffect, useId, useState } from "react";
import { t } from "../i18n/index.js";
import { changePassphrase, eraseLocked, isProtected, protect, strength, suggestPassphrase, unlock, unprotect } from "../storage/vault.js";
import { Modal } from "./Overlays.jsx";
import { app, toast, useStore } from "./store.js";
import { neverOfferProtect, openVault } from "./actions.js";
import { Btn, Icon, IconBtn } from "./ui.jsx";


function PassField({ id, label, value, onChange, show, autoFocus, autoComplete = "new-password" }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} autoFocus={autoFocus} spellCheck={false} autoCapitalize="off" />
    </label>
  );
}

function Strength({ pass }) {
  const bits = strength(pass);
  if (!pass) return null;
  const level = bits < 40 ? "weak" : bits < 60 ? "ok" : "strong";
  return (
    <p className={`pass-strength ${level}`} id="pass-strength">
      <span style={{ "--w": `${Math.min(100, (bits / 80) * 100)}%` }} />
      {t(`vault.${level}`)}
    </p>
  );
}

// New passphrase + repeat, with "Suggest one".
function NewPass({ pass, setPass, again, setAgain, show, setShow }) {
  const suggest = () => {
    const p = suggestPassphrase();
    setPass(p);
    setAgain(p);
    setShow(true);
    navigator.clipboard?.writeText(p).then(() => toast(t("vault.copied"), "success"), () => {});
  };
  return (
    <>
      <div className="pass-row">
        <PassField id="vault-pass" label={t("vault.new")} value={pass} onChange={setPass} show={show} autoFocus />
        <IconBtn icon={show ? "eyeOff" : "eye"} tip={t(show ? "vault.hide" : "vault.show")} onClick={() => setShow(!show)} />
      </div>
      <Strength pass={pass} />
      <PassField id="vault-again" label={t("vault.again")} value={again} onChange={setAgain} show={show} />
      <button type="button" className="btn ghost sm suggest" id="vault-suggest" onClick={suggest}>
        <Icon name="sparkles" size={14} />
        {t("vault.suggest")}
      </button>
    </>
  );
}

// The form used in the dialog and as an onboarding step. onDone(true) when set.
export function ProtectForm({ onDone, compact = false }) {
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(null);
  const ok = pass.length >= 8 && pass === again && saved && !busy;
  const submit = async (e) => {
    e?.preventDefault();
    if (!ok) return;
    setBusy(t("vault.working"));
    try {
      await protect(pass, (i, n) => n > 3 && setBusy(t("vault.progress", { i, n })));
      toast(t("vault.on"), "success");
      onDone?.(true);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <form className={`vault-form${compact ? " compact" : ""}`} id="vault-form" onSubmit={submit}>
      <NewPass {...{ pass, setPass, again, setAgain, show, setShow }} />
      {pass && again && pass !== again && <p className="field-error">{t("vault.mismatch")}</p>}
      {pass && pass.length < 8 && <p className="field-hint">{t("vault.min")}</p>}
      <div className="vault-warn">
        <Icon name="alert" size={16} />
        <span>{t("vault.warn")}</span>
      </div>
      <label className="check">
        <input type="checkbox" id="vault-saved" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>{t("vault.saved")}</span>
      </label>
      <Btn type="submit" className="primary block" id="vault-on" icon="lock" iconSize={16} label={busy || t("vault.turnOn")} loading={Boolean(busy)} disabled={!ok} />
    </form>
  );
}

function ChangeForm({ onDone }) {
  const [old, setOld] = useState("");
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(null);
  const [wrong, setWrong] = useState(false);
  const ok = old && pass.length >= 8 && pass === again && !busy;
  const submit = async (e) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(t("vault.working"));
    const done = await changePassphrase(old, pass, (i, n) => n > 3 && setBusy(t("vault.progress", { i, n }))).finally(() => setBusy(null));
    if (!done) return setWrong(true);
    toast(t("vault.changed"), "success");
    onDone();
  };
  return (
    <form className="vault-form" id="vault-change" onSubmit={submit}>
      <PassField id="vault-old" label={t("vault.current")} value={old} onChange={(v) => (setOld(v), setWrong(false))} show={show} autoFocus autoComplete="current-password" />
      {wrong && <p className="field-error">{t("vault.wrong")}</p>}
      <NewPass {...{ pass, setPass, again, setAgain, show, setShow }} />
      {pass && again && pass !== again && <p className="field-error">{t("vault.mismatch")}</p>}
      <Btn type="submit" className="primary block" label={busy || t("vault.change")} loading={Boolean(busy)} disabled={!ok} />
    </form>
  );
}

function RemoveForm({ onDone }) {
  const [old, setOld] = useState("");
  const [busy, setBusy] = useState(null);
  const [wrong, setWrong] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!old || busy) return;
    setBusy(t("vault.working"));
    const done = await unprotect(old, (i, n) => n > 3 && setBusy(t("vault.progress", { i, n }))).finally(() => setBusy(null));
    if (!done) return setWrong(true);
    toast(t("vault.off"), "success");
    onDone();
  };
  return (
    <form className="vault-form" id="vault-remove" onSubmit={submit}>
      <p className="field-hint">{t("vault.removeHint")}</p>
      <PassField id="vault-old" label={t("vault.current")} value={old} onChange={(v) => (setOld(v), setWrong(false))} autoFocus autoComplete="current-password" />
      {wrong && <p className="field-error">{t("vault.wrong")}</p>}
      <Btn type="submit" className="danger block" label={busy || t("vault.turnOff")} loading={Boolean(busy)} disabled={!old || Boolean(busy)} />
    </form>
  );
}

export function VaultDialog() {
  const v = useStore((s) => s.vault);
  const close = () => app.set({ vault: null });
  const mode = v?.mode;
  return (
    <Modal open={Boolean(v)} onClose={close} className="modal vault-dialog" id="vault-dialog" labelledBy="vault-title">
      <header className="modal-head">
        <span className="vault-icon">
          <Icon name="lock" size={22} />
        </span>
        <div>
          <h2 id="vault-title">{t(mode === "change" ? "vault.changeTitle" : mode === "remove" ? "vault.removeTitle" : "vault.title")}</h2>
          {mode === "setup" && <p className="field-hint">{t(v.reason === "key" ? "vault.whyKey" : v.reason === "book" ? "vault.whyBook" : "vault.lead")}</p>}
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>
      <div className="modal-body">
        {mode === "setup" && <ProtectForm onDone={close} />}
        {mode === "change" && <ChangeForm onDone={close} />}
        {mode === "remove" && <RemoveForm onDone={close} />}
        {mode === "setup" && <p className="field-hint vault-note">{t("vault.note")}</p>}
      </div>
      {mode === "setup" && v.reason && (
        <footer className="modal-foot">
          <button type="button" className="btn ghost sm" id="vault-never" onClick={() => (neverOfferProtect(), close())}>
            {t("vault.never")}
          </button>
          <span className="spacer" />
          <Btn id="vault-later" label={t("vault.later")} onClick={close} />
        </footer>
      )}
    </Modal>
  );
}

// Shown instead of the app until the passphrase is entered.
export function LockScreen({ onUnlocked }) {
  const [pass, setPass] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [erasing, setErasing] = useState(false);
  const id = useId();
  useEffect(() => {
    document.title = `${t("vault.locked")} · ReadCraft`;
  }, []);
  const submit = async (e) => {
    e.preventDefault();
    if (!pass || busy) return;
    setBusy(true);
    const ok = await unlock(pass).catch(() => false);
    setBusy(false);
    if (!ok) return setWrong(true), setPass("");
    onUnlocked();
  };
  // (the app's own dialogs aren't there yet: confirm on this card)
  const erase = async () => {
    await eraseLocked();
    location.reload();
  };
  return (
    <main className="lock-screen" id="lock-screen">
      <form className="lock-card" onSubmit={submit}>
        <span className="lock-logo">
          <Icon name="logo" size={30} />
        </span>
        <h1>{t("vault.locked")}</h1>
        <p>{t("vault.lockedLead")}</p>
        <div className="pass-row">
          <label className="field">
            <span className="field-label" id={id}>
              {t("vault.passphrase")}
            </span>
            <input id="unlock-pass" aria-labelledby={id} type={show ? "text" : "password"} value={pass} autoFocus autoComplete="current-password" spellCheck={false} autoCapitalize="off" onChange={(e) => (setPass(e.target.value), setWrong(false))} />
          </label>
          <IconBtn icon={show ? "eyeOff" : "eye"} tip={t(show ? "vault.hide" : "vault.show")} onClick={() => setShow(!show)} />
        </div>
        {wrong && (
          <p className="field-error" id="unlock-wrong" role="alert">
            {t("vault.wrong")}
          </p>
        )}
        <Btn type="submit" className="primary block" id="unlock-btn" icon="unlock" iconSize={16} label={t("vault.unlock")} loading={busy} disabled={!pass} />
        {erasing ? (
          <div className="vault-warn lock-erase" role="alertdialog" aria-labelledby="erase-title">
            <Icon name="alert" size={16} />
            <div>
              <strong id="erase-title">{t("vault.forgotTitle")}</strong>
              <p>{t("vault.forgotMsg")}</p>
              <div className="row wrap">
                <button type="button" className="btn danger sm" id="unlock-erase" onClick={erase}>
                  {t("vault.erase")}
                </button>
                <button type="button" className="btn ghost sm" onClick={() => setErasing(false)}>
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <button type="button" className="btn ghost sm" id="unlock-forgot" onClick={() => setErasing(true)}>
            {t("vault.forgot")}
          </button>
        )}
      </form>
    </main>
  );
}

// Settings → Privacy
export function PrivacySection() {
  const [, setTick] = useState(0);
  const v = useStore((s) => s.vault);
  useEffect(() => setTick((x) => x + 1), [v]);
  const on = isProtected();
  return (
    <section className="privacy">
      <div className={`privacy-status ${on ? "on" : "off"}`} id="privacy-status">
        <Icon name={on ? "lock" : "unlock"} size={20} />
        <div>
          <strong>{t(on ? "vault.statusOn" : "vault.statusOff")}</strong>
          <small>{t(on ? "vault.statusOnHint" : "vault.statusOffHint")}</small>
        </div>
      </div>
      {on ? (
        <div className="row wrap">
          <Btn id="vault-change-btn" icon="key" iconSize={16} label={t("vault.change")} onClick={() => openVault("change")} />
          <Btn id="vault-lock-btn" icon="lock" iconSize={16} label={t("vault.lockNow")} onClick={() => location.reload()} />
          <Btn className="ghost danger" id="vault-remove-btn" label={t("vault.turnOff")} onClick={() => openVault("remove")} />
        </div>
      ) : (
        <Btn className="primary" id="vault-setup-btn" icon="lock" iconSize={16} label={t("vault.turnOn")} onClick={() => openVault("setup")} />
      )}
      <ul className="checklist">
        {["vault.p1", "vault.p2", "vault.p3", "vault.p4"].map((k) => (
          <li key={k}>
            <Icon name="check" size={16} />
            <span>{t(k)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
