// Google Drive as the library's connected storage. Uses the drive.file scope:
// ReadCraft sees only the readcraft/ folder it made and files the user picks
// with Google's file picker, never the rest of the user's Drive.
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const FIELDS = "id,name,mimeType,size,md5Checksum,modifiedTime,parents";

export class DriveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// getToken({ force }) returns an access token; force asks for a fresh one.
export function driveClient(getToken) {
  async function call(url, init = {}, retried = false) {
    const token = await getToken({ force: retried });
    const res = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(typeof init.body === "string" ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
    });
    if (res.status === 401 && !retried) return call(url, init, true);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new DriveError(res.status, `Google Drive ${res.status}: ${body.error?.message || res.statusText}`);
    }
    return res;
  }
  const q = (s) => encodeURIComponent(s);
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  async function children(id) {
    const out = [];
    let pageToken = "";
    do {
      const r = await call(`/files?q=${q(`'${id}' in parents and trashed=false`)}&fields=nextPageToken,files(${FIELDS})&pageSize=1000&spaces=drive${pageToken ? `&pageToken=${pageToken}` : ""}`).then((x) => x.json());
      out.push(...r.files);
      pageToken = r.nextPageToken || "";
    } while (pageToken);
    return out;
  }

  return {
    call,
    children,
    about: () => call("/about?fields=user(displayName,emailAddress,photoLink)").then((r) => r.json()).then((r) => r.user),
    get: (id) => call(`/files/${id}?fields=${FIELDS}`).then((r) => r.json()),

    // The app's root folder: the one it made earlier (tagged), or a new one.
    async ensureRoot({ parentId = "", name = "readcraft" } = {}) {
      const where = `appProperties has { key='readcraftRoot' and value='1' } and mimeType='${FOLDER}' and trashed=false${parentId ? ` and '${parentId}' in parents` : ""}`;
      const found = await call(`/files?q=${q(where)}&fields=files(${FIELDS})&spaces=drive`).then((r) => r.json());
      if (found.files[0]) return found.files[0];
      const body = { name, mimeType: FOLDER, appProperties: { readcraftRoot: "1" }, ...(parentId ? { parents: [parentId] } : {}) };
      return call(`/files?fields=${FIELDS}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
    },

    async findChild(parentId, name, folder) {
      const where = `'${parentId}' in parents and name='${esc(name)}' and trashed=false${folder ? ` and mimeType='${FOLDER}'` : ""}`;
      return (await call(`/files?q=${q(where)}&fields=files(${FIELDS})&spaces=drive`).then((r) => r.json())).files[0];
    },
  };
}

export function driveRemote({ getToken, rootId }) {
  const c = driveClient(getToken);
  let ids = new Map(); // relative path -> { id, folder }

  // Folder id for a relative directory path, creating missing folders.
  async function dirId(dir) {
    if (!dir) return rootId;
    if (ids.get(dir)?.folder) return ids.get(dir).id;
    const parts = dir.split("/");
    const name = parts.pop();
    const parent = await dirId(parts.join("/"));
    const existing = await c.findChild(parent, name, true);
    const id = existing?.id || (await c.call(`/files?fields=id`, { method: "POST", body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) }).then((r) => r.json())).id;
    ids.set(dir, { id, folder: true });
    return id;
  }
  const split = (path) => {
    const i = path.lastIndexOf("/");
    return i < 0 ? ["", path] : [path.slice(0, i), path.slice(i + 1)];
  };

  return {
    kind: "gdrive",
    label: "Google Drive",
    webUrl: (path = "") => `https://drive.google.com/drive/folders/${(path && ids.get(path)?.folder && ids.get(path).id) || rootId}`,
    client: c,

    async list() {
      ids = new Map();
      const files = [];
      const dirs = [];
      const walk = async (id, dir) => {
        for (const f of await c.children(id)) {
          const path = dir ? `${dir}/${f.name}` : f.name;
          if (f.mimeType === FOLDER) {
            ids.set(path, { id: f.id, folder: true });
            dirs.push({ path, id: f.id });
            await walk(f.id, path);
          } else if (!ids.has(path)) {
            ids.set(path, { id: f.id, folder: false });
            files.push({ path, size: Number(f.size || 0), rev: f.md5Checksum || f.modifiedTime, id: f.id, mime: f.mimeType });
          }
        }
      };
      await walk(rootId, "");
      return { files, dirs };
    },

    async read(path) {
      const id = ids.get(path)?.id;
      if (!id) throw new Error(`Google Drive: ${path} is not in the readcraft folder`);
      return new Uint8Array(await (await c.call(`/files/${id}?alt=media`)).arrayBuffer());
    },
    readById: async (id) => new Uint8Array(await (await c.call(`/files/${id}?alt=media`)).arrayBuffer()),

    // Server-side copy of a picked Drive file into the library (no download).
    async copyIn(fileId, path) {
      const [dir, name] = split(path);
      const r = await c.call(`/files/${fileId}/copy?fields=${FIELDS}`, { method: "POST", body: JSON.stringify({ name, parents: [await dirId(dir)] }) }).then((x) => x.json());
      ids.set(path, { id: r.id, folder: false });
      return { path, size: Number(r.size || 0), rev: r.md5Checksum || r.modifiedTime, id: r.id };
    },

    async apply({ put = [], del = [], move = [], dirs = [], delDirs = [] }) {
      for (const d of dirs) await dirId(d);
      for (const f of put) {
        const [dir, name] = split(f.path);
        const blob = new Blob([f.content], { type: f.mime || "application/octet-stream" });
        const existing = ids.get(f.path);
        if (existing && !existing.folder) {
          await c.call(`${UPLOAD}/${existing.id}?uploadType=media&fields=id`, { method: "PATCH", body: blob, headers: { "Content-Type": blob.type } });
        } else {
          const form = new FormData();
          form.append("metadata", new Blob([JSON.stringify({ name, parents: [await dirId(dir)] })], { type: "application/json" }));
          form.append("file", blob);
          const r = await c.call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: "POST", body: form }).then((x) => x.json());
          ids.set(f.path, { id: r.id, folder: false });
        }
      }
      // Moves change the file's folder and name only.
      for (const m of move) {
        const from = ids.get(m.from);
        if (!from) throw new Error(`Google Drive: ${m.from} is not in the readcraft folder`);
        const [fromDir] = split(m.from);
        const [toDir, name] = split(m.to);
        const oldParent = await dirId(fromDir);
        const newParent = await dirId(toDir);
        const params = newParent !== oldParent ? `&addParents=${newParent}&removeParents=${oldParent}` : "";
        await c.call(`/files/${from.id}?fields=id${params}`, { method: "PATCH", body: JSON.stringify({ name }) });
        ids.delete(m.from);
        ids.set(m.to, { id: from.id, folder: false });
      }
      // Removed files go to the Drive bin, where they can still be restored.
      for (const p of [...del, ...delDirs]) {
        const e = ids.get(p);
        if (!e) continue;
        await c.call(`/files/${e.id}?fields=id`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
        ids.delete(p);
      }
      return { changed: put.length + del.length + move.length + dirs.length + delDirs.length > 0 };
    },
  };
}
