// "Connect AI": shown when an AI action is used before an AI provider is ready
// (setup can be finished or skipped without one). It is setup's AI step in a
// dialog; once the provider can run, Continue does what was asked.
import { isReady } from "../providers/index.js";
import { t } from "../i18n/index.js";
import { useSettings } from "./hooks.js";
import { Modal } from "./Overlays.jsx";
import { AiStep } from "./Onboarding.jsx";
import { app, useStore } from "./store.js";
import { openSettings } from "./actions.js";
import { Btn, Icon, IconBtn } from "./ui.jsx";

export function ConnectAiDialog() {
  const req = useStore((s) => s.connectAi);
  useSettings(); // re-render as the key is typed
  const close = () => app.set({ connectAi: null });
  const cap = req?.capability || "chat";
  const ready = req && isReady(cap);
  const go = () => {
    const retry = req.retry;
    close();
    retry?.();
  };
  return (
    <Modal open={Boolean(req)} onClose={close} className="modal connect-ai" id="connect-ai" labelledBy="connect-ai-title">
      <header className="modal-head">
        <span className="vault-icon">
          <Icon name="sparkles" size={22} />
        </span>
        <div>
          <h2 id="connect-ai-title">{t("cai.title")}</h2>
          <p className="field-hint">{t(`cai.why.${cap}`)}</p>
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>
      <div className="modal-body">{req && <AiStep connect />}</div>
      <footer className="modal-foot">
        <button type="button" className="btn ghost sm" id="connect-ai-more" onClick={() => (close(), openSettings("providers"))}>
          {t("cai.more")}
        </button>
        <span className="spacer" />
        <Btn className="primary" id="connect-ai-go" icon={ready ? "check" : undefined} iconSize={16} label={t(ready ? (req?.retry ? "cai.go" : "cai.done") : "cai.needKey")} disabled={!ready} onClick={go} />
      </footer>
    </Modal>
  );
}
