// Settings → Storage: connect Google Drive or GitHub by signing in.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getSettings, oauthConfig, saveSettings } from "../config.js";
import { t } from "../i18n/index.js";
import { isDesktop } from "../platform.js";
import { githubTokenUrl } from "../storage/auth.js";
import { listWritableRepos } from "../storage/remote/github.js";
import { githubToken } from "../storage/auth.js";
import { syncState } from "../storage/sync.js";
import { syncTo } from "./actions.js";
import * as C from "./connect.js";
import { useBusy, useSettings } from "./hooks.js";
import { Modal } from "./Overlays.jsx";
import { busy, confirmAsk } from "./store.js";
import { Btn, Field, Icon, IconBtn, Switch } from "./ui.jsx";

export const useSync = () => useSyncExternalStore(syncState.subscribe, syncState.get);
const quiet = (p) => p.catch(() => {});

export function ago(ts) {
  if (!ts) return "";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return t("time.now");
  if (s < 3600) return t("time.min", { n: Math.round(s / 60) });
  return t("time.hour", { n: Math.round(s / 3600) });
}

// One line saying how saving is going.
export function syncLine(sync) {
  if (sync.status === "syncing") return t("sync.saving");
  if (sync.status === "signin") return t("sync.signin");
  if (sync.status === "offline") return t("sync.offline");
  if (sync.status === "error") return t("sync.error", { message: sync.message });
  if (sync.pending) return t("sync.pending");
  return sync.lastSync ? t("sync.saved", { when: ago(sync.lastSync) }) : t("sync.ready");
}

function Account({ photo, name, sub }) {
  return (
    <div className="account">
      {photo ? <img src={photo} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{(name || "?").slice(0, 1).toUpperCase()}</span>}
      <div>
        <strong>{name}</strong>
        <small>{sub}</small>
      </div>
    </div>
  );
}

function SyncStatus({ onReconnect }) {
  const sync = useSync();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const cls = { syncing: "busy", signin: "warn", error: "err", offline: "warn" }[sync.status] || "ok";
  return (
    <p className={`sync-line ${cls}`} id="sync-line" role="status">
      <i />
      <span>{syncLine(sync)}</span>
      {sync.status === "signin" && <Btn className="sm primary" label={t("sync.reconnect")} onClick={onReconnect} />}
    </p>
  );
}

function DriveCard({ active }) {
  const s = useSettings();
  const g = s.storage.gdrive;
  const setup = C.setupState();
  const [loading, run] = useBusy();
  const connect = () => quiet(run(() => busy(C.connectDrive)));
  return (
    <section className={`store-card conn${active ? " active" : ""}`} id="conn-gdrive">
      <header>
        <span className="conn-logo drive">
          <Icon name="cloud" size={22} />
        </span>
        <div>
          <strong>Google Drive</strong>
          <small>{active ? `${g.parentName || "My Drive"} › ${g.rootName}` : t("conn.drive.sub")}</small>
        </div>
        {active && (
          <span className="status ok">
            <i />
            {t("conn.connectedShort")}
          </span>
        )}
      </header>
      {active ? (
        <>
          {g.account && <Account photo={g.account.photo} name={g.account.name} sub={g.account.email} />}
          <SyncStatus onReconnect={connect} />
          <div className="row wrap">
            <Btn className="primary" data-sync icon="refresh" iconSize={16} label={t("store.syncNow")} loading={loading} onClick={() => quiet(run(() => busy(syncTo)))} />
            <Btn icon="link" iconSize={16} label={t("conn.openDrive")} onClick={() => window.open(`https://drive.google.com/drive/folders/${g.rootId}`, "_blank", "noopener")} />
            {setup.picker && <Btn className="ghost" icon="folder" iconSize={16} label={t("conn.changeLocation")} onClick={() => quiet(busy(C.changeDriveLocation))} />}
            <span className="spacer" />
            <Disconnect />
          </div>
          <p className="field-hint">{t("conn.drive.scope")}</p>
        </>
      ) : (
        <>
          <ul className="conn-points">
            <li>{t("conn.drive.p1")}</li>
            <li>{t("conn.drive.p2")}</li>
          </ul>
          <div className="row wrap">
            <Btn className="primary" id="connect-gdrive" icon="cloud" iconSize={16} label={t("conn.drive.signin")} disabled={!setup.google} loading={loading} onClick={connect} />
            {!setup.google && <small className="field-hint">{t("conn.notSetUp")}</small>}
          </div>
        </>
      )}
    </section>
  );
}

