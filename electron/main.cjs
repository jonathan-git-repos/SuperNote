const { app, BrowserWindow, Menu, ipcMain, dialog, shell, nativeTheme } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { createStorage } = require("./storage.cjs");
const { parseEpubBuffer } = require("./epub.cjs");

const { resolveWorkspace } = require("./workspace-path.cjs");

const APP_NAME = "SuperNote";
app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("app.supernote.workspace");

let mainWindow = null;
let allowClose = false;
let closeFallback = null;

/* ------------------------------------------------------------------ */
/* Local workspace (Obsidian-style vault folder, nested board folders) */
/*                                                                     */
/*   workspace/                                                        */
/*     workspace.json        index: board order, recents, summaries    */
/*     assets/               images & attachments                      */
/*     trash/                deleted boards / removed folders / backup  */
/*     <画板名>/              board.json + nested <文件夹名>/ folders   */
/* ------------------------------------------------------------------ */

let workspaceDir = "";
let assetsDir = "";
let storage = null;

const UI_ZOOM_MIN = 0.6;
const UI_ZOOM_MAX = 1.8;
const UI_ZOOM_STEP = 0.1;

function clampUiZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.round(Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, num)) * 100) / 100;
}

function loadSavedUiZoom() {
  const cfg = readJson(configFile(), null);
  return cfg && typeof cfg.uiZoom === "number" ? clampUiZoom(cfg.uiZoom) : 1;
}

let language = "en";
const tr = (en, zh) => language === "zh-CN" ? zh : en;
ipcMain.on("app:language", event => { event.returnValue = language; });
ipcMain.handle("app:setLanguage", (_event, value) => {
  if (value !== "en" && value !== "zh-CN") throw new Error("Invalid language");
  const config = { ...readJson(configFile(), {}), language: value };
  atomicWrite(configFile(), JSON.stringify(config, null, 2));
  language = value;
  buildMacAppMenu();
});

function normalizeTheme(value) {
  return value === "dark" ? "dark" : "light";
}

function loadSavedTheme() {
  const cfg = readJson(configFile(), null);
  return cfg && typeof cfg.theme === "string" ? normalizeTheme(cfg.theme) : "light";
}

function applyTheme(nextTheme) {
  const mode = normalizeTheme(nextTheme);
  nativeTheme.themeSource = mode;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(mode === "dark" ? "#141413" : "#edeff1");
  }
  saveConfigPatch({ theme: mode });
  return mode;
}

function saveConfigPatch(patch) {
  try {
    const prev = readJson(configFile(), {}) || {};
    atomicWrite(configFile(), JSON.stringify({ ...prev, ...patch }, null, 2));
  } catch {
    /* ignore config write error */
  }
}

function applyUiZoom(nextFactor, notify = true) {
  const factor = clampUiZoom(nextFactor);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(factor);
    if (notify) mainWindow.webContents.send("window:zoom-changed", factor);
  }
  saveConfigPatch({ uiZoom: factor });
  return factor;
}

function stepUiZoom(delta) {
  const current =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents.getZoomFactor()
      : loadSavedUiZoom();
  // Snap to clean 10% steps so repeated +/- always lands back on 100%.
  const snapped = Math.round((current + delta) * 10) / 10;
  return applyUiZoom(snapped, true);
}

function configFile() {
  return path.join(app.getPath("userData"), "supernote-config.json");
}

function legacyConfigFile() {
  return path.join(app.getPath("appData"), "Mila", "mila-config.json");
}

function migrateLegacyConfigIfNeeded() {
  const current = configFile();
  if (fs.existsSync(current)) return;
  const legacy = readJson(legacyConfigFile(), null);
  if (legacy && typeof legacy === "object") {
    try {
      atomicWrite(current, JSON.stringify(legacy, null, 2));
    } catch {
      /* ignore migration error */
    }
  }
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.copyFileSync(tmp, file);
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  }
}

function setWorkspaceDir(dir) {
  const next = path.resolve(dir);
  const nextStorage = createStorage(next, tr);
  nextStorage.ensure();
  fs.accessSync(next, fs.constants.W_OK);
  workspaceDir = next;
  assetsDir = path.join(next, "assets");
  storage = nextStorage;
}

