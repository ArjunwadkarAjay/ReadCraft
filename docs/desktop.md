# Desktop builds (planned)

ReadCraft is a static web app with no backend. A desktop build (Electron or Tauri)
only has to load `dist/app/index.html` and, optionally, expose `window.readcraftHost`
from its preload script. When that object is present, the app uses it instead of
browser storage. Everything else, including AI calls, runs unchanged.

```js
// preload.js (sketch). Expose with contextBridge.exposeInMainWorld("readcraftHost", host)
const host = {
  platform: process.platform,          // "win32" | "darwin" | "linux"
  storage: {
    kind: "desktop",
    // stores: "books" (JSON), "files" (Uint8Array), "meta" (JSON)
    list:   (store)             => ipc.invoke("rc:list", store),
    keys:   (store)             => ipc.invoke("rc:keys", store),
    get:    (store, key)        => ipc.invoke("rc:get", store, key),
    put:    (store, key, value) => ipc.invoke("rc:put", store, key, value),
    delete: (store, key)        => ipc.invoke("rc:delete", store, key),
    clear:  (store)             => ipc.invoke("rc:clear", store),
    usage:  ()                  => ipc.invoke("rc:usage"), // { used, quota, persisted: true, location: "/path/to/ReadCraft" }
  },
};
```

The main process should store data in the same tree that GitHub and Drive sync use:
`<userData>/readcraft/{library,knowledge,translations,stories}/…`, plus
`library.json` for folders and placements.

Notes for the shell:
- `vite.config.js` uses `base: "./"`, so `dist/` loads from `file://` or a custom
  `app://` protocol. A custom protocol is recommended, because module workers
  (the pdf.js worker) are restricted on `file://`.
- Keys can stay in the renderer's localStorage, or move to the OS keychain behind
  `readcraftHost.secrets` later.
