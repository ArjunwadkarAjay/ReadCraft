import { BOOK_RE } from "../formats/types.js";
// Open PDFs shared on Google Drive as "Anyone with the link" (Add → Drive), with
// the site's browser API key. Saving the library to Drive is remote/gdrive.js.
const DRIVE = "https://www.googleapis.com/drive/v3";

export function parseDriveId(link) {
  const m = link.match(/\/d\/([\w-]+)/) || link.match(/[?&]id=([\w-]+)/) || link.match(/folders\/([\w-]+)/);
  return m ? m[1] : link.trim();
}

export function createDriveStore({ apiKey = "", folderId = "" }) {
  async function authQuery() {
    if (!apiKey) throw new Error("Opening shared Drive links isn't set up for this site (no Google API key). Connect Google Drive instead, or download the PDF and add it from your device.");
    return { headers: {}, q: `&key=${encodeURIComponent(apiKey)}` };
  }

  return {
    async listDocuments(folderLink = folderId) {
      const { headers, q } = await authQuery();
      const id = parseDriveId(folderLink);
      const query = encodeURIComponent(`'${id}' in parents and mimeType!='application/vnd.google-apps.folder' and trashed=false`);
      const res = await fetch(`${DRIVE}/files?q=${query}&fields=files(id,name,size)&pageSize=200${q}`, { headers });
      if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`);
      return (await res.json()).files.filter((f) => BOOK_RE.test(f.name));
    },

    async readFile(link) {
      const { headers, q } = await authQuery();
      const id = parseDriveId(link);
      const meta = await fetch(`${DRIVE}/files/${id}?fields=name${q}`, { headers }).then((r) => (r.ok ? r.json() : {}));
      const res = await fetch(`${DRIVE}/files/${id}?alt=media${q}`, { headers });
      if (!res.ok) throw new Error(`Drive ${res.status}: is the file shared as “Anyone with the link”?`);
      return { name: meta.name || "Drive document.pdf", bytes: new Uint8Array(await res.arrayBuffer()) };
    },
  };
}
