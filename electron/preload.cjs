// Exposes the small host API the web app looks for (src/platform.js). Nothing
// else from Node or Electron reaches the page.
const { contextBridge, ipcRenderer } = require("electron");

const call = (name) => (...args) => ipcRenderer.invoke(`rc:${name}`, ...args);

contextBridge.exposeInMainWorld("readcraftHost", {
  platform: process.platform, // "win32" | "darwin" | "linux"
  storage: {
    kind: "desktop",
    list: call("list"),
    keys: call("keys"),
    get: call("get"),
    put: call("put"),
    delete: call("delete"),
    clear: call("clear"),
    usage: call("usage"),
    persist: async () => true,
  },
  openDataFolder: call("openDataFolder"),
  openExternal: call("openExternal"),
});
