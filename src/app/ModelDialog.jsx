// "Choose another model": opens when a model couldn't do what was asked. It is
// the feature's row from Settings → Features; Try again repeats the action.
import { CAPABILITIES } from "../config.js";
import { isReady } from "../providers/index.js";
import { t } from "../i18n/index.js";
import { openSettings } from "./actions.js";
import { useSettings } from "./hooks.js";
import { Modal } from "./Overlays.jsx";
import { FeatureRow, useFeatureRoute } from "./Settings.jsx";
import { usePuter } from "./Puter.jsx";
import { app, useStore } from "./store.js";
import { Btn, Icon, IconBtn } from "./ui.jsx";

export function ModelDialog() {
  const req = useStore((s) => s.pickModel);
  useSettings();
  usePuter(); // signing in makes Try again available
  const [s, setR] = useFeatureRoute();
  const close = () => app.set({ pickModel: null });
  const cap = req?.capability || "chat";
  return (
    <Modal open={Boolean(req)} onClose={close} className="modal model-dialog" id="model-dialog" labelledBy="model-dialog-title">
      <header className="modal-head">
        <div>
          <h2 id="model-dialog-title">{t(req?.error ? "mdl.title" : "mdl.choose")}</h2>
          <p className="field-hint">{t(req?.error ? "mdl.why" : `cap.${cap}.hint`)}</p>
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>
      <div className="modal-body">
        {req?.error && (
          <p className="model-reason" id="model-reason">
            <Icon name="alert" size={16} />
            <span>{req.error}</span>
          </p>
        )}
        {req && <FeatureRow cap={cap} meta={CAPABILITIES[cap]} s={s} setR={(patch) => setR(cap, patch)} onProviders={() => (close(), openSettings("providers"))} />}
      </div>
      <footer className="modal-foot">
        <span className="spacer" />
        <Btn className="ghost" label={t("common.cancel")} onClick={close} />
        <Btn className="primary" id="model-retry" icon={req?.retry ? "refresh" : "check"} iconSize={16} label={t(req?.retry ? "mdl.retry" : "cai.done")} disabled={!isReady(cap)} onClick={() => (close(), req.retry?.())} />
      </footer>
    </Modal>
  );
}
