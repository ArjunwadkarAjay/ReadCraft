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
  // Sign-in for connected storage; tokens stay in the main process.
  auth: {
    googleSignIn: call("auth:googleSignIn"),
    googleToken: call("auth:googleToken"),
    googleSignOut: call("auth:googleSignOut"),
    githubDeviceStart: call("auth:githubDeviceStart"),
    githubDevicePoll: call("auth:githubDevicePoll"),
    githubToken: call("auth:githubToken"),
    githubSetToken: call("auth:githubSetToken"),
    githubSignOut: call("auth:githubSignOut"),
  },
  openExternal: call("openExternal"),
  fetchUrl: call("fetchUrl"),
});
