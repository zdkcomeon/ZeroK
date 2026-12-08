const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zerok", {
  desktop: true,
  chooseDirectory: () => ipcRenderer.invoke("zerok:choose-directory"),
  revealPath: (path) => ipcRenderer.invoke("zerok:reveal-path", path),
  setAppearance: (theme) => ipcRenderer.send("zerok:set-appearance", theme),
  onFullscreen: (callback) => {
    const listener = (_event, value) => callback(Boolean(value));
    ipcRenderer.on("zerok:fullscreen", listener);
    return () => ipcRenderer.removeListener("zerok:fullscreen", listener);
  },
  onMenuAction: (callback) => {
    const listener = (_event, action) => callback(String(action));
    ipcRenderer.on("zerok:menu", listener);
    return () => ipcRenderer.removeListener("zerok:menu", listener);
  },
});
