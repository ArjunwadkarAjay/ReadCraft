// Signing in to Puter (free story pictures, see providers/puter.js).
import { useEffect, useSyncExternalStore } from "react";
import { t } from "../i18n/index.js";
import { PUTER_EVENT, loadPuter, puterSignIn, puterSignOut, puterSignedIn } from "../providers/puter.js";
import { useBusy } from "./hooks.js";
import { toast } from "./store.js";
import { Btn, Icon } from "./ui.jsx";

const subscribe = (fn) => {
  addEventListener(PUTER_EVENT, fn);
  return () => removeEventListener(PUTER_EVENT, fn);
};
export const usePuter = () => useSyncExternalStore(subscribe, puterSignedIn);

export function PuterSignIn({ onDone }) {
  const signedIn = usePuter();
  const [loading, run] = useBusy();
  // Ready before the click: a browser only allows the window right after it.
  useEffect(() => {
    if (!signedIn) loadPuter().catch(() => {});
  }, [signedIn]);
  const signIn = () =>
    run(async () => {
      try {
        if (await puterSignIn()) onDone?.();
      } catch (e) {
        toast(e.message, "error");
      }
    });
  return (
    <div className="puter-box">
      <p>{signedIn ? <><Icon name="check" size={15} /> {t("puter.signedIn")}</> : t("puter.why")}</p>
      {signedIn ? (
        <Btn className="ghost sm" id="puter-out" label={t("puter.signOut")} onClick={() => puterSignOut()} />
      ) : (
        <Btn className="primary sm" id="puter-in" icon="link" iconSize={15} label={t("puter.signIn")} loading={loading} onClick={signIn} />
      )}
    </div>
  );
}
