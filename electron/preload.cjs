const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("mila", {
  platform: process.platform,
  language: ipcRenderer.sendSync("app:language"),
  setLanguage: (value) => ipcRenderer.invoke("app:setLanguage", value),
  workspace: {
    load: () => ipcRenderer.invoke("workspace:load"),
    rename: (name) => ipcRenderer.invoke("workspace:rename", name),
    setBoardOrder: (order) => ipcRenderer.invoke("workspace:setBoardOrder", order),
    choose: () => ipcRenderer.invoke("workspace:choose"),
    reveal: () => ipcRenderer.invoke("workspace:reveal"),
  },
  boards: {
    create: (payload) => ipcRenderer.invoke("board:create", payload),
    load: (id) => ipcRenderer.invoke("board:load", id),
    save: (payload) => ipcRenderer.invoke("board:save", payload),
    delete: (id) => ipcRenderer.invoke("board:delete", id),
  },
  assets: {
    pickImage: () => ipcRenderer.invoke("asset:pickImage"),
    importImage: (filePath) => ipcRenderer.invoke("asset:importImage", filePath),
    importImageData: (dataUrl, name) => ipcRenderer.invoke("asset:importImageData", { dataUrl, name }),
    read: (asset, fileUrl = false) => ipcRenderer.invoke("asset:read", { asset, fileUrl }),
    pickPdf: () => ipcRenderer.invoke("asset:pickPdf"),
    importPdf: (filePath) => ipcRenderer.invoke("asset:importPdf", filePath),
    importPdfData: (bytes, name) => ipcRenderer.invoke("asset:importPdfData", { bytes, name }),
    pickFile: () => ipcRenderer.invoke("asset:pickFile"),
    importFile: (filePath) => ipcRenderer.invoke("asset:importFile", filePath),
    importFileData: (bytes, name) => ipcRenderer.invoke("asset:importFileData", { bytes, name }),
    parseEpub: (asset) => ipcRenderer.invoke("asset:parseEpub", asset),
    readBinary: (asset) => ipcRenderer.invoke("asset:readBinary", asset),
    has: (asset) => ipcRenderer.invoke("asset:has", asset),
    writeBinary: (asset, bytes) => ipcRenderer.invoke("asset:writeBinary", { asset, bytes }),
    openExternal: (asset) => ipcRenderer.invoke("asset:openExternal", asset),
  },
  files: {
    // Resolve the real path of a File from an OS drop (webUtils is the supported Electron 32+ way).
    getPath: (file) => {
      try {
        return webUtils.getPathForFile(file) || "";
      } catch {
        return "";
      }
    },
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  },
  app: {
    info: () => ipcRenderer.invoke("app:info"),
  },
  window: {
    minimize: () => ipcRenderer.invoke("window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("window:toggleMaximize"),
    isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
    getZoom: () => ipcRenderer.invoke("window:getZoom"),
    setZoom: (factor) => ipcRenderer.invoke("window:setZoom", factor),
    getTheme: () => ipcRenderer.invoke("window:getTheme"),
    setTheme: (theme) => ipcRenderer.invoke("window:setTheme", theme),
    close: () => ipcRenderer.invoke("window:close"),
    closeNow: () => ipcRenderer.invoke("window:closeNow"),
    onBeforeClose: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("window:before-close", listener);
      return () => ipcRenderer.removeListener("window:before-close", listener);
    },
    onMaximizedChange: (callback) => {
      const listener = (_event, value) => callback(Boolean(value));
      ipcRenderer.on("window:maximized", listener);
      return () => ipcRenderer.removeListener("window:maximized", listener);
    },
    onZoomChange: (callback) => {
      const listener = (_event, factor) => callback(Number(factor) || 1);
      ipcRenderer.on("window:zoom-changed", listener);
      return () => ipcRenderer.removeListener("window:zoom-changed", listener);
    },
  },
});
