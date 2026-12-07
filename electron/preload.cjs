const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zerok", {
  desktop: true,
  chooseDirectory: () => ipcRenderer.invoke("zerok:choose-directory"),
  revealPath: (path) => ipcRenderer.invoke("zerok:reveal-path", path),
});
