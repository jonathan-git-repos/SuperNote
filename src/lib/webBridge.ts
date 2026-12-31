import type {
  AssetPickResult,
  BoardDoc,
  BoardNode,
  BoardSummary,
  FileFormat,
  MilaBridge,
  PdfPickResult,
  ThemeMode,
  WorkspaceIndex,
} from "../types";
import type { Language } from "./i18n";
import { parseEpubBytes } from "./webEpub";

/**
 * IndexedDB-backed MilaBridge implementation for Web & iPhone PWA.
 * Provides offline-first workspace storage, native file pickers, EPUB parsing,
 * and on-demand cloud asset fetching when Cloudflare sync is configured.
 */

const DB_NAME = "supernote-pwa-v1";
const DB_VERSION = 1;
const STORE_META = "meta";
const STORE_BOARDS = "boards";
const STORE_ASSETS = "assets";
const LANG_KEY = "supernote:language";
const THEME_KEY = "mila:theme";

const MAX_IMAGE_BYTES = 80 * 1024 * 1024;
const MAX_PDF_BYTES = 200 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "image/bmp": ".bmp",
  "image/avif": ".avif",
  "application/pdf": ".pdf",
  "application/epub+zip": ".epub",
};

type RemoteAssetFetcher = (asset: string) => Promise<Uint8Array | null>;
let remoteAssetFetcher: RemoteAssetFetcher | null = null;

export function registerRemoteAssetFetcher(fetcher: RemoteAssetFetcher | null): void {
  remoteAssetFetcher = fetcher;
}

function randomHex(bytes = 6): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

function mimeForAsset(asset: string): string {
  const dot = asset.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  return MIME_BY_EXT[asset.slice(dot).toLowerCase()] ?? "application/octet-stream";
}

function extFromName(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot).toLowerCase();
}

let dbPromise: Promise<IDBDatabase> | null = null;
const inFlightAssetDownloads = new Map<string, Promise<Uint8Array | null>>();

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
        if (!db.objectStoreNames.contains(STORE_BOARDS)) db.createObjectStore(STORE_BOARDS);
        if (!db.objectStoreNames.contains(STORE_ASSETS)) db.createObjectStore(STORE_ASSETS);
      };
      req.onsuccess = () => {
        const db = req.result;
        // iOS Safari PWA aggressively closes idle IndexedDB handles when backgrounded.
        // Reset cached promise on close/versionchange so the next sync reopens cleanly.
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("Failed to open IndexedDB"));
      };
    });
  }
  return dbPromise;
}

async function runIdb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const db = await openDb();
      return await fn(db);
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      const msg = error instanceof Error ? error.message : String(error);
      if (attempt === 0 && (name === "InvalidStateError" || /closing|closed/i.test(msg))) {
        dbPromise = null;
        continue;
      }
      throw error;
    }
  }
  throw new Error("IndexedDB transaction failed");
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  return runIdb(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      }),
  );
}

async function idbPut<T>(storeName: string, key: string, value: T): Promise<void> {
  return runIdb(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  return runIdb(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

async function idbHas(storeName: string, key: string): Promise<boolean> {
  return runIdb(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).count(key);
        req.onsuccess = () => resolve((req.result ?? 0) > 0);
        req.onerror = () => reject(req.error);
      }),
  );
}

function countCards(node: BoardNode): number {
  let count = (node.freeCards ?? []).length;
  for (const col of node.columns ?? []) count += (col.cards ?? []).length;
  return count;
}

function summarizeBoard(doc: BoardDoc): BoardSummary {
  return {
    id: doc.id,
    title: doc.root?.title || doc.title || "Untitled board",
    color: doc.color || doc.root?.color || "sky",
    createdAt: doc.createdAt || Date.now(),
    updatedAt: doc.updatedAt || Date.now(),
    columns: (doc.root?.columns ?? []).length,
    cards: countCards(doc.root),
  };
}

