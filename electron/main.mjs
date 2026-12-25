// ReadCraft desktop shell (Electron). Loads the same static build as the web app
// (dist/app/) from a private app:// protocol and gives it file-based storage
// through window.readcraftHost (see preload.cjs and docs/desktop.md).
// No server: AI calls still go straight from the app to the user's providers.
import { app, BrowserWindow, Menu, ipcMain, net, protocol, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, "..", "dist");
const ORIGIN = "app://readcraft";

// The library lives where people can find it: Documents/ReadCraft.
//   library/   the PDFs
//   books/     one JSON file per book (notes, translations, stories)
//   meta/      folders, placements, generated interface languages
const dataRoot = () => process.env.READCRAFT_DATA || path.join(app.getPath("documents"), "ReadCraft");
const DIRS = { files: "library", books: "books", meta: "meta" };
const EXT = { files: ".pdf", books: ".json", meta: ".json" };
const STORES = Object.keys(DIRS);

protocol.registerSchemesAsPrivileged([
  // standard + secure: module workers (pdf.js), fetch, IndexedDB and crypto.subtle all work.
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// ---------- storage ----------
const fileName = (key) => encodeURIComponent(String(key)).replace(/\*/g, "%2A");
const keyOf = (name, store) => decodeURIComponent(name.slice(0, -EXT[store].length));
function dirOf(store) {
  if (!STORES.includes(store)) throw new Error(`Unknown store ${store}`);
  return path.join(dataRoot(), DIRS[store]);
}
const pathOf = (store, key) => path.join(dirOf(store), fileName(key) + EXT[store]);

async function names(store) {
  try {
    return (await fs.readdir(dirOf(store))).filter((n) => n.endsWith(EXT[store]) && !n.startsWith("."));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
async function read(store, key) {
  try {
    const buf = await fs.readFile(pathOf(store, key));
    return store === "files" ? new Uint8Array(buf) : JSON.parse(buf.toString("utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
}
// Write to a temp file, then rename, so a crash never leaves half a file.
async function write(store, key, value) {
  const file = pathOf(store, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, store === "files" ? Buffer.from(value) : JSON.stringify(value, null, 2));
  await fs.rename(tmp, file);
}
async function size(dir) {
  let total = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? await size(p) : (await fs.stat(p)).size;
  }
  return total;
}

const handlers = {
  list: async (store) => Promise.all((await names(store)).map((n) => read(store, keyOf(n, store)))),
  keys: async (store) => (await names(store)).map((n) => keyOf(n, store)),
  get: read,
  put: write,
  delete: (store, key) => fs.rm(pathOf(store, key), { force: true }),
  clear: async (store) => {
    for (const n of await names(store)) await fs.rm(path.join(dirOf(store), n), { force: true });
  },
  usage: async () => ({ used: await size(dataRoot()), quota: 0, persisted: true, location: dataRoot() }),
  openDataFolder: async () => {
    await fs.mkdir(dataRoot(), { recursive: true });
    return shell.openPath(dataRoot());
  },
  openExternal: (url) => (/^https:\/\//.test(url) ? shell.openExternal(url) : undefined),
};

// Only the app's own pages may call these.
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(`rc:${name}`, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error("Not allowed");
    return fn(...args);
  });
}

// ---------- window ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 380,
    minHeight: 520,
    title: "ReadCraft",
    backgroundColor: "#f4f4f8",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  // Links to other sites open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) {
      e.preventDefault();
      if (/^https:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(`${ORIGIN}/app/index.html`);
  return win;
}

app.whenReady().then(() => {
  // Serve dist/ on app://readcraft/…, refusing anything outside it.
  protocol.handle("app", (req) => {
    const { host, pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (host !== "readcraft" || !file.startsWith(DIST + path.sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