function getWorkspacePath(configuredDir) {
  return resolveWorkspace(
    {
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      execPath: process.execPath,
      platform: process.platform,
      userDataPath: app.getPath("userData"),
    },
    configuredDir,
  );
}

async function initWorkspacePaths() {
  const cfg = readJson(configFile(), null);
  const dir = getWorkspacePath(cfg?.workspaceDir);
  try {
    setWorkspaceDir(dir);
  } catch (error) {
    const result = await dialog.showOpenDialog({
      title: tr("Cannot write to the workspace. Choose a writable folder.", "无法写入工作区，请选择可写的文件夹"),
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths.length) throw error;
    useSelectedWorkspace(result.filePaths[0]);
  }
}

function useSelectedWorkspace(dir) {
  setWorkspaceDir(dir);
  if (!process.env.SUPERNOTE_WORKSPACE?.trim() && !process.env.MILA_WORKSPACE?.trim()) {
    // Choosing the default folder restores relative resolution after moving the app.
    saveConfigPatch({ workspaceDir: path.relative(getWorkspacePath(), workspaceDir) ? workspaceDir : undefined });
  }
}

function ensureWorkspace() {
  if (storage) storage.ensure();
}

async function chooseWorkspace() {
  if (!mainWindow) return { dir: null };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: tr("Select a local workspace folder", "选择本地工作区文件夹"),
    buttonLabel: tr("Use this folder", "使用这个文件夹"),
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return { dir: null };
  const dir = path.resolve(result.filePaths[0]);
  useSelectedWorkspace(dir);
  return { dir };
}

/* ------------------------------------------------------------------ */
/* Assets (images live in <workspace>/assets)                           */
/* ------------------------------------------------------------------ */

const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"]);
const FILE_TYPES = new Map([
  [".pdf", "pdf"],
  [".epub", "epub"],
]);
const MAX_IMAGE_BYTES = 80 * 1024 * 1024;
const MAX_PDF_BYTES = 200 * 1024 * 1024;

function mimeFor(file) {
  switch (path.extname(file).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".bmp":
      return "image/bmp";
    case ".avif":
      return "image/avif";
    case ".pdf":
      return "application/pdf";
    case ".epub":
      return "application/epub+zip";
    default:
      return "application/octet-stream";
  }
}

function readAsset(assetName, asFileUrl = false) {
  const safe = path.basename(String(assetName || ""));
  const file = path.join(assetsDir, safe);
  if (!safe || !fs.existsSync(file)) return null;
  if (asFileUrl) return pathToFileURL(file).href;
  const buf = fs.readFileSync(file);
  return `data:${mimeFor(file)};base64,${buf.toString("base64")}`;
}

function readAssetBinary(assetName) {
  const safe = path.basename(String(assetName || ""));
  const file = path.join(assetsDir, safe);
  if (!safe || !fs.existsSync(file)) return null;
  return fs.readFileSync(file);
}

const SAFE_SYNC_ASSET_RE = /^[a-zA-Z0-9_-]{3,120}\.[a-zA-Z0-9]{1,8}$/;

function hasAsset(assetName) {
  const safe = path.basename(String(assetName || ""));
  if (!SAFE_SYNC_ASSET_RE.test(safe)) return false;
  return fs.existsSync(path.join(assetsDir, safe));
}

function writeAssetBinary(assetName, bytes) {
  const safe = path.basename(String(assetName || ""));
  if (!SAFE_SYNC_ASSET_RE.test(safe) || !bytes) return false;
  let buf;
  try {
    buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  } catch {
    return false;
  }
  if (!buf || buf.length <= 0 || buf.length > MAX_PDF_BYTES) return false;
  fs.mkdirSync(assetsDir, { recursive: true });
  const target = path.join(assetsDir, safe);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, buf);
  try {
    fs.renameSync(tmp, target);
  } catch {
    try {
      fs.copyFileSync(tmp, target);
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
  return true;
}

async function openAssetExternal(assetName) {
  const safe = path.basename(String(assetName || ""));
  const file = path.join(assetsDir, safe);
  if (!safe || !fs.existsSync(file)) return false;
  const err = await shell.openPath(file);
  return !err;
}

/** Copy a local PDF or EPUB file into workspace `assets/`. Returns null for unsupported/oversized files. */
function copyDocumentFileIntoAssets(src) {
  if (typeof src !== "string" || !src) return null;
  const ext = path.extname(src).toLowerCase();
  const format = FILE_TYPES.get(ext);
  if (!format) return null;
  let stat;
  try {
    stat = fs.statSync(src);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PDF_BYTES) return null;
  fs.mkdirSync(assetsDir, { recursive: true });
  const asset = `${format}_${crypto.randomBytes(6).toString("hex")}${ext}`;
  fs.copyFileSync(src, path.join(assetsDir, asset));
  return { asset, name: path.basename(src), size: stat.size, format };
}

async function pickDocumentFile() {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: tr("Choose a PDF or EPUB file", "选择 PDF 或 EPUB 文件"),
    properties: ["openFile"],
    filters: [
      { name: tr("PDF & EPUB Files", "PDF 与 EPUB 电子书"), extensions: ["pdf", "epub"] },
      { name: tr("PDF Documents", "PDF 文档"), extensions: ["pdf"] },
      { name: tr("EPUB eBooks", "EPUB 电子书"), extensions: ["epub"] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const picked = copyDocumentFileIntoAssets(result.filePaths[0]);
  if (!picked) throw new Error(tr("Unsupported file format or file too large (max 200 MB)", "不支持的文件格式或文件过大（最大 200MB）"));
  return picked;
}

function importDocumentFile(filePath) {
  return copyDocumentFileIntoAssets(filePath);
}

function importDocumentFileData(bytes, name) {
  if (!bytes) return null;
  const rawName = typeof name === "string" && name.trim() ? path.basename(name.trim()) : "document.pdf";
  const ext = path.extname(rawName).toLowerCase();
  const format = FILE_TYPES.get(ext) || "pdf";
  const finalExt = format === "epub" ? ".epub" : ".pdf";
  let buf;
  try {
    buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  } catch {
    return null;
  }
  if (!buf || buf.length <= 0 || buf.length > MAX_PDF_BYTES) return null;
  fs.mkdirSync(assetsDir, { recursive: true });
  const asset = `${format}_${crypto.randomBytes(6).toString("hex")}${finalExt}`;
  fs.writeFileSync(path.join(assetsDir, asset), buf);
  return { asset, name: rawName.slice(0, 140), size: buf.length, format };
}

function parseEpubAsset(assetName) {
  const buf = readAssetBinary(assetName);
  if (!buf) return null;
  return parseEpubBuffer(buf);
}

async function pickPdf() {
  return pickDocumentFile();
}

function importPdf(filePath) {
  return importDocumentFile(filePath);
}

function importPdfData(bytes, name) {
  return importDocumentFileData(bytes, name);
}

/** Copy a local image file into the workspace `assets/` folder. Returns null for unsupported/oversized files. */
function copyImageIntoAssets(src) {
  if (typeof src !== "string" || !src) return null;
  const ext = path.extname(src).toLowerCase();
  if (!IMAGE_TYPES.has(ext)) return null;
  let stat;
  try {
    stat = fs.statSync(src);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) return null;
  fs.mkdirSync(assetsDir, { recursive: true });
  const asset = `img_${crypto.randomBytes(6).toString("hex")}${ext}`;
  fs.copyFileSync(src, path.join(assetsDir, asset));
  return { asset, dataUrl: readAsset(asset, false), name: path.basename(src) };
}

async function pickImage() {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: tr("Choose an image", "选择图片"),
    properties: ["openFile"],
    filters: [{ name: tr("Images", "图片"), extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const picked = copyImageIntoAssets(result.filePaths[0]);
  if (!picked) throw new Error(tr("Unsupported image format or file too large", "不支持的图片格式或文件过大"));
  return picked;
}

/** Images dropped from Windows Explorer (or chosen as a custom folder icon): copy into assets/. */
function importImage(filePath) {
  return copyImageIntoAssets(filePath);
}

const DATA_URL_EXT = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "image/bmp": ".bmp",
  "image/avif": ".avif",
};

/**
 * Copy an in-memory image (data URL) into the workspace `assets/` folder. Used when a File comes
 * from the clipboard or a file picker without a usable filesystem path (e.g. pasted screenshots).
 */
function importImageData(dataUrl, name) {
  if (typeof dataUrl !== "string") return null;
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) return null;
  const ext = DATA_URL_EXT[match[1].toLowerCase()];
  if (!ext) return null;
  let buf;
  try {
    buf = Buffer.from(match[2], "base64");
  } catch {
    return null;
  }
  if (!buf || buf.length <= 0 || buf.length > MAX_IMAGE_BYTES) return null;
  fs.mkdirSync(assetsDir, { recursive: true });
  const asset = `img_${crypto.randomBytes(6).toString("hex")}${ext}`;
  fs.writeFileSync(path.join(assetsDir, asset), buf);
  const rawName = typeof name === "string" && name.trim() ? path.basename(name.trim()) : `image${ext}`;
  return { asset, dataUrl: readAsset(asset, false), name: rawName.slice(0, 120) };
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function buildMacAppMenu() {
  if (process.platform !== "darwin") return;
  const template = [
    {
      label: APP_NAME,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: tr("Edit", "编辑"),
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: tr("View", "视图"),
      submenu: [
        {
          label: tr("Zoom In", "放大界面"),
          accelerator: "CmdOrCtrl+Plus",
          click: () => stepUiZoom(UI_ZOOM_STEP),
        },
        {
          label: tr("Zoom Out", "缩小界面"),
          accelerator: "CmdOrCtrl+-",
          click: () => stepUiZoom(-UI_ZOOM_STEP),
        },
        {
          label: tr("Actual Size", "恢复默认缩放"),
          accelerator: "CmdOrCtrl+0",
          click: () => applyUiZoom(1, true),
        },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: tr("Window", "窗口"),
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
        { type: "separator" },
        { role: "close" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const isMac = process.platform === "darwin";
  const winIconPath = path.join(__dirname, "..", "build", "icon.ico");
  const pngIconPath = path.join(__dirname, "..", "build", "icon.png");
  const iconPath = isMac ? pngIconPath : winIconPath;
  const initialTheme = loadSavedTheme();
  allowClose = false;
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1040,
    minHeight: 680,
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 16, y: 18 },
        }
      : { frame: false }),
    show: false,
    backgroundColor: initialTheme === "dark" ? "#141413" : "#edeff1",
    title: APP_NAME,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("maximize", () => mainWindow.webContents.send("window:maximized", true));
  mainWindow.on("unmaximize", () => mainWindow.webContents.send("window:maximized", false));

  // Restore persisted UI zoom factor and support Ctrl+Plus / Ctrl+Minus / Ctrl+0 everywhere.
  const applySavedZoom = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.setZoomFactor(loadSavedUiZoom());
    void mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  };
  mainWindow.webContents.on("did-finish-load", applySavedZoom);
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return;
    const code = input.code || "";
    const key = input.key || "";
    if (code === "Equal" || code === "NumpadAdd" || key === "+" || key === "=") {
      event.preventDefault();
      stepUiZoom(UI_ZOOM_STEP);
    } else if (code === "Minus" || code === "NumpadSubtract" || key === "-" || key === "_") {
      event.preventDefault();
      stepUiZoom(-UI_ZOOM_STEP);
    } else if (code === "Digit0" || code === "Numpad0" || key === "0") {
      event.preventDefault();
      applyUiZoom(1, true);
    }
  });

  // Give the renderer a moment to flush the pending autosave before the window really closes.
  mainWindow.on("close", (event) => {
    if (allowClose) return;
    event.preventDefault();
    try {
      mainWindow.webContents.send("window:before-close");
    } catch {
      allowClose = true;
      mainWindow.close();
      return;
    }
    if (closeFallback) clearTimeout(closeFallback);
    closeFallback = setTimeout(() => {
      closeFallback = null;
      allowClose = true;
      if (mainWindow) mainWindow.close();
    }, 1800);
  });
  mainWindow.on("closed", () => {
    if (closeFallback) {
      clearTimeout(closeFallback);
      closeFallback = null;
    }
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
    if (process.env.MILA_DEVTOOLS === "1") mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

ipcMain.handle("workspace:load", () => storage.loadWorkspace());
ipcMain.handle("workspace:rename", (_e, name) => storage.renameWorkspace(name));
ipcMain.handle("workspace:setBoardOrder", (_e, order) => storage.setBoardOrder(order));
ipcMain.handle("workspace:choose", () => chooseWorkspace());
ipcMain.handle("workspace:reveal", async () => {
  ensureWorkspace();
  await shell.openPath(workspaceDir);
  return true;
});
ipcMain.handle("board:create", (_e, payload) => storage.createBoard(payload));
ipcMain.handle("board:load", (_e, id) => storage.loadBoard(id));
ipcMain.handle("board:save", (_e, payload) => storage.saveBoard(payload));
ipcMain.handle("board:delete", (_e, id) => storage.deleteBoard(id));
ipcMain.handle("asset:pickImage", () => pickImage());
ipcMain.handle("asset:importImage", (_e, filePath) => importImage(filePath));
ipcMain.handle("asset:importImageData", (_e, payload) => importImageData(payload && payload.dataUrl, payload && payload.name));
ipcMain.handle("asset:read", (_e, payload) => readAsset(payload && payload.asset, Boolean(payload && payload.fileUrl)));
ipcMain.handle("asset:pickPdf", () => pickPdf());
ipcMain.handle("asset:importPdf", (_e, filePath) => importPdf(filePath));
ipcMain.handle("asset:importPdfData", (_e, payload) => importPdfData(payload && payload.bytes, payload && payload.name));
ipcMain.handle("asset:pickFile", () => pickDocumentFile());
ipcMain.handle("asset:importFile", (_e, filePath) => importDocumentFile(filePath));
ipcMain.handle("asset:importFileData", (_e, payload) => importDocumentFileData(payload && payload.bytes, payload && payload.name));
ipcMain.handle("asset:parseEpub", (_e, asset) => parseEpubAsset(asset));
ipcMain.handle("asset:readBinary", (_e, asset) => readAssetBinary(asset));
ipcMain.handle("asset:has", (_e, asset) => hasAsset(asset));
ipcMain.handle("asset:writeBinary", (_e, payload) => writeAssetBinary(payload && payload.asset, payload && payload.bytes));
ipcMain.handle("asset:openExternal", (_e, asset) => openAssetExternal(asset));
ipcMain.handle("shell:openExternal", async (_e, url) => {
  if (typeof url === "string" && /^(https?:|mailto:)/i.test(url)) await shell.openExternal(url);
  return true;
});
ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  workspaceDir,
  platform: process.platform,
}));
ipcMain.handle("window:minimize", () => {
  if (mainWindow) mainWindow.minimize();
  return true;
});
ipcMain.handle("window:toggleMaximize", () => {
  if (!mainWindow) return false;
  if (process.platform === "darwin" && mainWindow.isFullScreen()) {
    mainWindow.setFullScreen(false);
    return false;
  }
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle("window:isMaximized", () => Boolean(mainWindow && mainWindow.isMaximized()));
ipcMain.handle("window:getZoom", () =>
  mainWindow && !mainWindow.isDestroyed() ? clampUiZoom(mainWindow.webContents.getZoomFactor()) : loadSavedUiZoom(),
);
ipcMain.handle("window:setZoom", (_e, factor) => applyUiZoom(factor, true));
ipcMain.handle("window:getTheme", () => loadSavedTheme());
ipcMain.handle("window:setTheme", (_e, theme) => applyTheme(theme));
ipcMain.handle("window:close", () => {
  if (mainWindow) mainWindow.close();
  return true;
});
ipcMain.handle("window:closeNow", () => {
  allowClose = true;
  if (closeFallback) {
    clearTimeout(closeFallback);
    closeFallback = null;
  }
  if (mainWindow) mainWindow.close();
  return true;
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  migrateLegacyConfigIfNeeded();
  language = readJson(configFile(), {})?.language === "zh-CN" ? "zh-CN" : "en";
  nativeTheme.themeSource = loadSavedTheme();
  try {
    await initWorkspacePaths();
  } catch (error) {
    dialog.showErrorBox(tr("Cannot open workspace", "无法打开工作区"), String(error));
    app.quit();
    return;
  }
  buildMacAppMenu();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