function GitHubCard({ active, onConnect }) {
  const s = useSettings();
  const g = s.storage.github;
  const [loading, run] = useBusy();
  return (
    <section className={`store-card conn${active ? " active" : ""}`} id="conn-github">
      <header>
        <span className="conn-logo gh">
          <Icon name="github" size={22} />
        </span>
        <div>
          <strong>GitHub</strong>
          <small>{active ? `${g.repo}${g.branch && g.branch !== "main" ? `@${g.branch}` : ""} · ${g.folder}/` : t("conn.github.sub")}</small>
        </div>
        {active && (
          <span className="status ok">
            <i />
            {t("conn.connectedShort")}
          </span>
        )}
      </header>
      {active ? (
        <>
          {g.account && <Account photo={g.account.avatar} name={g.account.name || g.account.login} sub={`@${g.account.login}`} />}
          <SyncStatus onReconnect={onConnect} />
          <div className="row wrap">
            <Btn className="primary" data-sync icon="refresh" iconSize={16} label={t("store.syncNow")} loading={loading} onClick={() => quiet(run(() => busy(syncTo)))} />
            <Btn icon="link" iconSize={16} label={t("conn.openRepo")} onClick={() => window.open(`https://github.com/${g.repo}/tree/${g.branch || "main"}/${g.folder}`, "_blank", "noopener")} />
            <Btn className="ghost" icon="folder" iconSize={16} label={t("conn.changeRepo")} onClick={onConnect} />
            <span className="spacer" />
            <Disconnect />
          </div>
        </>
      ) : (
        <>
          <ul className="conn-points">
            <li>{t("conn.github.p1")}</li>
            <li>{t("conn.github.p2")}</li>
          </ul>
          <div className="row wrap">
            <Btn className="primary" id="connect-github" icon="github" iconSize={16} label={t("conn.github.signin")} onClick={onConnect} />
          </div>
        </>
      )}
    </section>
  );
}

function Disconnect() {
  return (
    <Btn
      className="ghost danger"
      id="disconnect"
      icon="x"
      iconSize={16}
      label={t("conn.disconnect")}
      onClick={async () => {
        if (await confirmAsk({ title: t("conn.disconnect"), message: t("conn.disconnectMsg"), ok: t("conn.disconnect") })) await quiet(busy(C.disconnect));
      }}
    />
  );
}

const NEW = "\u0000new";
const ErrorNote = ({ text }) => (
  <p className="form-error" role="alert" id="gh-error">
    <Icon name="alert" size={16} />
    <span>{text}</span>
  </p>
);

