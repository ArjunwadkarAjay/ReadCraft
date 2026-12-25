// Google Drive. Reading public files/folders needs only a browser API key.
// Saving needs an OAuth client ID (Google Identity Services, scope drive.file).
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

export function parseDriveId(link) {
  const m = link.match(/\/d\/([\w-]+)/) || link.match(/[?&]id=([\w-]+)/) || link.match(/folders\/([\w-]+)/);
  return m ? m[1] : link.trim();
}

let gisLoaded;
function loadGis() {
  gisLoaded ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = resolve;
    s.onerror = () => reject(new Error("Could not load Google sign-in"));
    document.head.appendChild(s);
  });
  return gisLoaded;
}

export function createDriveStore({ apiKey = "", clientId = "", folderId = "" }) {
  let accessToken = null;

  async function token() {
    if (accessToken) return accessToken;
    if (!clientId) throw new Error("Add a Google OAuth client ID in Settings → Storage to save to Drive.");
    await loadGis();
    accessToken = await new Promise((resolve, reject) => {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: "https://www.googleapis.com/auth/drive.file",
        callback: (r) => (r.error ? reject(new Error(r.error)) : resolve(r.access_token)),
      });
      client.requestAccessToken();
    });
    return accessToken;
  }

  async function authQuery() {
    if (accessToken) return { headers: { Authorization: `Bearer ${accessToken}` }, q: "" };
    if (!apiKey) throw new Error("Add a Google API key in Settings → Storage to open Drive links.");
    return { headers: {}, q: `&key=${encodeURIComponent(apiKey)}` };
  }

  return {
    async listDocuments(folderLink = folderId) {
      const { headers, q } = await authQuery();
      const id = parseDriveId(folderLink);
      const query = encodeURIComponent(`'${id}' in parents and mimeType='application/pdf' and trashed=false`);
      const res = await fetch(`${DRIVE}/files?q=${query}&fields=files(id,name,size)&pageSize=200${q}`, { headers });
      if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`);
      return (await res.json()).files;
    },

    async readFile(link) {
      const { headers, q } = await authQuery();
      const id = parseDriveId(link);
      const meta = await fetch(`${DRIVE}/files/${id}?fields=name${q}`, { headers }).then((r) => (r.ok ? r.json() : {}));
      const res = await fetch(`${DRIVE}/files/${id}?alt=media${q}`, { headers });
      if (!res.ok) throw new Error(`Drive ${res.status}: is the file shared as “Anyone with the link”?`);
      return { name: meta.name || "Drive document.pdf", bytes: new Uint8Array(await res.arrayBuffer()) };
    },

    // Mirror files into nested Drive folders under readcraft/: [{ path: "stories/bio/x.json", content, mime }]
    async syncTree(files) {
      const t = await token();
      const auth = { Authorization: `Bearer ${t}` };
      const cache = new Map();
      const ensure = async (parts, parent) => {
        let cur = parent;
        for (const name of parts) {
          const key = `${cur}/${name}`;
          if (!cache.has(key)) {
            const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false${cur ? ` and '${cur}' in parents` : ""}`);
            const found = await fetch(`${DRIVE}/files?q=${q}&fields=files(id)`, { headers: auth }).then((r) => r.json());
            let id = found.files?.[0]?.id;
            if (!id) {
              const res = await fetch(`${DRIVE}/files?fields=id`, {
                method: "POST",
                headers: { ...auth, "Content-Type": "application/json" },
                body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", ...(cur ? { parents: [cur] } : {}) }),
              });
              if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`);
              id = (await res.json()).id;
            }
            cache.set(key, id);
          }
          cur = cache.get(key);
        }
        return cur;
      };
      const rootId = await ensure(["readcraft"], folderId ? parseDriveId(folderId) : null);
      for (const f of files) {
        const parts = f.path.split("/");
        const name = parts.pop();
        await this.writeFile(name, f.content, f.mime, await ensure(parts, rootId));
      }
      return { count: files.length };
    },

    async writeFile(name, content, mime = "application/json", parentId) {
      const t = await token();
      const parent = parentId || (folderId ? parseDriveId(folderId) : null);
      const metadata = { name, ...(parent ? { parents: [parent] } : {}) };
      const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and trashed=false${parent ? ` and '${parent}' in parents` : ""}`);
      const found = await fetch(`${DRIVE}/files?q=${q}&fields=files(id)`, { headers: { Authorization: `Bearer ${t}` } })
        .then((r) => (r.ok ? r.json() : { files: [] }));
      const existing = found.files?.[0]?.id;
      const form = new FormData();
      form.append("metadata", new Blob([JSON.stringify(existing ? { name } : metadata)], { type: "application/json" }));
      form.append("file", new Blob([content], { type: mime }));
      const url = existing ? `${UPLOAD}/${existing}?uploadType=multipart&fields=id,webViewLink` : `${UPLOAD}?uploadType=multipart&fields=id,webViewLink`;
      const res = await fetch(url, {
        method: existing ? "PATCH" : "POST",
        headers: { Authorization: `Bearer ${t}` },
        body: form,
      });
      if (!res.ok) throw new Error(`Drive upload ${res.status}: ${await res.text()}`);
      return res.json();
    },
  };
}