function createEmptyIndex(lang: Language): WorkspaceIndex {
  const now = Date.now();
  return {
    version: 1,
    name: lang === "zh-CN" ? "我的工作空间" : "My workspace",
    boardOrder: [],
    recent: [],
    summaries: {},
    createdAt: now,
    updatedAt: now,
  };
}

async function getOrCreateIndex(lang: Language): Promise<WorkspaceIndex> {
  const stored = await idbGet<WorkspaceIndex>(STORE_META, "index");
  if (stored && typeof stored === "object" && stored.summaries) {
    return stored;
  }
  const fresh = createEmptyIndex(lang);
  await idbPut(STORE_META, "index", fresh);
  return fresh;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mime });
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not encode asset"));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const bin = atob(match[2].replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return { mime, bytes };
}

function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.top = "-9999px";
    document.body.appendChild(input);

    let settled = false;
    const done = (file: File | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", onFocus);
      input.remove();
      resolve(file);
    };

    const onFocus = () => {
      window.setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) done(null);
      }, 350);
    };

    input.addEventListener("change", () => {
      done(input.files && input.files[0] ? input.files[0] : null);
    });
    input.addEventListener("cancel", () => done(null));
    window.addEventListener("focus", onFocus);
    input.click();
  });
}

function readSavedLanguage(): Language {
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === "zh-CN" || saved === "en") return saved;
    if (navigator.language.toLowerCase().startsWith("zh")) return "zh-CN";
  } catch {
    /* ignore */
  }
  return "en";
}

function readSavedTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

async function readAssetBytesInternal(asset: string): Promise<Uint8Array | null> {
  const safe = String(asset || "").split(/[\\/]/).pop() || "";
  if (!safe) return null;
  const cached = await idbGet<ArrayBuffer | Uint8Array>(STORE_ASSETS, safe);
  if (cached) {
    return cached instanceof Uint8Array ? cached : new Uint8Array(cached);
  }
  if (remoteAssetFetcher) {
    let pending = inFlightAssetDownloads.get(safe);
    if (!pending) {
      pending = (async () => {
        const downloaded = await remoteAssetFetcher!(safe);
        if (downloaded && downloaded.byteLength > 0) {
          await idbPut(STORE_ASSETS, safe, downloaded.buffer.slice(downloaded.byteOffset, downloaded.byteOffset + downloaded.byteLength));
          return downloaded;
        }
        return null;
      })().finally(() => {
        inFlightAssetDownloads.delete(safe);
      });
      inFlightAssetDownloads.set(safe, pending);
    }
    return pending;
  }
  return null;
}