// Sign in to GitHub, then choose or create the repository.
export function GitHubDialog({ open, onClose }) {
  const methods = C.setupState().github;
  const [step, setStep] = useState("signin"); // signin | token | device | repo
  const [account, setAccount] = useState(null);
  const [device, setDevice] = useState(null);
  const [token, setToken] = useState("");
  const [repos, setRepos] = useState(null);
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("readcraft-library");
  const [folder, setFolder] = useState(getSettings().storage.github.folder || "readcraft");
  const [error, setError] = useState("");
  const [loading, run] = useBusy();

  useEffect(() => {
    if (!open) return;
    setError("");
    setDevice(null);
    const g = getSettings().storage.github;
    // Already signed in: go straight to choosing the repository.
    if (g.method && g.account) {
      setAccount(g.account);
      setStep("repo");
      loadRepos();
    } else setStep("signin");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const attempt = (fn) => quiet(run(async () => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
      throw e;
    }
  }));

  async function loadRepos() {
    setRepos(null);
    const list = await listWritableRepos(await githubToken()).catch((e) => (setError(e.message), []));
    setRepos(list);
    const current = getSettings().storage.github.repo;
    setPick(current && list.some((r) => r.fullName === current) ? current : list.find((r) => /readcraft/i.test(r.fullName))?.fullName || NEW);
  }
  const signedIn = async (user) => {
    setAccount({ login: user.login, name: user.name || "", avatar: user.avatar_url });
    const s = structuredClone(getSettings());
    s.storage.github.account = { login: user.login, name: user.name || "", avatar: user.avatar_url };
    saveSettings(s);
    setStep("repo");
    await loadRepos();
  };
  const signIn = (method) =>
    attempt(async () => {
      if (method === "device") setStep("device");
      await signedIn(await C.signInGitHub(method, { onCode: setDevice }));
    });
  const shown = useMemo(() => (repos || []).filter((r) => r.fullName.toLowerCase().includes(filter.toLowerCase())), [repos, filter]);
  const install = C.setupState().githubInstall;

  const finish = (repo, branch) =>
    attempt(async () => {
      onClose();
      await busy(() => C.chooseRepo({ repo, branch, folder, account }));
    });

  return (
    <Modal open={open} onClose={onClose} id="github-dialog" labelledBy="gh-title" className="modal gh-dialog">
      <header className="modal-head">
        <div>
          <h2 id="gh-title">{t("conn.github.title")}</h2>
          <p className="field-hint">{step === "repo" ? t("conn.github.repoSub") : t("conn.github.signinSub")}</p>
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={onClose} />
      </header>

      {step === "signin" && (
        <div className="gh-step">
          {methods.includes("oauth") && <Btn className="primary lg block" id="gh-oauth" icon="github" label={t("conn.github.signin")} loading={loading} onClick={() => signIn("oauth")} />}
          {methods.includes("device") && <Btn className="primary lg block" id="gh-device" icon="github" label={t("conn.github.signin")} loading={loading} onClick={() => signIn("device")} />}
          {methods.length > 1 && <p className="or">{t("conn.or")}</p>}
          <Btn className={`${methods.length > 1 ? "ghost" : "primary lg"} block`} id="gh-use-token" icon="key" label={t("conn.github.useToken")} onClick={() => setStep("token")} />
          {!methods.includes("oauth") && !isDesktop && <p className="field-hint">{t("conn.github.whyToken")}</p>}
          {error && <ErrorNote text={error} />}
        </div>
      )}

      {step === "token" && (
        <form className="gh-form" onSubmit={(e) => (e.preventDefault(), attempt(async () => signedIn(await C.signInGitHub("token", { token }))))}>
          <div className="gh-step">
          <ol className="steps">
            <li>
              {t("conn.token.s1")}{" "}
              <a className="btn sm" id="gh-token-link" href={githubTokenUrl()} target="_blank" rel="noopener">
                <Icon name="link" size={14} />
                <span>{t("conn.token.open")}</span>
              </a>
            </li>
            <li>{t("conn.token.s2")}</li>
            <li>{t("conn.token.s3")}</li>
          </ol>
          <Field label={t("store.token")}>
            <input id="gh-token" type="password" autoComplete="off" spellCheck={false} placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} required />
          </Field>
          {error && <ErrorNote text={error} />}
          </div>
          <footer className="modal-foot">
            <Btn className="ghost" icon="chevronLeft" iconSize={16} label={t("common.back")} onClick={() => (setError(""), setStep("signin"))} />
            <Btn type="submit" className="primary" id="gh-token-ok" label={t("conn.continue")} loading={loading} />
          </footer>
        </form>
      )}

      {step === "device" && (
        <div className="gh-step center">
          {device ? (
            <>
              <p>{t("conn.device.enter")}</p>
              <code className="device-code" id="device-code">{device.userCode}</code>
              <div className="row center">
                <Btn icon="copy" iconSize={16} label={t("conn.device.copy")} onClick={() => navigator.clipboard.writeText(device.userCode)} />
                <Btn icon="link" iconSize={16} label={t("conn.device.open")} onClick={() => window.readcraftHost?.openExternal(device.verificationUri)} />
              </div>
              <p className="field-hint waiting">{t("conn.device.waiting")}</p>
            </>
          ) : (
            <p className="field-hint">{t("conn.device.starting")}</p>
          )}
          {error && <ErrorNote text={error} />}
        </div>
      )}

      {step === "repo" && (
        <form
          className="gh-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (pick !== NEW) return finish(pick, repos.find((r) => r.fullName === pick)?.defaultBranch);
            attempt(async () => {
              try {
                const r = await C.createLibraryRepo(newName);
                onClose();
                await busy(() => C.chooseRepo({ repo: r.fullName, branch: r.defaultBranch, folder, account }));
              } catch (err) {
                if (err.status === 403 || err.status === 404) throw new Error(t("conn.repo.createDenied"));
                throw err;
              }
            });
          }}
        >
          <div className="gh-step">
            {account && <Account photo={account.avatar} name={account.name || account.login} sub={`@${account.login}`} />}
            <fieldset className="gh-group">
              <legend className="field-label">{t("conn.repo.choose")}</legend>
              <div className="row">
                <input className="grow" id="repo-filter" type="search" placeholder={t("conn.repo.search")} aria-label={t("conn.repo.search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
                <IconBtn icon="refresh" tip={t("conn.repo.refresh")} onClick={() => quiet(loadRepos())} />
              </div>
              <div className="repo-list" id="repo-list" role="radiogroup" aria-label={t("conn.repo.choose")}>
                {repos === null && <p className="repo-empty">{t("conn.repo.loading")}</p>}
                {repos && !repos.length && <p className="repo-empty">{t("conn.repo.none")}</p>}
                {repos && repos.length > 0 && !shown.length && <p className="repo-empty">{t("conn.repo.noMatch")}</p>}
                {shown.map((r) => (
                  <label key={r.fullName} className={`repo${pick === r.fullName ? " on" : ""}`}>
                    <input type="radio" name="repo" value={r.fullName} checked={pick === r.fullName} onChange={() => setPick(r.fullName)} />
                    <Icon name={r.private ? "shield" : "globe"} size={16} />
                    <span>{r.fullName}</span>
                    <small>{r.private ? t("conn.repo.private") : t("conn.repo.public")}</small>
                  </label>
                ))}
              </div>
              <label className={`repo new${pick === NEW ? " on" : ""}`} id="repo-new">
                <input type="radio" name="repo" value={NEW} checked={pick === NEW} onChange={() => setPick(NEW)} />
                <Icon name="plus" size={16} />
                <span>{t("conn.repo.new")}</span>
              </label>
              {pick === NEW && (
                <div className="new-repo">
                  <input id="repo-new-name" value={newName} onChange={(e) => setNewName(e.target.value.replace(/[^\w.-]/g, "-"))} aria-label={t("conn.repo.newName")} required />
                  <p className="field-hint">
                    {t("conn.repo.newHint")}{" "}
                    <a href={`https://github.com/new?name=${encodeURIComponent(newName)}&visibility=private`} target="_blank" rel="noopener">
                      {t("conn.repo.onGitHub")}
                    </a>
                  </p>
                </div>
              )}
              {install && (
                <p className="field-hint">
                  {t("conn.repo.missing")}{" "}
                  <a href={install} target="_blank" rel="noopener">
                    {t("conn.repo.install")}
                  </a>
                </p>
              )}
            </fieldset>
            <Field label={t("conn.repo.folder")} hint={t("conn.repo.folderHint")}>
              <input id="repo-folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
            </Field>
            {error && <ErrorNote text={error} />}
          </div>
          <footer className="modal-foot">
            <Btn className="ghost" label={t("common.cancel")} onClick={onClose} />
            <Btn type="submit" className="primary" id="repo-use" label={pick === NEW ? t("conn.repo.createUse") : t("conn.repo.use")} disabled={!pick} loading={loading} />
          </footer>
        </form>
      )}
    </Modal>
  );
}

function Advanced() {
  const s = useSettings();
  const build = oauthConfig({ oauth: {} });
  const set = (k, v) => {
    const n = structuredClone(getSettings());
    n.oauth[k] = v.trim();
    saveSettings(n);
  };
  const fields = [
    ["googleClientId", "conn.adv.googleClientId"],
    ["googleApiKey", "conn.adv.googleApiKey"],
    ["googleAppId", "conn.adv.googleAppId"],
    ["googleDesktopClientId", "conn.adv.googleDesktopClientId"],
    ["googleDesktopClientSecret", "conn.adv.googleDesktopClientSecret"],
    ["githubClientId", "conn.adv.githubClientId"],
    ["githubAppSlug", "conn.adv.githubAppSlug"],
    ["githubTokenExchangeUrl", "conn.adv.githubTokenExchangeUrl"],
  ];
  return (
    <details className="store-card adv" id="conn-advanced">
      <summary>
        <Icon name="settings" size={20} />
        <div>
          <strong>{t("conn.adv.title")}</strong>
          <small>{t("conn.adv.sub")}</small>
        </div>
        <Icon name="chevronDown" size={18} className="chev" />
      </summary>
      <div className="grid2">
        {fields.map(([k, label]) => (
          <Field key={k} label={t(label)}>
            <input defaultValue={s.oauth[k]} placeholder={build[k] || t("conn.adv.unset")} data-oauth={k} spellCheck={false} onBlur={(e) => set(k, e.target.value)} />
          </Field>
        ))}
      </div>
    </details>
  );
}

export function StorageConnections() {
  const s = useSettings();
  const target = C.connected() ? s.storage.target : "local";
  const [ghOpen, setGhOpen] = useState(false);
  return (
    <>
      <header className="conn-head">
        <h3 className="section-title" id="conn-title">{t("conn.title")}</h3>
        <p className="field-hint">{t("conn.intro")}</p>
      </header>
      <div className="conn-grid">
        <DriveCard active={target === "gdrive"} />
        <GitHubCard active={target === "github"} onConnect={() => setGhOpen(true)} />
      </div>
      {target !== "local" && (
        <div className="row conn-opts">
          <Switch
            checked={s.storage.uploadPdfs !== false}
            label={t("conn.uploadPdfs")}
            onChange={(v) => {
              const n = structuredClone(getSettings());
              n.storage.uploadPdfs = v;
              saveSettings(n);
            }}
          />
        </div>
      )}
      <Advanced />
      <GitHubDialog open={ghOpen} onClose={() => setGhOpen(false)} />
    </>
  );
}