export function createWebBridge(): MilaBridge {
  let currentLang: Language = readSavedLanguage();

  // Request persistent storage on iOS/mobile browsers when available so cached notes are less likely to be evicted.
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }

  const importImageData = async (dataUrl: string, name: string): Promise<AssetPickResult | null> => {
    const parsed = dataUrlToBytes(dataUrl);
    if (!parsed) return null;
    const ext = EXT_BY_MIME[parsed.mime] || extFromName(name) || ".png";
    if (parsed.bytes.byteLength <= 0 || parsed.bytes.byteLength > MAX_IMAGE_BYTES) return null;
    const asset = `img_${randomHex(6)}${ext}`;
    await idbPut(STORE_ASSETS, asset, parsed.bytes.buffer.slice(parsed.bytes.byteOffset, parsed.bytes.byteOffset + parsed.bytes.byteLength));
    return { asset, dataUrl, name: name || `image${ext}` };
  };

  const importFileData = async (bytes: Uint8Array, name: string): Promise<PdfPickResult | null> => {
    if (!bytes || bytes.byteLength <= 0 || bytes.byteLength > MAX_PDF_BYTES) return null;
    const rawName = (name || "document.pdf").split(/[\\/]/).pop() || "document.pdf";
    const ext = extFromName(rawName);
    const format: FileFormat = ext === ".epub" ? "epub" : "pdf";
    const finalExt = format === "epub" ? ".epub" : ".pdf";
    const asset = `${format}_${randomHex(6)}${finalExt}`;
    await idbPut(STORE_ASSETS, asset, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    return { asset, name: rawName.slice(0, 140), size: bytes.byteLength, format };
  };

  const bridge: MilaBridge = {
    platform: "web",
    get language() {
      return currentLang;
    },
    setLanguage: async (value: Language) => {
      currentLang = value;
      try {
        window.localStorage.setItem(LANG_KEY, value);
      } catch {
        /* ignore */
      }
    },
    workspace: {
      load: async () => {
        const index = await getOrCreateIndex(currentLang);
        return { dir: "IndexedDB (PWA Offline Storage)", index };
      },
      rename: async (name: string) => {
        const index = await getOrCreateIndex(currentLang);
        index.name = String(name || "").trim().slice(0, 60) || index.name;
        index.updatedAt = Date.now();
        await idbPut(STORE_META, "index", index);
        return { index };
      },
      setBoardOrder: async (order: string[]) => {
        const index = await getOrCreateIndex(currentLang);
        const existing = new Set(index.boardOrder);
        const next: string[] = [];
        for (const id of order) {
          if (existing.has(id) && !next.includes(id)) next.push(id);
        }
        for (const id of index.boardOrder) {
          if (!next.includes(id)) next.push(id);
        }
        index.boardOrder = next;
        index.updatedAt = Date.now();
        await idbPut(STORE_META, "index", index);
        return { index };
      },
      choose: async () => ({ dir: null }),
      reveal: async () => false,
    },
    boards: {
      create: async (payload) => {
        const id = `b_${randomHex(6)}`;
        const now = Date.now();
        const rootBoard = structuredClone(payload.root);
        if (!rootBoard.id) rootBoard.id = `root_${id}`;
        rootBoard.title = payload.title || rootBoard.title || (currentLang === "zh-CN" ? "未命名画板" : "Untitled board");
        rootBoard.columns = Array.isArray(rootBoard.columns) ? rootBoard.columns : [];
        rootBoard.freeCards = Array.isArray(rootBoard.freeCards) ? rootBoard.freeCards : [];
        rootBoard.connectors = Array.isArray(rootBoard.connectors) ? rootBoard.connectors : [];
        const doc: BoardDoc = {
          version: 1,
          id,
          title: rootBoard.title,
          color: payload.color || rootBoard.color || "sky",
          root: rootBoard,
          views: {},
          createdAt: now,
          updatedAt: now,
        };
        await idbPut(STORE_BOARDS, id, doc);
        const index = await getOrCreateIndex(currentLang);
        index.boardOrder = [id, ...index.boardOrder.filter((x) => x !== id)];
        index.recent = [id, ...index.recent.filter((x) => x !== id)].slice(0, 12);
        index.summaries[id] = summarizeBoard(doc);
        index.updatedAt = now;
        await idbPut(STORE_META, "index", index);
        return { index, doc };
      },
      load: async (id: string) => {
        const doc = await idbGet<BoardDoc>(STORE_BOARDS, id);
        if (!doc || !doc.root) throw new Error("Board not found");
        return structuredClone(doc);
      },
      save: async (payload) => {
        const now = Date.now();
        const updatedAt =
          payload.preserveUpdatedAt && typeof payload.doc.updatedAt === "number" && payload.doc.updatedAt > 0
            ? payload.doc.updatedAt
            : now;
        const prev = await idbGet<BoardDoc>(STORE_BOARDS, payload.id);
        const doc: BoardDoc = {
          ...structuredClone(payload.doc),
          id: payload.id,
          title: payload.doc.root?.title || payload.doc.title || "Untitled board",
          color: payload.doc.color || payload.doc.root?.color || "sky",
          createdAt: prev?.createdAt || payload.doc.createdAt || now,
          updatedAt,
        };
        await idbPut(STORE_BOARDS, payload.id, doc);
        const index = await getOrCreateIndex(currentLang);
        index.summaries[payload.id] = summarizeBoard(doc);
        if (!index.boardOrder.includes(payload.id)) index.boardOrder.unshift(payload.id);
        if (!payload.preserveUpdatedAt) {
          index.recent = [payload.id, ...index.recent.filter((x) => x !== payload.id)].slice(0, 12);
        }
        index.updatedAt = Math.max(index.updatedAt || 0, updatedAt);
        await idbPut(STORE_META, "index", index);
        return { index, updatedAt };
      },
      delete: async (id: string) => {
        await idbDelete(STORE_BOARDS, id);
        const index = await getOrCreateIndex(currentLang);
        index.boardOrder = index.boardOrder.filter((x) => x !== id);
        index.recent = index.recent.filter((x) => x !== id);
        delete index.summaries[id];
        index.updatedAt = Date.now();
        await idbPut(STORE_META, "index", index);
        return { index };
      },
    },
    assets: {
      pickImage: async () => {
        const file = await pickLocalFile("image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp,image/avif,image/*");
        if (!file) return null;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error ?? new Error("Failed to read image"));
          reader.readAsDataURL(file);
        });
        return importImageData(dataUrl, file.name);
      },
      importImage: async () => null,
      importImageData,
      read: async (asset: string) => {
        const bytes = await readAssetBytesInternal(asset);
        if (!bytes) return null;
        return bytesToDataUrl(bytes, mimeForAsset(asset));
      },
      pickPdf: async () => {
        const file = await pickLocalFile(".pdf,.epub,application/pdf,application/epub+zip");
        if (!file) return null;
        const ab = await file.arrayBuffer();
        return importFileData(new Uint8Array(ab), file.name);
      },
      importPdf: async () => null,
      importPdfData: importFileData,
      pickFile: async () => {
        const file = await pickLocalFile(".pdf,.epub,application/pdf,application/epub+zip");
        if (!file) return null;
        const ab = await file.arrayBuffer();
        return importFileData(new Uint8Array(ab), file.name);
      },
      importFile: async () => null,
      importFileData,
      parseEpub: async (asset: string) => {
        const bytes = await readAssetBytesInternal(asset);
        if (!bytes) return null;
        return parseEpubBytes(bytes);
      },
      readBinary: async (asset: string) => readAssetBytesInternal(asset),
      has: async (asset: string) => {
        const safe = String(asset || "").split(/[\\/]/).pop() || "";
        if (!safe) return false;
        return idbHas(STORE_ASSETS, safe);
      },
      writeBinary: async (asset: string, bytes: Uint8Array) => {
        const safe = String(asset || "").split(/[\\/]/).pop() || "";
        if (!safe || !bytes || bytes.byteLength === 0) return false;
        await idbPut(STORE_ASSETS, safe, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        return true;
      },
    },
    files: {
      getPath: () => "",
    },
    shell: {
      openExternal: async (url: string) => {
        if (/^(https?:|mailto:)/i.test(url)) {
          window.open(url, "_blank", "noopener,noreferrer");
          return true;
        }
        return false;
      },
    },
    app: {
      info: async () => ({
        version: "0.4.0",
        workspaceDir: "IndexedDB (PWA)",
        platform: "web",
      }),
    },
    window: {
      minimize: async () => false,
      toggleMaximize: async () => false,
      isMaximized: async () => false,
      getZoom: async () => 1,
      setZoom: async () => 1,
      getTheme: async () => readSavedTheme(),
      setTheme: async (theme: ThemeMode) => {
        try {
          window.localStorage.setItem(THEME_KEY, theme);
        } catch {
          /* ignore */
        }
        return theme;
      },
      close: async () => false,
      closeNow: async () => false,
      onBeforeClose: () => () => {},
      onMaximizedChange: () => () => {},
      onZoomChange: () => () => {},
    },
  };

  return bridge;
}

export function installWebBridgeIfNeeded(): boolean {
  if (typeof window === "undefined") return false;
  if (window.mila) return false;
  window.mila = createWebBridge();
  return true;
}
