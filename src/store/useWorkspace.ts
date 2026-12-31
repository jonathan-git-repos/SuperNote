import { tr, isChinese, applyLanguage, type Language } from "../lib/i18n";
import { create } from "zustand";
import {
  commitAppliedBoardRevs,
  consumeSyncHashFromUrl,
  getSyncConfig,
  getSyncMetaSnapshot,
  isSyncConfigured,
  markBoardDeletedForSync,
  markBoardDirtyForSync,
  resetSyncStateForForcePull,
  runCloudSync,
  saveSyncConfig,
  type SyncConfig,
  type SyncStatusSnapshot,
} from "../lib/sync";
import type {
  BoardDoc,
  BoardNode,
  Camera,
  Card,
  CardColor,
  ColumnTone,
  Connector,
  ConnectorLineStyle,
  ConnectorSide,
  FileFormat,
  MilaBridge,
  PdfAnnotation,
  PdfHighlightColor,
  Selection,
  ThemeMode,
  WorkspaceIndex,
} from "../types";
import {
  clamp,
  cloneBoardWithNewIds,
  cloneCardWithNewIds,
  COLUMN_WIDTH,
  createCalendar,
  createColumn,
  createDoc,
  createFolder,
  createFreeCard,
  createImage,
  createLink,
  createNote,
  createPdf,
  createTodo,
  currentBoard,
  findCardInBoard,
  findItemLocation,
  FOLDER_SIZE,
  formatRelativeTime,
  hasConnectableEndpoint,
  NOTE_WIDTH,
  normalizeBoardDoc,
  normalizeUrl,
  resolveChain,
  round,
  topColumnY,
  uid,
} from "../lib/model";
import { findPdfInTree, inferFileFormat, pdfTitleFromName } from "../lib/pdf";
import { buildBlankBoard } from "../lib/templates";
import { snapColumnPosition } from "../lib/columnSnap";

export type ViewMode = "home" | "board";
export type SaveStatus = "saved" | "saving" | "error";
export type ToolCardType = Card["type"];

export interface FocusRequest {
  cardId: string;
  field: "title" | "body" | "item" | "url" | "caption";
  itemId?: string;
  nonce: number;
}

export interface ToastState {
  id: number;
  message: string;
}

export interface PdfJumpTarget {
  pdfId: string;
  page: number;
  annotationId?: string;
  nonce: number;
}

export interface PendingDocInsert {
  docId: string;
  markdown: string;
  inline?: boolean;
  nonce: number;
}

interface HistoryState {
  past: BoardNode[];
  future: BoardNode[];
}

interface StoreState {
  ready: boolean;
  bootError: string | null;
  info: { version: string; workspaceDir: string; platform: string } | null;
  index: WorkspaceIndex | null;
  view: ViewMode;
  doc: BoardDoc | null;
  pathIds: string[];
  history: HistoryState;
  selection: Selection;
  /** Ids of free-canvas cards/folders currently multi-selected. */
  selectedCardIds: string[];
  /** Ids of columns currently multi-selected (for group move, align, recolor, duplicate, delete). */
  selectedColumnIds: string[];
  selectedConnectorIds: string[];
  /** When false (default), left-dragging blank canvas draws a box selection; when true, left-dragging pans. */
  panMode: boolean;
  language: Language;
  setLanguage: (language: Language) => Promise<void>;
  theme: ThemeMode;
  canvasBackground: "solid" | "dots";
  setCanvasBackground: (value: "solid" | "dots") => void;
  saveStatus: SaveStatus;
  syncConfig: SyncConfig;
  syncStatus: SyncStatusSnapshot;
  updateSyncConfig: (patch: Partial<SyncConfig>) => void;
  syncNow: (silent?: boolean) => Promise<boolean>;
  forcePullFromCloud: () => Promise<boolean>;
  editBase: BoardNode | null;
  focusRequest: FocusRequest | null;
  toast: ToastState | null;
  viewport: { w: number; h: number };
  /** Id of the long-form note (doc card) currently open in its own full page editor, if any. */
  openDocId: string | null;
  /** Id of the PDF card currently open in the PDF reader & annotator, if any. */
  openPdfId: string | null;
  /** One-shot navigation request for jumping the PDF reader to a page/annotation. */
  pdfJumpTarget: PdfJumpTarget | null;
  /** One-shot Markdown citation insertion request targeted at an open DocPage. */
  pendingDocInsert: PendingDocInsert | null;

  init: () => Promise<void>;
  setViewport: (w: number, h: number) => void;
  createBlankBoard: () => Promise<string | null>;
  openBoard: (id: string) => Promise<void>;
  goToRoot: () => void;
  goHome: () => Promise<void>;
  deleteBoard: (id: string) => Promise<void>;
  renameBoard: (id: string, title: string) => Promise<void>;
  renameWorkspace: (name: string) => Promise<void>;
  enterFolder: (cardId: string) => void;
  navigateToPath: (ids: string[]) => void;

  select: (selection: Selection) => void;
  toggleSelectFreeCard: (cardId: string) => void;
  toggleSelectColumn: (columnId: string) => void;
  setSelectedFreeCards: (cardIds: string[]) => void;
  setMultiSelection: (cardIds: string[], columnIds?: string[], connectorIds?: string[]) => void;
  addFreeConnector: (x: number, y: number) => void;
  detachConnectorEnd: (id: string, end: "from" | "to", x: number, y: number) => void;
  setConnectorBend: (id: string, bend: number) => void;
  setPanMode: (active: boolean) => void;
  setTheme: (theme: ThemeMode, persist?: boolean) => void;
  toggleTheme: () => void;
  clearSelection: () => void;
  beginEdit: () => void;
  endEdit: () => void;
  applyChange: (
    mutator: (board: BoardNode, root: BoardNode) => void,
    options?: { base?: BoardNode | null; textEdit?: boolean; keepEditBase?: boolean },
  ) => boolean;
  updateCard: (
    cardId: string,
    columnId: string | undefined,
    mutate: (card: Card) => void,
    textEdit?: boolean,
  ) => boolean;
  updateDayPlan: (cardId: string, day: string, text: string) => boolean;
  /**
   * Live-update a long-form note (doc card) while its page editor is open. Every call between
   * `beginEdit()` and `endEdit()` shares the same undo snapshot, so a whole editing session is one step.
   */
  updateDoc: (cardId: string, patch: { title?: string; markdown?: string }) => boolean;
  /** Open a doc card in the separate full-page note editor. */
  openDoc: (cardId: string) => void;
  closeDoc: () => void;
  /** Open a PDF card in the PDF reader (optionally alongside a sibling doc or jumping to a page/annotation). */
  openPdf: (cardId: string, options?: { docId?: string | null; page?: number; annotationId?: string }) => void;
  closePdf: () => void;
  closeAllReaders: () => void;
  setSplitDoc: (docId: string | null) => void;
  createSplitDoc: (title?: string) => string | null;
  jumpToPdfCitation: (pdfId: string, page: number, annotationId?: string) => boolean;
  clearPdfJumpTarget: () => void;
  citeToDoc: (docId: string, markdown: string, inline?: boolean) => void;
  clearPendingDocInsert: () => void;
  addPdfAnnotation: (
    pdfId: string,
    input: Omit<PdfAnnotation, "id" | "createdAt" | "updatedAt">,
  ) => PdfAnnotation | null;
  updatePdfAnnotation: (
    pdfId: string,
    annotationId: string,
    patch: Partial<Pick<PdfAnnotation, "note" | "color" | "quote">>,
    textEdit?: boolean,
  ) => boolean;
  deletePdfAnnotation: (pdfId: string, annotationId: string) => boolean;
  updatePdfMeta: (
    pdfId: string,
    patch: { title?: string; pageCount?: number; lastPage?: number; lastChapter?: number; asset?: string; fileName?: string; format?: FileFormat },
    silent?: boolean,
  ) => void;
  choosePdfForCard: (cardId: string, columnId?: string) => Promise<void>;
  renameCurrentBoard: (title: string) => void;
  addFreeNoteAt: (worldX: number, worldY: number) => void;
  addAtCenter: (type: ToolCardType | "column") => Promise<void>;
  /**
   * Drop a new card at a world point on the free canvas (centred on the pointer).
   * For image/pdf cards, pass `presetAsset` (and optional `presetName`) when already imported.
   */
  addFreeCardAt: (
    type: ToolCardType,
    worldX: number,
    worldY: number,
    presetAsset?: string,
    presetName?: string,
  ) => Promise<void>;
  /** Add a card to a column; `index` is the slot (before the card currently at that index), omitted = append. */
  addCardToColumn: (
    columnId: string,
    type: ToolCardType,
    index?: number,
    presetAsset?: string,
    presetName?: string,
  ) => Promise<void>;
  /** Create a column with its top-left corner near a world point (toolbar drag & drop). */
  addColumnAt: (worldX: number, worldY: number, positioned?: boolean) => void;
  addColumnAtEnd: () => void;
  addTodoItem: (cardId: string, columnId: string | undefined, afterItemId?: string) => void;
  moveFreeCard: (cardId: string, x: number, y: number) => void;
  moveFreeCards: (updates: Array<{ id: string; x: number; y: number }>, toastMessage?: string) => void;
  moveBoardItems: (
    cardUpdates: Array<{ id: string; x: number; y: number }>,
    columnUpdates: Array<{ id: string; x: number; y: number }>,
    toastMessage?: string,
    lineUpdates?: Array<{ id: string; dx: number; dy: number }>,
  ) => void;
  batchSetColor: (color: CardColor) => void;
  captureSelection: (center?: (id: string) => Connector["fromPoint"]) => BoardNode | null;
  pasteSelection: (snapshot: BoardNode, dx: number, dy: number) => void;
  batchDuplicate: () => void;
  /** Move a card into a column at an index, or out onto the free canvas. Works for cards from either place. */
  moveCardTo: (
    cardId: string,
    target: { kind: "column"; columnId: string; index: number } | { kind: "free"; x: number; y: number },
  ) => void;
  /** Move any sibling cards, columns, and their internal connectors into a target Board without entering it. */
  moveItemsIntoFolder: (
    targetFolderId: string,
    items: { cardIds?: string[]; columnIds?: string[]; connectorIds?: string[] },
  ) => boolean;
  moveColumn: (columnId: string, x: number, y: number) => void;
  toggleColumnCollapsed: (columnId: string) => void;
  /**
   * Link two cards on the current board. Cards can have many incoming and outgoing lines; only an
   * identical from/side → to/side connection is rejected ("exists").
   */
  addConnector: (fromId: string, fromSide: ConnectorSide, toId: string, toSide: ConnectorSide) => "added" | "exists" | "invalid";
  reverseConnector: (connectorId: string) => void;
  /** Restyle a connector: color (null = default), thickness (1–8 px) and solid/dashed/dotted. */
  updateConnector: (
    connectorId: string,
    patch: { color?: string | null; width?: number; lineStyle?: ConnectorLineStyle },
  ) => void;
  /**
   * Drag one end of an existing connector to another card / another edge.
   * `end` = "from" (tail) or "to" (arrow head); the other end stays where it is.
   */
  moveConnectorEndpoint: (
    connectorId: string,
    end: "from" | "to",
    cardId: string,
    side: ConnectorSide,
  ) => "updated" | "unchanged" | "exists" | "invalid";
  deleteSelection: () => void;
  duplicateCard: (cardId: string, columnId?: string) => void;
  chooseImageForCard: (cardId: string, columnId?: string) => Promise<void>;
  setCamera: (camera: Camera) => void;
  undo: () => void;
  redo: () => void;
  saveNow: () => Promise<void>;
  flushSave: () => Promise<void>;
  showToast: (message: string) => void;
  requestFocus: (cardId: string, field: FocusRequest["field"], itemId?: string) => void;
  clearFocus: () => void;
}

function bridge(): MilaBridge {
  if (!window.mila) throw new Error(tr("Start SuperNote in Electron to access desktop features.", "Mila 桌面桥接不可用，请通过 Electron 启动应用。"));
  return window.mila;
}

let saveTimer: number | null = null;
let syncTimer: number | null = null;
let toastTimer: number | null = null;
let changeVersion = 0;
let contentVersion = 0;
let syncedContentVersion = 0;
let savedVersion = 0;
let focusNonce = 0;
let pdfJumpNonce = 0;
let docInsertNonce = 0;
let inFlightSave: Promise<void> | null = null;
let inFlightSync: Promise<boolean> | null = null;
let needsAnotherSave = false;

function scheduleSync(): void {
  if (!isSyncConfigured()) return;
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    void useWorkspace.getState().syncNow(true);
  }, 2400);
}

function scheduleSave(contentChanged = true): void {
  if (contentChanged) contentVersion += 1;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void useWorkspace.getState().saveNow();
  }, 450);
}

function clearSaveTimer(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
}

async function flushSaveQueue(): Promise<void> {
  do {
    needsAnotherSave = false;
    // Never overwrite disk/IndexedDB with stale in-memory state while cloud sync is running!
    if (inFlightSync) {
      await inFlightSync.catch(() => undefined);
      if (changeVersion === savedVersion) return;
    }
    const state = useWorkspace.getState();
    if (!state.doc) return;
    const version = changeVersion;
    const savedContentVer = contentVersion;
    const snapshot = structuredClone(state.doc);
    try {
      const res = await bridge().boards.save({ id: snapshot.id, doc: snapshot });
      useWorkspace.setState({ index: res.index });
      if (savedContentVer > syncedContentVersion) {
        syncedContentVersion = savedContentVer;
        markBoardDirtyForSync(snapshot.id);
        const meta = getSyncMetaSnapshot();
        useWorkspace.setState((s) => ({
          syncStatus: { ...s.syncStatus, pendingCount: meta.pendingCount },
        }));
        scheduleSync();
      }
      if (version === changeVersion) {
        savedVersion = version;
        useWorkspace.setState({ saveStatus: "saved" });
      } else {
        needsAnotherSave = true;
      }
    } catch (error) {
      console.error(tr("[SuperNote] Save failed", "[Mila] 保存失败"), error);
      useWorkspace.setState({ saveStatus: "error" });
      useWorkspace.getState().showToast(tr("Could not save. Check disk space and folder permissions.", "保存失败，请检查磁盘空间或文件权限"));
      return;
    }
  } while (needsAnotherSave);
}

/** Shared defaults for the temporary preview and the committed card. */
export function createToolCard(
  type: ToolCardType,
  asset = "",
  fileName = "",
  format?: FileFormat,
): { card: Card; focusField: FocusRequest["field"] | null } {
  switch (type) {
    case "note":
      return { card: createNote("", "", "white"), focusField: "body" };
    case "calendar":
      return { card: createCalendar(), focusField: null };
    case "todo":
      return { card: createTodo("", [["", false]], "white"), focusField: "title" };
    case "link":
      return { card: createLink("", "", "", "white"), focusField: "url" };
    case "folder":
      return { card: createFolder(tr("Board", "新建文件夹"), undefined, "white"), focusField: null };
    case "doc":
      return { card: createDoc("", "", "white"), focusField: "title" };
    case "image":
      return { card: createImage(asset, "", "white"), focusField: null };
    case "pdf":
      return { card: createPdf(asset, "", fileName, "white", format), focusField: null };
  }
}

async function buildToolCard(type: ToolCardType, presetAsset?: string, presetName?: string) {
  if (type === "image" && !presetAsset) {
    try {
      const picked = await bridge().assets.pickImage();
      return picked ? createToolCard(type, picked.asset, picked.name) : null;
    } catch (error) {
      console.error(tr("[SuperNote] Image selection failed", "[Mila] 选择图片失败"), error);
      useWorkspace.getState().showToast(tr("Could not select the image", "选择图片失败"));
      return null;
    }
  }
  if (type === "pdf" && !presetAsset) {
    try {
      const assetsApi = bridge().assets;
      const picked = assetsApi.pickFile ? await assetsApi.pickFile() : await assetsApi.pickPdf();
      return picked ? createToolCard(type, picked.asset, picked.name, picked.format) : null;
    } catch (error) {
      console.error(tr("[SuperNote] File selection failed", "[SuperNote] 选择文件失败"), error);
      useWorkspace.getState().showToast(tr("Could not select the file", "选择文件失败"));
      return null;
    }
  }
  const fmt = type === "pdf" ? inferFileFormat(presetName || presetAsset) : undefined;
  return createToolCard(type, presetAsset ?? "", presetName ?? "", fmt);
}

export function placeToolCard(card: Card, worldX: number, worldY: number) {
  const type = card.type;
  const isTile = type === "folder" || type === "pdf";
  const width = isTile ? FOLDER_SIZE : type === "note" || type === "image" ? NOTE_WIDTH : COLUMN_WIDTH;
  return createFreeCard(card, round(worldX - width / 2), round(worldY - (isTile ? 50 : 46)), width);
}

function cameraOf(state: Pick<StoreState, "doc" | "pathIds">): Camera | null {
  if (!state.doc) return null;
  const boardId = state.pathIds[state.pathIds.length - 1] ?? state.doc.root.id;
  if (boardId === state.doc.root.id) return state.doc.view ?? null;
  return state.doc.views?.[boardId] ?? null;
}

export function selectCurrentBoard(state: Pick<StoreState, "doc" | "pathIds">): BoardNode | null {
  if (!state.doc) return null;
  return currentBoard(state.doc.root, state.pathIds);
}

export function selectCamera(state: Pick<StoreState, "doc" | "pathIds">): Camera | null {
  return cameraOf(state);
}

export function selectFocusRequest(state: Pick<StoreState, "focusRequest">): FocusRequest | null {
  return state.focusRequest;
}

function uniqueTitle(base: string, index: WorkspaceIndex): string {
  const titles = new Set(Object.values(index.summaries).map((s) => s.title));
  if (!titles.has(base)) return base;
  let n = 2;
  while (titles.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage?.getItem("mila:theme");
    return saved === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function applyDocumentTheme(theme: ThemeMode): void {
  try {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = theme;
    window.localStorage?.setItem("mila:theme", theme);
  } catch {
    /* ignore in node test env */
  }
}

export const useWorkspace = create<StoreState>((set, get) => ({
  ready: false,
  bootError: null,
  info: null,
  index: null,
  view: "home",
  doc: null,
  pathIds: [],
  history: { past: [], future: [] },
  selection: null,
  selectedCardIds: [],
  selectedColumnIds: [], selectedConnectorIds: [],
  panMode: false,
  language: isChinese() ? "zh-CN" : "en",
  setLanguage: async (language) => {
    try {
      await window.mila?.setLanguage?.(language);
      applyLanguage(language);
      set({ language, toast: null });
    } catch {
      get().showToast(tr("Could not save the language preference.", "无法保存语言设置。"));
    }
  },
  theme: readInitialTheme(),
  canvasBackground: (() => {
    try { return window.localStorage?.getItem("supernote:background") === "solid" ? "solid" : "dots"; }
    catch { return "dots"; }
  })(),
  setCanvasBackground: (canvasBackground) => {
    set({ canvasBackground });
    try { window.localStorage?.setItem("supernote:background", canvasBackground); }
    catch { get().showToast(tr("Background changed but the preference could not be saved", "当前已切换背景，无法保存偏好设置")); }
  },
  saveStatus: "saved",
  syncConfig: getSyncConfig(),
  syncStatus: (() => {
    const cfg = getSyncConfig();
    const meta = getSyncMetaSnapshot();
    return {
      state: isSyncConfigured(cfg) ? "idle" : "disabled",
      lastSyncAt: meta.lastSyncAt,
      lastError: null,
      pendingCount: meta.pendingCount,
    } as SyncStatusSnapshot;
  })(),
  updateSyncConfig: (patch) => {
    const next = saveSyncConfig(patch);
    const meta = getSyncMetaSnapshot();
    set((s) => ({
      syncConfig: next,
      syncStatus: {
        ...s.syncStatus,
        state: isSyncConfigured(next) ? (s.syncStatus.state === "disabled" ? "idle" : s.syncStatus.state) : "disabled",
        lastError: isSyncConfigured(next) ? s.syncStatus.lastError : null,
        pendingCount: meta.pendingCount,
      },
    }));
  },
  syncNow: async (silent = false) => {
    const cfg = getSyncConfig();
    if (!isSyncConfigured(cfg)) {
      set((s) => ({ syncStatus: { ...s.syncStatus, state: "disabled", lastError: null } }));
      return false;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      set((s) => ({ syncStatus: { ...s.syncStatus, state: "offline" } }));
      if (!silent) get().showToast(tr("Offline — changes will sync when back online", "当前离线，联网后将自动同步"));
      return false;
    }
    if (inFlightSync) return inFlightSync;
    inFlightSync = (async () => {
      try {
        clearSaveTimer();
        await get().flushSave();
        const preSyncContentVersion = contentVersion;
        set((s) => ({ syncStatus: { ...s.syncStatus, state: "syncing", lastError: null } }));
        const api = bridge();
        const result = await runCloudSync(api);
        const stateNow = get();
        const nextIndex = result.index ?? stateNow.index;
        const currentDocId = stateNow.doc?.id ?? null;

        if (nextIndex) {
          const targetPrimaryId =
            result.primaryBoardId && nextIndex.summaries[result.primaryBoardId]
              ? result.primaryBoardId
              : nextIndex.recent[0] ?? nextIndex.boardOrder[0] ?? null;

          if (targetPrimaryId && currentDocId !== targetPrimaryId) {
            clearSaveTimer();
            const reloaded = normalizeBoardDoc(await api.boards.load(targetPrimaryId));
            savedVersion = changeVersion;
            syncedContentVersion = contentVersion;
            set({
              index: nextIndex,
              doc: reloaded,
              pathIds: [reloaded.root.id],
              saveStatus: "saved",
              openDocId: null,
              openPdfId: null,
            });
          } else if (currentDocId && result.pulledBoardIds.includes(currentDocId)) {
            if (contentVersion === preSyncContentVersion) {
              clearSaveTimer();
              const reloaded = normalizeBoardDoc(await api.boards.load(currentDocId));
              const chain = resolveChain(reloaded.root, stateNow.pathIds);
              savedVersion = changeVersion;
              syncedContentVersion = contentVersion;
              set({
                index: nextIndex,
                doc: reloaded,
                pathIds: chain.length > 0 ? chain.map((b) => b.id) : [reloaded.root.id],
                saveStatus: "saved",
              });
            }
          } else if (result.indexUpdated) {
            set({ index: nextIndex });
          }
        }

        // Only commit pulled board revisions AFTER Zustand has reloaded the pulled board into memory!
        if (contentVersion === preSyncContentVersion) {
          commitAppliedBoardRevs(result.appliedRevs);
        }

        const meta = getSyncMetaSnapshot();
        set({
          syncStatus: {
            state: "synced",
            lastSyncAt: meta.lastSyncAt,
            lastError: null,
            pendingCount: meta.pendingCount,
          },
        });
        if (!silent) {
          const pulled = result.pulledBoardIds.length;
          const pushed = result.pushedBoardIds.length;
          get().showToast(
            pulled || pushed
              ? (isChinese() ? `同步完成（拉取 ${pulled} · 上传 ${pushed}）` : `Synced (pulled ${pulled}, pushed ${pushed})`)
              : tr("Already up to date", "已是最新状态"),
          );
        }
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error("[SuperNote] Cloud sync failed", error);
        const meta = getSyncMetaSnapshot();
        set({
          syncStatus: {
            state: typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error",
            lastSyncAt: meta.lastSyncAt,
            lastError: msg,
            pendingCount: meta.pendingCount,
          },
        });
        if (!silent) get().showToast(isChinese() ? `同步失败：${msg}` : `Sync failed: ${msg}`);
        return false;
      } finally {
        inFlightSync = null;
      }
    })();
    return inFlightSync;
  },
  forcePullFromCloud: async () => {
    const cfg = getSyncConfig();
    if (!isSyncConfigured(cfg)) {
      get().showToast(tr("Enable and configure Cloud Sync first", "请先开启并配置云端同步"));
      return false;
    }
    if (inFlightSync) await inFlightSync.catch(() => undefined);
    inFlightSync = (async () => {
      try {
        clearSaveTimer();
        resetSyncStateForForcePull();
        set((s) => ({ syncStatus: { ...s.syncStatus, state: "syncing", lastError: null } }));
        const api = bridge();
        const result = await runCloudSync(api, { forcePullOnly: true });
        const nextIndex = result.index ?? get().index;
        const targetId =
          result.primaryBoardId && nextIndex?.summaries[result.primaryBoardId]
            ? result.primaryBoardId
            : nextIndex?.boardOrder[0] ?? null;
        if (nextIndex && targetId) {
          const reloaded = normalizeBoardDoc(await api.boards.load(targetId));
          savedVersion = changeVersion;
          syncedContentVersion = contentVersion;
          set({
            index: nextIndex,
            doc: reloaded,
            pathIds: [reloaded.root.id],
            saveStatus: "saved",
            openDocId: null,
            openPdfId: null,
          });
        }
        commitAppliedBoardRevs(result.appliedRevs);
        const meta = getSyncMetaSnapshot();
        const rev = targetId ? meta.boardRevs[targetId] : undefined;
        set({
          syncStatus: {
            state: "synced",
            lastSyncAt: meta.lastSyncAt,
            lastError: null,
            pendingCount: 0,
          },
        });
        get().showToast(
          rev
            ? (isChinese() ? `已从云端强制拉取最新画板（rev #${rev}）` : `Pulled latest board from cloud (rev #${rev})`)
            : tr("Pulled latest workspace from cloud", "已从云端强制拉取最新工作区"),
        );
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        const meta = getSyncMetaSnapshot();
        set({
          syncStatus: {
            state: "error",
            lastSyncAt: meta.lastSyncAt,
            lastError: msg,
            pendingCount: meta.pendingCount,
          },
        });
        get().showToast(isChinese() ? `强制拉取失败：${msg}` : `Force pull failed: ${msg}`);
        return false;
      } finally {
        inFlightSync = null;
      }
    })();
    return inFlightSync;
  },
  editBase: null,
  focusRequest: null,
  toast: null,
  viewport: { w: 1200, h: 800 },
  openDocId: null,
  openPdfId: null,
  pdfJumpTarget: null,
  pendingDocInsert: null,

  init: async () => {
    try {
      const api = bridge();
      const [payload, info, savedTheme] = await Promise.all([
        api.workspace.load(),
        api.app.info(),
        api.window?.getTheme ? api.window.getTheme().catch(() => readInitialTheme()) : Promise.resolve(readInitialTheme()),
      ]);
      const theme: ThemeMode = savedTheme === "dark" ? "dark" : "light";
      applyDocumentTheme(theme);
      let index = payload.index;
      let doc: BoardDoc | null = null;
      if (index.boardOrder.length === 0) {
        // First launch: go straight into a clean, empty canvas with the left toolbar.
        const built = buildBlankBoard(tr("Untitled board", "未命名画板"));
        const created = await api.boards.create({ title: built.title, color: built.color, root: built.root });
        index = created.index;
        doc = normalizeBoardDoc(created.doc);
      } else {
        // Always open the single workspace root board directly.
        const recentId = index.recent[0] ?? index.boardOrder[0];
        try {
          doc = normalizeBoardDoc(await api.boards.load(recentId));
        } catch {
          const built = buildBlankBoard(tr("Untitled board", "未命名画板"));
          const created = await api.boards.create({ title: built.title, color: built.color, root: built.root });
          index = created.index;
          doc = normalizeBoardDoc(created.doc);
        }
      }
      savedVersion = changeVersion;
      const autoConfigured = consumeSyncHashFromUrl();
      const syncCfg = getSyncConfig();
      const syncMeta = getSyncMetaSnapshot();
      set({
        ready: true,
        bootError: null,
        info,
        index,
        theme,
        syncConfig: syncCfg,
        syncStatus: {
          state: isSyncConfigured(syncCfg) ? "idle" : "disabled",
          lastSyncAt: syncMeta.lastSyncAt,
          lastError: null,
          pendingCount: syncMeta.pendingCount,
        },
        view: "board",
        doc,
        pathIds: doc ? [doc.root.id] : [],
        history: { past: [], future: [] },
        selection: null,
        selectedCardIds: [],
        selectedColumnIds: [], selectedConnectorIds: [],
        panMode: false,
        saveStatus: "saved",
        editBase: null,
        focusRequest: null,
        openDocId: null,
        openPdfId: null,
        pdfJumpTarget: null,
        pendingDocInsert: null,
      });
      if (isSyncConfigured()) {
        void get().syncNow(!autoConfigured);
      }
    } catch (error) {
      console.error(tr("[SuperNote] Startup failed", "[Mila] 初始化失败"), error);
      set({ ready: true, bootError: error instanceof Error ? error.message : String(error) });
    }
  },

  setViewport: (w, h) => {
    const current = get().viewport;
    if (Math.abs(current.w - w) < 1 && Math.abs(current.h - h) < 1) return;
    set({ viewport: { w, h } });
  },

  createBlankBoard: async () => {
    try {
      const api = bridge();
      // Make sure anything pending from a previously open board is saved first.
      if (get().doc) await get().flushSave();
      const currentIndex = get().index;
      const built = buildBlankBoard(tr("Untitled board", "未命名画板"));
      if (currentIndex) built.root.title = uniqueTitle(built.root.title, currentIndex);
      const res = await api.boards.create({ title: built.root.title, color: built.color, root: built.root });
      const doc = normalizeBoardDoc(res.doc);
      savedVersion = changeVersion;
      set({
        index: res.index,
        view: "board",
        doc,
        pathIds: [doc.root.id],
        history: { past: [], future: [] },
        selection: null,
        selectedCardIds: [],
        selectedColumnIds: [], selectedConnectorIds: [],
        panMode: false,
        saveStatus: "saved",
        editBase: null,
        focusRequest: null,
        openDocId: null,
        openPdfId: null,
        pdfJumpTarget: null,
        pendingDocInsert: null,
      });
      get().showToast(tr("Blank board created", "已新建空白画板"));
      return doc.id;
    } catch (error) {
      console.error(tr("[SuperNote] Board creation failed", "[Mila] 创建画板失败"), error);
      get().showToast(tr("Could not create the board. Please try again.", "创建画板失败，请稍后重试"));
      return null;
    }
  },

  openBoard: async (id) => {
    try {
      if (get().doc) await get().flushSave();
      const api = bridge();
      const raw = await api.boards.load(id);
      const doc = normalizeBoardDoc(raw);
      savedVersion = changeVersion;
      set({
        view: "board",
        doc,
        pathIds: [doc.root.id],
        history: { past: [], future: [] },
        selection: null,
        selectedCardIds: [],
        selectedColumnIds: [], selectedConnectorIds: [],
        panMode: false,
        saveStatus: "saved",
        editBase: null,
        focusRequest: null,
        openDocId: null,
        openPdfId: null,
        pdfJumpTarget: null,
        pendingDocInsert: null,
      });
      if (isSyncConfigured()) {
        void get().syncNow(true);
      }
    } catch (error) {
      console.error(tr("[SuperNote] Open failed", "[Mila] 打开画板失败"), error);
      get().showToast(tr("Could not open the board. The file may be damaged.", "打开画板失败，文件可能已损坏"));
    }
  },

  goToRoot: () => {
    const state = get();
    if (!state.doc) return;
    const rootId = state.doc.root.id;
    const alreadyAtRoot = state.pathIds.length === 1 && state.pathIds[0] === rootId;
    if (alreadyAtRoot && state.openDocId === null && state.openPdfId === null) {
      if (
        state.selection !== null ||
        state.selectedCardIds.length > 0 ||
        state.selectedColumnIds.length > 0 ||
        state.selectedConnectorIds.length > 0
      ) {
        state.clearSelection();
      }
      return;
    }
    set({
      view: "board",
      pathIds: [rootId],
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [],
      selectedConnectorIds: [],
      panMode: false,
      editBase: null,
      focusRequest: null,
      openDocId: null,
      openPdfId: null,
      pdfJumpTarget: null,
      pendingDocInsert: null,
    });
  },

  goHome: async () => {
    get().goToRoot();
  },

  deleteBoard: async (id) => {
    try {
      const res = await bridge().boards.delete(id);
      markBoardDeletedForSync(id);
      scheduleSync();
      const state = get();
      if (state.doc?.id === id) {
        set({
          index: res.index,
          view: "home",
          doc: null,
          pathIds: [],
          history: { past: [], future: [] },
          selection: null,
          selectedCardIds: [],
          selectedColumnIds: [], selectedConnectorIds: [],
          panMode: false,
          editBase: null,
          focusRequest: null,
          openDocId: null,
          openPdfId: null,
          pdfJumpTarget: null,
          pendingDocInsert: null,
        });
      } else {
        set({ index: res.index });
      }
      get().showToast(tr("Board moved to the workspace trash folder", "画板已移到工作区的 trash 文件夹"));
    } catch (error) {
      console.error(tr("[SuperNote] Delete failed", "[Mila] 删除画板失败"), error);
      get().showToast(tr("Could not delete the board", "删除画板失败"));
    }
  },

  renameBoard: async (id, title) => {
    const clean = title.trim() || tr("Untitled board", "未命名画板");
    const state = get();
    if (state.doc?.id === id) {
      get().applyChange((board) => {
        board.title = clean;
      });
      return;
    }
    try {
      const api = bridge();
      const doc = normalizeBoardDoc(await api.boards.load(id));
      doc.root.title = clean;
      doc.title = clean;
      const res = await api.boards.save({ id, doc });
      set({ index: res.index });
      get().showToast((isChinese() ? `已重命名为「${clean}」` : `Renamed to “${clean}”`));
    } catch (error) {
      console.error(tr("[SuperNote] Rename failed", "[Mila] 重命名画板失败"), error);
      get().showToast(tr("Could not rename the board", "重命名失败"));
    }
  },

  renameWorkspace: async (name) => {
    try {
      const res = await bridge().workspace.rename(name);
      set({ index: res.index });
    } catch {
      get().showToast(tr("Could not rename the workspace", "重命名工作区失败"));
    }
  },

  enterFolder: (cardId) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const card = findCardInBoard(board, cardId);
    if (!card || card.type !== "folder") return;
    const ids = [...state.pathIds, card.board.id];
    const chain = resolveChain(state.doc.root, ids);
    set({
      pathIds: chain.map((b) => b.id),
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [], selectedConnectorIds: [],
      panMode: false,
      editBase: null,
      focusRequest: null,
      history: { past: [], future: [] },
      openDocId: null,
      openPdfId: null,
      pdfJumpTarget: null,
      pendingDocInsert: null,
    });
  },

  navigateToPath: (ids) => {
    const state = get();
    if (!state.doc) return;
    const chain = resolveChain(state.doc.root, ids);
    set({
      pathIds: chain.map((b) => b.id),
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [], selectedConnectorIds: [],
      panMode: false,
      editBase: null,
      focusRequest: null,
      openDocId: null,
      openPdfId: null,
      pdfJumpTarget: null,
      pendingDocInsert: null,
    });
  },

  openDoc: (cardId) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const card = findCardInBoard(board, cardId);
    if (!card || card.type !== "doc") return;
    set({ openDocId: cardId, selection: { kind: "card", id: cardId }, selectedCardIds: [], selectedColumnIds: [], selectedConnectorIds: [] });
  },

  closeDoc: () => {
    if (get().openDocId !== null) set({ openDocId: null, pendingDocInsert: null });
  },

  openPdf: (cardId, options = {}) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const card = findCardInBoard(board, cardId);
    if (!card || card.type !== "pdf") return;
    const nextJump =
      options.page !== undefined || options.annotationId !== undefined
        ? { pdfId: cardId, page: Math.max(1, Math.floor(options.page ?? 1)), annotationId: options.annotationId, nonce: ++pdfJumpNonce }
        : null;
    const nextDocId = options.docId !== undefined ? options.docId : state.openDocId;
    const validDocId = nextDocId && findCardInBoard(board, nextDocId)?.type === "doc" ? nextDocId : null;
    set({
      openPdfId: cardId,
      openDocId: validDocId,
      pdfJumpTarget: nextJump,
      selection: { kind: "card", id: cardId },
      selectedCardIds: [],
      selectedColumnIds: [],
      selectedConnectorIds: [],
    });
  },

  closePdf: () => {
    if (get().openPdfId !== null) set({ openPdfId: null, pdfJumpTarget: null });
  },

  closeAllReaders: () => {
    set({ openPdfId: null, openDocId: null, pdfJumpTarget: null, pendingDocInsert: null });
  },

  setSplitDoc: (docId) => {
    const state = get();
    if (!state.doc) return;
    if (!docId) {
      set({ openDocId: null, pendingDocInsert: null });
      return;
    }
    const board = currentBoard(state.doc.root, state.pathIds);
    const card = findCardInBoard(board, docId);
    if (!card || card.type !== "doc") return;
    set({ openDocId: docId });
  },

  createSplitDoc: (title) => {
    const state = get();
    if (!state.doc) return null;
    const board = currentBoard(state.doc.root, state.pathIds);
    const pdfCard = state.openPdfId ? findCardInBoard(board, state.openPdfId) : null;
    const defaultTitle =
      title?.trim() ||
      (pdfCard && pdfCard.type === "pdf" && pdfCard.title.trim()
        ? (isChinese() ? `${pdfCard.title.trim()} - 笔记` : `${pdfCard.title.trim()} Notes`)
        : tr("Untitled document", "未命名笔记"));
    const docCard = createDoc(defaultTitle, "", "white");
    const pdfLoc = state.openPdfId ? findItemLocation(board, state.openPdfId) : null;
    state.applyChange((current) => {
      if (pdfLoc?.column) {
        const col = current.columns.find((c) => c.id === pdfLoc.column!.id);
        if (col) {
          col.cards.splice(pdfLoc.cardIndex + 1, 0, docCard);
          return;
        }
      }
      if (pdfLoc && !pdfLoc.column && pdfLoc.freeIndex >= 0) {
        const anchor = current.freeCards[pdfLoc.freeIndex];
        current.freeCards.push(createFreeCard(docCard, round(anchor.x + anchor.width + 28), round(anchor.y), COLUMN_WIDTH));
        return;
      }
      const cam = cameraOf(state) ?? { x: 56, y: 48, zoom: 1 };
      const { w, h } = state.viewport;
      const cx = (w / 2 - cam.x) / cam.zoom;
      const cy = (h / 2 - cam.y) / cam.zoom;
      current.freeCards.push(createFreeCard(docCard, round(cx - COLUMN_WIDTH / 2), round(cy - 90), COLUMN_WIDTH));
    });
    set({ openDocId: docCard.id });
    state.showToast(tr("Created and opened a new document on this board", "已在当前画布新建并分栏打开笔记"));
    return docCard.id;
  },

  jumpToPdfCitation: (pdfId, page, annotationId) => {
    const state = get();
    if (!state.doc) return false;
    const board = currentBoard(state.doc.root, state.pathIds);
    const local = findCardInBoard(board, pdfId);
    const targetPage = Math.max(1, Math.floor(page || 1));
    if (local && local.type === "pdf") {
      set({
        openPdfId: pdfId,
        pdfJumpTarget: { pdfId, page: targetPage, annotationId, nonce: ++pdfJumpNonce },
      });
      return true;
    }
    const found = findPdfInTree(state.doc.root, pdfId);
    if (found) {
      set({
        pathIds: found.pathIds,
        openPdfId: pdfId,
        openDocId: null,
        pdfJumpTarget: { pdfId, page: targetPage, annotationId, nonce: ++pdfJumpNonce },
        selection: { kind: "card", id: pdfId },
        selectedCardIds: [],
        selectedColumnIds: [],
        selectedConnectorIds: [],
      });
      return true;
    }
    state.showToast(tr("The linked PDF could not be found in this board", "未在此画板中找到对应的 PDF 文件"));
    return false;
  },

  clearPdfJumpTarget: () => {
    if (get().pdfJumpTarget !== null) set({ pdfJumpTarget: null });
  },

  citeToDoc: (docId, markdown, inline = false) => {
    const state = get();
    if (!state.doc || !markdown) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const card = findCardInBoard(board, docId);
    if (!card || card.type !== "doc") return;
    set({
      openDocId: docId,
      pendingDocInsert: { docId, markdown, inline, nonce: ++docInsertNonce },
    });
  },

  clearPendingDocInsert: () => {
    if (get().pendingDocInsert !== null) set({ pendingDocInsert: null });
  },

  addPdfAnnotation: (pdfId, input) => {
    const state = get();
    if (!state.doc) return null;
    const now = Date.now();
    const annotation: PdfAnnotation = {
      id: uid("ann"),
      page: Math.max(1, Math.floor(input.page || 1)),
      kind: input.kind === "area" ? "area" : "text",
      color: input.color,
      rects: (input.rects ?? []).map((r) => ({ x: round(clamp(r.x, 0, 1) * 1000) / 1000, y: round(clamp(r.y, 0, 1) * 1000) / 1000, w: round(clamp(r.w, 0, 1) * 1000) / 1000, h: round(clamp(r.h, 0, 1) * 1000) / 1000 })),
      ...(typeof input.chapterIndex === "number" ? { chapterIndex: Math.max(0, Math.floor(input.chapterIndex)) } : {}),
      ...(input.chapterTitle ? { chapterTitle: input.chapterTitle } : {}),
      ...(typeof input.startOffset === "number" ? { startOffset: Math.max(0, Math.floor(input.startOffset)) } : {}),
      ...(typeof input.endOffset === "number" ? { endOffset: Math.max(0, Math.floor(input.endOffset)) } : {}),
      quote: input.quote,
      note: input.note,
      createdAt: now,
      updatedAt: now,
    };
    const changed = state.applyChange((board) => {
      const card = findCardInBoard(board, pdfId);
      if (!card || card.type !== "pdf") return;
      card.annotations = [...(card.annotations ?? []), annotation];
    });
    return changed ? annotation : null;
  },

  updatePdfAnnotation: (pdfId, annotationId, patch, textEdit = false) =>
    get().applyChange(
      (board) => {
        const card = findCardInBoard(board, pdfId);
        if (!card || card.type !== "pdf") return;
        const ann = (card.annotations ?? []).find((item) => item.id === annotationId);
        if (!ann) return;
        if (patch.note !== undefined) ann.note = patch.note;
        if (patch.color !== undefined) ann.color = patch.color as PdfHighlightColor;
        if (patch.quote !== undefined) ann.quote = patch.quote;
        ann.updatedAt = Date.now();
      },
      textEdit ? { textEdit: true, keepEditBase: true } : {},
    ),

  deletePdfAnnotation: (pdfId, annotationId) =>
    get().applyChange((board) => {
      const card = findCardInBoard(board, pdfId);
      if (!card || card.type !== "pdf") return;
      card.annotations = (card.annotations ?? []).filter((item) => item.id !== annotationId);
    }),

  updatePdfMeta: (pdfId, patch, silent = false) => {
    if (!silent) {
      get().applyChange((board) => {
        const card = findCardInBoard(board, pdfId);
        if (!card || card.type !== "pdf") return;
        if (patch.title !== undefined) card.title = patch.title;
        if (patch.pageCount !== undefined) card.pageCount = patch.pageCount;
        if (patch.lastPage !== undefined) card.lastPage = patch.lastPage;
        if (patch.lastChapter !== undefined) card.lastChapter = patch.lastChapter;
        if (patch.asset !== undefined) card.asset = patch.asset;
        if (patch.fileName !== undefined) card.fileName = patch.fileName;
        if (patch.format !== undefined) card.format = patch.format;
      });
      return;
    }
    const state = get();
    if (!state.doc) return;
    const nextRoot = structuredClone(state.doc.root);
    const board = currentBoard(nextRoot, state.pathIds);
    const card = findCardInBoard(board, pdfId);
    if (!card || card.type !== "pdf") return;
    let dirty = false;
    if (patch.pageCount !== undefined && card.pageCount !== patch.pageCount) {
      card.pageCount = patch.pageCount;
      dirty = true;
    }
    if (patch.lastPage !== undefined && card.lastPage !== patch.lastPage) {
      card.lastPage = patch.lastPage;
      dirty = true;
    }
    if (patch.lastChapter !== undefined && card.lastChapter !== patch.lastChapter) {
      card.lastChapter = patch.lastChapter;
      dirty = true;
    }
    if (!dirty) return;
    const doc: BoardDoc = { ...state.doc, root: nextRoot, updatedAt: Date.now() };
    changeVersion += 1;
    set({ doc, saveStatus: "saving" });
    scheduleSave(true);
  },

  choosePdfForCard: async (cardId, _columnId) => {
    const state = get();
    if (!state.doc) return;
    try {
      const assetsApi = bridge().assets;
      const picked = assetsApi.pickFile ? await assetsApi.pickFile() : await assetsApi.pickPdf();
      if (!picked) return;
      const nextFormat = inferFileFormat(picked.name || picked.asset, picked.format);
      state.updateCard(cardId, undefined, (card) => {
        if (card.type !== "pdf") return;
        card.asset = picked.asset;
        card.fileName = picked.name;
        card.format = nextFormat;
        if (!card.title.trim() || card.title === tr("Untitled PDF", "未命名 PDF") || card.title === tr("Untitled file", "未命名文件")) {
          card.title = pdfTitleFromName(picked.name, nextFormat);
        }
        delete card.pageCount;
        delete card.lastPage;
        delete card.lastChapter;
      });
      state.showToast(tr("File updated", "已更新文件"));
    } catch (error) {
      console.error(tr("[SuperNote] File selection failed", "[SuperNote] 选择文件失败"), error);
      state.showToast(tr("Could not select the file", "选择文件失败"));
    }
  },

  select: (selection) =>
    set({
      selection,
      selectedCardIds: selection?.kind === "card" && !selection.columnId ? [selection.id] : [],
      selectedColumnIds: selection?.kind === "column" ? [selection.id] : [],
      selectedConnectorIds: selection?.kind === "connector" ? [selection.id] : [],
    }),

  toggleSelectFreeCard: (cardId) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    if (!board.freeCards.some((f) => f.card.id === cardId)) return;
    const cards = new Set(state.selectedCardIds);
    const cols = new Set(state.selectedColumnIds);
    if (cards.size === 0 && cols.size === 0 && state.selection) {
      if (state.selection.kind === "card" && !state.selection.columnId && board.freeCards.some((f) => f.card.id === state.selection!.id)) {
        cards.add(state.selection.id);
      } else if (state.selection.kind === "column" && board.columns.some((c) => c.id === state.selection!.id)) {
        cols.add(state.selection.id);
      }
    }
    if (cards.has(cardId)) cards.delete(cardId);
    else cards.add(cardId);
    const nextCards = Array.from(cards);
    const nextCols = Array.from(cols);
    const nextSel: Selection =
      nextCards.length > 0
        ? { kind: "card", id: nextCards[nextCards.length - 1] }
        : nextCols.length > 0
          ? { kind: "column", id: nextCols[nextCols.length - 1] }
          : null;
    set({ selectedCardIds: nextCards, selectedColumnIds: nextCols, selectedConnectorIds: [], selection: nextSel });
  },

  toggleSelectColumn: (columnId) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    if (!board.columns.some((c) => c.id === columnId)) return;
    const cards = new Set(state.selectedCardIds);
    const cols = new Set(state.selectedColumnIds);
    if (cards.size === 0 && cols.size === 0 && state.selection) {
      if (state.selection.kind === "card" && !state.selection.columnId && board.freeCards.some((f) => f.card.id === state.selection!.id)) {
        cards.add(state.selection.id);
      } else if (state.selection.kind === "column" && board.columns.some((c) => c.id === state.selection!.id)) {
        cols.add(state.selection.id);
      }
    }
    if (cols.has(columnId)) cols.delete(columnId);
    else cols.add(columnId);
    const nextCards = Array.from(cards);
    const nextCols = Array.from(cols);
    const nextSel: Selection =
      nextCols.length > 0
        ? { kind: "column", id: nextCols[nextCols.length - 1] }
        : nextCards.length > 0
          ? { kind: "card", id: nextCards[nextCards.length - 1] }
          : null;
    set({ selectedCardIds: nextCards, selectedColumnIds: nextCols, selectedConnectorIds: [], selection: nextSel });
  },

  setSelectedFreeCards: (cardIds) => {
    get().setMultiSelection(cardIds, []);
  },

  setMultiSelection: (cardIds, columnIds = [], connectorIds = []) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const validCards = new Set(board.freeCards.map((f) => f.card.id));
    const validCols = new Set(board.columns.map((c) => c.id));
    const uniqueCards = Array.from(new Set(cardIds)).filter((id) => validCards.has(id));
    const uniqueCols = Array.from(new Set(columnIds)).filter((id) => validCols.has(id));
    const uniqueLines = Array.from(new Set(connectorIds)).filter((id) => board.connectors?.some((c) => c.id === id));
    const nextSel: Selection =
      uniqueCards.length > 0
        ? { kind: "card", id: uniqueCards[uniqueCards.length - 1] }
        : uniqueCols.length > 0
          ? { kind: "column", id: uniqueCols[uniqueCols.length - 1] }
          : uniqueLines.length > 0 ? { kind: "connector", id: uniqueLines[uniqueLines.length - 1] } : null;
    set({ selectedCardIds: uniqueCards, selectedColumnIds: uniqueCols, selectedConnectorIds: uniqueLines, selection: nextSel });
  },

  setPanMode: (active) => set({ panMode: active }),

  setTheme: (theme, persist = true) => {
    const mode: ThemeMode = theme === "dark" ? "dark" : "light";
    applyDocumentTheme(mode);
    set({ theme: mode });
    if (persist) {
      void window.mila?.window?.setTheme?.(mode);
    }
  },

  toggleTheme: () => {
    const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
    get().setTheme(next, true);
    get().showToast(next === "dark" ? tr("Dark mode on", "已切换为暗色模式") : tr("Light mode on", "已切换为亮色模式"));
  },

  clearSelection: () => {
    if (get().selection !== null || get().selectedCardIds.length > 0 || get().selectedColumnIds.length > 0 || get().selectedConnectorIds.length > 0) {
      set({ selection: null, selectedCardIds: [], selectedColumnIds: [], selectedConnectorIds: [] });
    }
  },

  beginEdit: () => {
    const state = get();
    if (!state.doc || state.editBase !== null) return;
    set({ editBase: structuredClone(state.doc.root) });
  },

  endEdit: () => {
    if (get().editBase !== null) set({ editBase: null });
  },

  applyChange: (mutator, options = {}) => {
    const state = get();
    if (!state.doc) return false;
    const before = state.doc.root;
    const base = options.base ?? before;
    const nextRoot = structuredClone(before);
    const target = currentBoard(nextRoot, state.pathIds);
    mutator(target, nextRoot);
    if (JSON.stringify(nextRoot) === JSON.stringify(before)) {
      if (state.editBase !== null && !options.keepEditBase) set({ editBase: null });
      return false;
    }
    if (options.textEdit) {
      // Use the snapshot captured on focus, so an entire text edit is one undo step. With
      // `keepEditBase` (live long-form note editing) that snapshot stays alive for the whole session
      // and is only pushed to history once, no matter how many keystrokes / autosaves happen.
      const editBase = state.editBase ?? base;
      const past = [...state.history.past];
      if (!options.keepEditBase || past[past.length - 1] !== editBase) {
        past.push(editBase);
        if (past.length > 60) past.shift();
      }
      const doc: BoardDoc = {
        ...state.doc,
        root: nextRoot,
        title: nextRoot.title || state.doc.title,
        updatedAt: Date.now(),
      };
      changeVersion += 1;
      set({
        doc,
        history: { past, future: [] },
        editBase: options.keepEditBase ? editBase : null,
        saveStatus: "saving",
      });
      scheduleSave();
      return true;
    }
    const past = [...state.history.past, base];
    if (past.length > 60) past.shift();
    const doc: BoardDoc = {
      ...state.doc,
      root: nextRoot,
      title: nextRoot.title || state.doc.title,
      updatedAt: Date.now(),
    };
    changeVersion += 1;
    set({
      doc,
      history: { past, future: [] },
      editBase: null,
      focusRequest: null,
      saveStatus: "saving",
    });
    scheduleSave();
    return true;
  },

  updateCard: (cardId, _columnId, mutate, textEdit = false) => {
    return get().applyChange(
      (board) => {
        const card = findCardInBoard(board, cardId);
        if (card) mutate(card);
      },
      textEdit ? { textEdit: true } : {},
    );
  },

  updateDayPlan: (cardId, day, text) =>
    get().applyChange(
      (board) => {
        const card = findCardInBoard(board, cardId);
        if (card?.type !== "calendar" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
        if (text === "") delete card.plans[day];
        else card.plans[day] = text;
      },
      { textEdit: true, keepEditBase: true },
    ),

  updateDoc: (cardId, patch) =>
    get().applyChange(
      (board) => {
        const card = findCardInBoard(board, cardId);
        if (!card || card.type !== "doc") return;
        if (patch.title !== undefined) card.title = patch.title;
        if (patch.markdown !== undefined) card.markdown = patch.markdown;
      },
      { textEdit: true, keepEditBase: true },
    ),

  renameCurrentBoard: (title) => {
    const clean = title.trim() || tr("Untitled board", "未命名画板");
    get().applyChange((board) => {
      board.title = clean;
    });
  },

  requestFocus: (cardId, field, itemId) => {
    focusNonce += 1;
    set({ focusRequest: { cardId, field, itemId, nonce: focusNonce } });
  },
  clearFocus: () => {
    if (get().focusRequest !== null) set({ focusRequest: null });
  },

  addFreeNoteAt: (worldX, worldY) => {
    const state = get();
    if (!state.doc) return;
    const card = createNote("", "", "white");
    const free = createFreeCard(card, round(worldX - 26), round(worldY - 20), 264);
    state.applyChange((board) => {
      board.freeCards.push(free);
    });
    set({ selection: { kind: "card", id: card.id } });
    state.requestFocus(card.id, "body");
  },

  addAtCenter: async (type) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const cam = cameraOf(state) ?? { x: 56, y: 48, zoom: 1 };
    const { w, h } = state.viewport;
    const centerX = (w / 2 - cam.x) / cam.zoom;
    const centerY = (h / 2 - cam.y) / cam.zoom;
    const cascade = ((board.freeCards.length % 6) - 2.5) * 22;

    if (type === "column") {
      get().addColumnAtEnd();
      return;
    }

    const built = await buildToolCard(type);
    if (!built) return;
    const { card, focusField } = built;
    const isTile = type === "folder" || type === "pdf";
    const width = isTile ? FOLDER_SIZE : type === "note" || type === "image" ? NOTE_WIDTH : COLUMN_WIDTH;
    const heightGuess = type === "calendar" ? 310 : type === "note" ? 52 : isTile ? FOLDER_SIZE : type === "image" ? 260 : type === "doc" ? 190 : 160;

    const x = round(centerX - width / 2 + cascade);
    const y = round(centerY - heightGuess / 2 + cascade);
    const free = createFreeCard(card, x, y, width);
    state.applyChange((current) => {
      current.freeCards.push(free);
    });
    set({ selection: { kind: "card", id: card.id } });
    if (focusField) state.requestFocus(card.id, focusField);
    if (type === "folder") state.showToast(tr("Board created. Click the name to rename it or double-click the icon to open it.", "已新建文件夹 · 点击名字可重命名，双击图标进入"));
    if (type === "doc") state.showToast(tr("Document created. Double-click to open the Markdown editor.", "已新建笔记 · 双击卡片打开笔记页面（Markdown / 图片 / 公式）"));
    if (type === "pdf") state.showToast(tr("File added. Double-click to read and annotate.", "已添加文件 · 双击打开阅读与批注"));
  },

  addFreeCardAt: async (type, worldX, worldY, presetAsset, presetName) => {
    const state = get();
    if (!state.doc) return;
    const built = await buildToolCard(type, presetAsset, presetName);
    if (!built) return;
    const { card, focusField } = built;
    const free = placeToolCard(card, worldX, worldY);
    state.applyChange((current) => {
      current.freeCards.push(free);
    });
    set({ selection: { kind: "card", id: card.id } });
    if (focusField) state.requestFocus(card.id, focusField);
    if (type === "folder") state.showToast(tr("Board created. Click the name to rename it or double-click the icon to open it.", "已新建文件夹 · 点击名字可重命名，双击图标进入"));
    if (type === "doc") state.showToast(tr("Document created. Double-click to open the Markdown editor.", "已新建笔记 · 双击卡片打开笔记页面（Markdown / 图片 / 公式）"));
    if (type === "pdf") state.showToast(tr("File added. Double-click to read and annotate.", "已添加文件 · 双击打开阅读与批注"));
  },

  addCardToColumn: async (columnId, type, index, presetAsset, presetName) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const column = board.columns.find((c) => c.id === columnId);
    if (!column) return;
    const built = await buildToolCard(type, presetAsset, presetName);
    if (!built) return;
    const { card, focusField } = built;
    const at = typeof index === "number" ? Math.max(0, Math.min(column.cards.length, Math.round(index))) : column.cards.length;
    state.applyChange((current) => {
      const col = current.columns.find((c) => c.id === columnId);
      if (col) col.cards.splice(at, 0, card);
    });
    set({ selection: { kind: "card", id: card.id, columnId } });
    if (focusField) state.requestFocus(card.id, focusField);
    if (type === "folder") state.showToast(tr("Board created. Click the name to rename it or double-click the icon to open it.", "已新建文件夹 · 点击名字可重命名，双击图标进入"));
    if (type === "doc") state.showToast(tr("Document created. Double-click to open the Markdown editor.", "已新建笔记 · 双击卡片打开笔记页面（Markdown / 图片 / 公式）"));
    if (type === "pdf") state.showToast(tr("File added. Double-click to read and annotate.", "已添加文件 · 双击打开阅读与批注"));
  },

  addColumnAt: (worldX, worldY, positioned) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    // Dropping a new column near an existing one snaps it flush beside it with the same small gap.
    const snap = positioned ? { x: round(worldX - 28), y: round(worldY - 20) } : snapColumnPosition(
      { id: "new-column", x: round(worldX - 28), y: round(worldY - 20), width: COLUMN_WIDTH },
      board.columns.map((c) => ({ id: c.id, x: c.x, y: c.y, width: COLUMN_WIDTH })),
    );
    const column = createColumn(tr("New column", "新分组"), [], "plain", {
      x: snap.x,
      y: snap.y,
      width: COLUMN_WIDTH,
    });
    state.applyChange((current) => {
      current.columns.push(column);
    });
    set({ selection: { kind: "column", id: column.id } });
  },

  addColumnAtEnd: () => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const maxRight = board.columns.length > 0 ? Math.max(...board.columns.map((c) => c.x + COLUMN_WIDTH)) + 18 : 0;
    const top = board.columns.length > 0 ? topColumnY(board) : 0;
    const column = createColumn(tr("New column", "新分组"), [], "plain", { x: maxRight, y: top, width: COLUMN_WIDTH });
    state.applyChange((current) => {
      current.columns.push(column);
    });
    set({ selection: { kind: "column", id: column.id } });

    // If the new column would land outside the viewport, glide the camera just enough to show it
    // (plus the "添加分组" button that follows it on the right).
    const cam = cameraOf(get()) ?? { x: 64, y: 56, zoom: 1 };
    const { w, h } = get().viewport;
    let x = cam.x;
    let y = cam.y;
    const rightMargin = 172;
    const right = column.x + column.width;
    if (right > (w - rightMargin - x) / cam.zoom) x = w - rightMargin - right * cam.zoom;
    if (column.x < (28 - x) / cam.zoom) x = 28 - column.x * cam.zoom;
    const bottom = column.y + 260;
    if (bottom > (h - 80 - y) / cam.zoom) y = h - 80 - bottom * cam.zoom;
    if (column.y < (20 - y) / cam.zoom) y = 20 - column.y * cam.zoom;
    if (Math.abs(x - cam.x) > 1 || Math.abs(y - cam.y) > 1) {
      get().setCamera({ x, y, zoom: cam.zoom });
    }
  },

  addTodoItem: (cardId, _columnId, afterItemId) => {
    const state = get();
    const item = { id: uid("item"), text: "", done: false };
    state.applyChange((board) => {
      const card = findCardInBoard(board, cardId);
      if (card?.type !== "todo") return;
      if (afterItemId) {
        const idx = card.items.findIndex((it) => it.id === afterItemId);
        card.items.splice(idx >= 0 ? idx + 1 : card.items.length, 0, item);
      } else {
        card.items.push(item);
      }
    });
    state.requestFocus(cardId, "item", item.id);
  },

  moveFreeCard: (cardId, x, y) => {
    get().applyChange((board) => {
      const free = board.freeCards.find((f) => f.card.id === cardId);
      if (free) {
        free.x = round(x);
        free.y = round(y);
      }
    });
  },

  moveFreeCards: (updates, toastMessage) => {
    get().moveBoardItems(updates, [], toastMessage);
  },

  moveBoardItems: (cardUpdates, columnUpdates, toastMessage, lineUpdates = []) => {
    if (cardUpdates.length === 0 && columnUpdates.length === 0 && lineUpdates.length === 0) return;
    const cardsById = new Map(cardUpdates.map((u) => [u.id, u]));
    const colsById = new Map(columnUpdates.map((u) => [u.id, u]));
    const changed = get().applyChange((board) => {
      for (const free of board.freeCards) {
        const next = cardsById.get(free.card.id);
        if (next) {
          free.x = round(next.x);
          free.y = round(next.y);
        }
      }
      for (const update of lineUpdates) {
        const line = board.connectors?.find((c) => c.id === update.id);
        if (!line) continue;
        for (const end of ["from", "to"] as const) {
          const point = end === "from" ? line.fromPoint : line.toPoint;
          if (point && !line[end]) { point.x = round(point.x + update.dx); point.y = round(point.y + update.dy); }
        }
      }
      for (const col of board.columns) {
        const next = colsById.get(col.id);
        if (next) {
          col.x = round(next.x);
          col.y = round(next.y);
        }
      }
    });
    if (changed && toastMessage) get().showToast(toastMessage);
  },

  batchSetColor: (color) => {
    const state = get();
    if (!state.doc) return;
    const cardSet = new Set(state.selectedCardIds);
    const colSet = new Set(state.selectedColumnIds);
    if (cardSet.size === 0 && colSet.size === 0) return;
    const tone: ColumnTone = color === "white" ? "plain" : color === "butter" ? "sand" : color;
    const changed = state.applyChange((board) => {
      for (const free of board.freeCards) {
        if (cardSet.has(free.card.id)) free.card.color = color;
      }
      for (const col of board.columns) {
        if (colSet.has(col.id)) col.tone = tone;
      }
    });
    if (changed) state.showToast((isChinese() ? `已更新 ${cardSet.size + colSet.size} 项配色` : `Colors updated: ${cardSet.size + colSet.size}`));
  },

  captureSelection: (center) => {
    const state = get();
    if (!state.doc) return null;
    const board = currentBoard(state.doc.root, state.pathIds);
    const ids = new Set([...state.selectedCardIds, ...state.selectedColumnIds]);
    const lines = new Set(state.selectedConnectorIds);
    if (!ids.size && !lines.size && state.selection) {
      if (state.selection.kind === "connector") lines.add(state.selection.id);
      else ids.add(state.selection.id);
    }
    const freeCards = board.freeCards.filter(f => ids.has(f.card.id));
    const columns = board.columns.filter(c => ids.has(c.id));
    for (const col of columns) for (const card of col.cards) ids.add(card.id);
    const connectors: Connector[] = [];
    for (const line of board.connectors ?? []) {
      if (!lines.has(line.id) && !(ids.has(line.from) && ids.has(line.to))) continue;
      const copy = { ...line };
      // An endpoint outside the selection becomes a free point at its original location.
      if (line.from && !ids.has(line.from)) {
        copy.from = "";
        copy.fromPoint = center?.(line.from);
      }
      if (line.to && !ids.has(line.to)) {
        copy.to = "";
        copy.toPoint = center?.(line.to);
      }
      if ((copy.from || copy.fromPoint) && (copy.to || copy.toPoint)) connectors.push(copy);
    }
    if (!freeCards.length && !columns.length && !connectors.length) return null;
    return structuredClone({ id: board.id, title: "", freeCards, columns, connectors });
  },

  pasteSelection: (snapshot, dx, dy) => {
    const state = get();
    if (!state.doc) return;
    const copy = cloneBoardWithNewIds(snapshot);
    const shift = (p: { x: number; y: number }) => {
      p.x = round(p.x + dx);
      p.y = round(p.y + dy);
    };
    copy.freeCards.forEach(shift);
    copy.columns.forEach(shift);
    const lines = copy.connectors ?? [];
    for (const line of lines) {
      if (line.fromPoint) shift(line.fromPoint);
      if (line.toPoint) shift(line.toPoint);
    }
    state.applyChange(current => {
      current.freeCards.push(...copy.freeCards);
      current.columns.push(...copy.columns);
      if (lines.length) (current.connectors ??= []).push(...lines);
    });
    state.setMultiSelection(copy.freeCards.map(f => f.card.id), copy.columns.map(c => c.id), lines.map(l => l.id));
  },

  batchDuplicate: () => {
    const state = get();
    if (state.selection?.kind === "card" && state.selection.columnId) {
      state.duplicateCard(state.selection.id, state.selection.columnId);
      return;
    }
    const snapshot = state.captureSelection();
    if (!snapshot) return;
    state.pasteSelection(snapshot, 28, 28);
    state.showToast(tr("Selection copied", "已复制所选对象"));
  },

  moveCardTo: (cardId, target) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const loc = findItemLocation(board, cardId);
    if (!loc) return;
    const { card } = loc;

    if (target.kind === "column") {
      const destCol = board.columns.find((c) => c.id === target.columnId);
      if (!destCol) return;
      const sameColumn = loc.column?.id === destCol.id;
      if (sameColumn) {
        // `index` is expressed against the list without the dragged card.
        const remaining = destCol.cards.filter((c) => c.id !== cardId);
        const index = Math.max(0, Math.min(remaining.length, Math.round(target.index)));
        const nextOrder = [...remaining];
        nextOrder.splice(index, 0, card);
        if (nextOrder.every((c, i) => c.id === destCol.cards[i]?.id)) return; // dropped right where it was
        const copy = structuredClone(card);
        state.applyChange((current) => {
          const dest = current.columns.find((c) => c.id === target.columnId);
          if (!dest) return;
          dest.cards = dest.cards.filter((c) => c.id !== cardId);
          dest.cards.splice(index, 0, copy);
        });
      } else {
        const index = Math.max(0, Math.min(destCol.cards.length, Math.round(target.index)));
        const copy = structuredClone(card);
        if (!loc.column) {
          const width = board.freeCards[loc.freeIndex].width;
          const isTile = card.type === "folder" || card.type === "pdf";
          if (width !== (isTile ? FOLDER_SIZE : NOTE_WIDTH)) copy.columnWidth = width;
        }
        state.applyChange((current) => {
          if (loc.column) {
            const src = current.columns.find((c) => c.id === loc.column!.id);
            if (src) src.cards = src.cards.filter((c) => c.id !== cardId);
          } else {
            current.freeCards = current.freeCards.filter((f) => f.card.id !== cardId);
          }
          const dest = current.columns.find((c) => c.id === target.columnId);
          if (dest) dest.cards.splice(index, 0, copy);
        });
      }
      set({ selection: { kind: "card", id: cardId, columnId: target.columnId } });
      return;
    }

    // Dropping onto the free canvas.
    const fx = round(target.x);
    const fy = round(target.y);
    if (!loc.column) {
      state.moveFreeCard(cardId, fx, fy);
      return;
    }
    const isTile = card.type === "folder" || card.type === "pdf";
    const width = isTile ? card.columnWidth ?? FOLDER_SIZE : card.type === "note" || card.type === "image"
      ? card.columnWidth ?? NOTE_WIDTH : COLUMN_WIDTH;
    const copy = structuredClone(card);
    delete copy.columnWidth;
    state.applyChange((current) => {
      const src = current.columns.find((c) => c.id === loc.column!.id);
      if (src) src.cards = src.cards.filter((c) => c.id !== cardId);
      current.freeCards.push(createFreeCard(copy, fx, fy, width));
    });
    set({ selection: { kind: "card", id: cardId } });
  },

  moveItemsIntoFolder: (targetFolderId, items) => {
    const state = get();
    if (!state.doc) return false;
    const board = currentBoard(state.doc.root, state.pathIds);
    const targetLoc = findItemLocation(board, targetFolderId);
    if (!targetLoc || targetLoc.card.type !== "folder") return false;

    const cardIds = new Set((items.cardIds ?? []).filter(Boolean));
    const colIds = new Set((items.columnIds ?? []).filter(Boolean));
    const lineIds = new Set((items.connectorIds ?? []).filter(Boolean));

    // Never allow dropping a board into itself (directly or via a column containing it).
    if (cardIds.has(targetFolderId)) return false;
    if (targetLoc.column && colIds.has(targetLoc.column.id)) return false;

    // Resolve moved items up front so we know whether anything will actually move.
    const movedFreeIds = new Set<string>();
    const movedColCardLocs: Array<{ cardId: string; columnId: string }> = [];
    for (const cid of cardIds) {
      const loc = findItemLocation(board, cid);
      if (!loc) continue;
      if (loc.column) {
        if (!colIds.has(loc.column.id)) movedColCardLocs.push({ cardId: cid, columnId: loc.column.id });
      } else {
        movedFreeIds.add(cid);
      }
    }
    const validColIds = new Set(Array.from(colIds).filter((id) => board.columns.some((c) => c.id === id)));
    const movedCount = movedFreeIds.size + movedColCardLocs.length + validColIds.size;
    if (movedCount === 0) return false;

    const targetTitle = targetLoc.card.title || tr("Board", "新建文件夹");

    const changed = state.applyChange((current) => {
      const destCard = findCardInBoard(current, targetFolderId);
      if (!destCard || destCard.type !== "folder") return;
      const destBoard = destCard.board;

      const movingFree: Array<{ x: number; y: number; width: number; card: Card }> = [];
      const movingCols: typeof current.columns = [];
      const allMovedIds = new Set<string>();

      // 1) Detach moved free cards.
      if (movedFreeIds.size > 0) {
        for (const f of current.freeCards) {
          if (movedFreeIds.has(f.card.id)) {
            movingFree.push(structuredClone(f));
            allMovedIds.add(f.card.id);
          }
        }
        current.freeCards = current.freeCards.filter((f) => !movedFreeIds.has(f.card.id));
      }

      // 2) Detach moved columns (and record their nested card ids for internal connector preservation).
      if (validColIds.size > 0) {
        for (const col of current.columns) {
          if (validColIds.has(col.id)) {
            movingCols.push(structuredClone(col));
            allMovedIds.add(col.id);
            for (const c of col.cards) allMovedIds.add(c.id);
          }
        }
        current.columns = current.columns.filter((c) => !validColIds.has(c.id));
      }

      // 3) Detach cards dragged individually out of columns (convert them into free cards inside the target board).
      if (movedColCardLocs.length > 0) {
        let extraOffset = 0;
        for (const { cardId, columnId } of movedColCardLocs) {
          const srcCol = current.columns.find((c) => c.id === columnId);
          if (!srcCol) continue;
          const idx = srcCol.cards.findIndex((c) => c.id === cardId);
          if (idx < 0) continue;
          const [card] = srcCol.cards.splice(idx, 1);
          const isTile = card.type === "folder" || card.type === "pdf";
          const width = isTile
            ? card.columnWidth ?? FOLDER_SIZE
            : card.type === "note" || card.type === "image"
              ? card.columnWidth ?? NOTE_WIDTH
              : COLUMN_WIDTH;
          const copy = structuredClone(card);
          delete copy.columnWidth;
          movingFree.push(createFreeCard(copy, extraOffset, 0, width));
          extraOffset += width + 24;
          allMovedIds.add(cardId);
        }
      }

      // 4) Compute clean landing offset inside the target board (preserving relative layout of multi-selection).
      let minX = Infinity;
      let minY = Infinity;
      for (const f of movingFree) {
        minX = Math.min(minX, f.x);
        minY = Math.min(minY, f.y);
      }
      for (const col of movingCols) {
        minX = Math.min(minX, col.x);
        minY = Math.min(minY, col.y);
      }
      if (!Number.isFinite(minX)) minX = 0;
      if (!Number.isFinite(minY)) minY = 0;

      const existingCount = destBoard.freeCards.length + destBoard.columns.length;
      let destOriginX = 0;
      let destOriginY = 0;
      if (existingCount > 0) {
        let maxRight = -Infinity;
        let minTop = Infinity;
        for (const f of destBoard.freeCards) {
          maxRight = Math.max(maxRight, f.x + (f.width || NOTE_WIDTH));
          minTop = Math.min(minTop, f.y);
        }
        for (const col of destBoard.columns) {
          maxRight = Math.max(maxRight, col.x + (col.width || COLUMN_WIDTH));
          minTop = Math.min(minTop, col.y);
        }
        destOriginX = Number.isFinite(maxRight) ? round(maxRight + 32) : 0;
        destOriginY = Number.isFinite(minTop) ? round(minTop) : 0;
      }

      const shiftX = destOriginX - minX;
      const shiftY = destOriginY - minY;
      for (const f of movingFree) {
        f.x = round(f.x + shiftX);
        f.y = round(f.y + shiftY);
        destBoard.freeCards.push(f);
      }
      for (const col of movingCols) {
        col.x = round(col.x + shiftX);
        col.y = round(col.y + shiftY);
        destBoard.columns.push(col);
      }

      // 5) Move connectors whose endpoints are both inside the moved set (or free lines selected with them),
      //    and drop any remaining dangling connectors on the parent board.
      if (current.connectors && current.connectors.length > 0) {
        const stayConnectors: Connector[] = [];
        for (const line of current.connectors) {
          const fromMoved = Boolean(line.from && allMovedIds.has(line.from));
          const toMoved = Boolean(line.to && allMovedIds.has(line.to));
          const bothInternal = (fromMoved || (!line.from && lineIds.has(line.id))) && (toMoved || (!line.to && lineIds.has(line.id)));
          if (bothInternal) {
            const movedLine = structuredClone(line);
            if (!movedLine.from && movedLine.fromPoint) {
              movedLine.fromPoint = { x: round(movedLine.fromPoint.x + shiftX), y: round(movedLine.fromPoint.y + shiftY) };
            }
            if (!movedLine.to && movedLine.toPoint) {
              movedLine.toPoint = { x: round(movedLine.toPoint.x + shiftX), y: round(movedLine.toPoint.y + shiftY) };
            }
            destBoard.connectors = [...(destBoard.connectors ?? []), movedLine];
          } else if (!fromMoved && !toMoved && !lineIds.has(line.id)) {
            stayConnectors.push(line);
          }
        }
        current.connectors = stayConnectors;
      }
    });

    if (!changed) return false;
    set({
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [],
      selectedConnectorIds: [],
      editBase: null,
    });
    state.showToast(
      movedCount === 1
        ? (isChinese() ? `已移入「${targetTitle}」· Ctrl+Z 撤销` : `Moved into “${targetTitle}” · Ctrl+Z to undo`)
        : (isChinese() ? `已将 ${movedCount} 个对象移入「${targetTitle}」· Ctrl+Z 撤销` : `Moved ${movedCount} items into “${targetTitle}” · Ctrl+Z to undo`),
    );
    return true;
  },

  moveColumn: (columnId, x, y) => {
    get().applyChange((board) => {
      const col = board.columns.find((c) => c.id === columnId);
      if (col) {
        col.x = round(x);
        col.y = round(y);
      }
    });
  },

  toggleColumnCollapsed: (columnId) => {
    get().applyChange((board) => {
      const col = board.columns.find((c) => c.id === columnId);
      if (col) col.collapsed = !col.collapsed;
    });
  },

  addFreeConnector: (x, y) => {
    const id = uid("line");
    get().applyChange((board) => {
      board.connectors = [...(board.connectors ?? []), {
        id, from: "", to: "", fromPoint: { x: round(x - 80), y: round(y) },
        toPoint: { x: round(x + 80), y: round(y) }, bend: 0,
      }];
    });
    get().select({ kind: "connector", id });
  },

  detachConnectorEnd: (id, end, x, y) => {
    get().applyChange((board) => {
      const c = board.connectors?.find((item) => item.id === id);
      if (!c) return;
      if (end === "from") { c.from = ""; c.fromPoint = { x: round(x), y: round(y) }; }
      else { c.to = ""; c.toPoint = { x: round(x), y: round(y) }; }
    });
  },

  setConnectorBend: (id, bend) => {
    get().applyChange((board) => {
      const c = board.connectors?.find((item) => item.id === id);
      if (c) c.bend = round(clamp(bend, -2000, 2000));
    });
  },

  addConnector: (fromId, fromSide, toId, toSide) => {
    const state = get();
    if (!state.doc || fromId === toId) return "invalid";
    const board = currentBoard(state.doc.root, state.pathIds);
    if (!hasConnectableEndpoint(board, fromId) || !hasConnectableEndpoint(board, toId)) return "invalid";
    const existing = board.connectors ?? [];
    // Many-in / many-out is the point: a card can have any number of incoming and outgoing lines,
    // including both directions with the same counterpart or several lines between the same pair
    // through different edges. Only an identical source + side + target + side combination is a duplicate.
    const already = existing.some(
      (c) =>
        c.from === fromId &&
        c.to === toId &&
        (c.fromSide ?? "right") === fromSide &&
        (c.toSide ?? "left") === toSide,
    );
    if (already) return "exists";
    const connector: Connector = { id: uid("line"), from: fromId, to: toId, fromSide, toSide };
    state.applyChange((current) => {
      current.connectors = [...(current.connectors ?? []), connector];
    });
    return "added";
  },

  reverseConnector: (connectorId) => {
    get().applyChange((board) => {
      const connector = (board.connectors ?? []).find((c) => c.id === connectorId);
      if (!connector) return;
      const from = connector.from;
      const point = connector.fromPoint;
      connector.fromPoint = connector.toPoint;
      connector.toPoint = point;
      if (connector.bend !== undefined) connector.bend = -connector.bend;
      const fromSide = connector.fromSide ?? "right";
      connector.from = connector.to;
      connector.fromSide = connector.toSide ?? "left";
      connector.to = from;
      connector.toSide = fromSide;
    });
  },

  updateConnector: (connectorId, patch) => {
    get().applyChange((board) => {
      const connector = (board.connectors ?? []).find((c) => c.id === connectorId);
      if (!connector) return;
      if (patch.color !== undefined) {
        if (patch.color === null || patch.color === "default") delete connector.color;
        else connector.color = patch.color;
      }
      if (patch.width !== undefined) connector.width = round(clamp(patch.width, 1, 8));
      if (patch.lineStyle !== undefined) connector.lineStyle = patch.lineStyle;
    });
  },

  moveConnectorEndpoint: (connectorId, end, cardId, side) => {
    const state = get();
    if (!state.doc) return "invalid";
    const board = currentBoard(state.doc.root, state.pathIds);
    const list = board.connectors ?? [];
    const connector = list.find((c) => c.id === connectorId);
    if (!connector) return "invalid";
    if (!hasConnectableEndpoint(board, cardId)) return "invalid";
    // A connector always links two different cards: dropping an end onto the opposite card cancels.
    const fixedCardId = end === "to" ? connector.from : connector.to;
    if (fixedCardId === cardId) return "invalid";

    const nextFrom = end === "from" ? cardId : connector.from;
    const nextTo = end === "to" ? cardId : connector.to;
    const nextFromSide = end === "from" ? side : connector.fromSide ?? "right";
    const nextToSide = end === "to" ? side : connector.toSide ?? "left";
    const unchanged =
      nextFrom === connector.from &&
      (connector.fromSide ?? "right") === nextFromSide &&
      nextTo === connector.to &&
      (connector.toSide ?? "left") === nextToSide;
    if (unchanged) return "unchanged";

    const duplicate = Boolean(nextFrom && nextTo) && list.some(
      (c) =>
        c.id !== connectorId &&
        c.from === nextFrom &&
        (c.fromSide ?? "right") === nextFromSide &&
        c.to === nextTo &&
        (c.toSide ?? "left") === nextToSide,
    );
    if (duplicate) return "exists";

    state.applyChange((current) => {
      const target = (current.connectors ?? []).find((c) => c.id === connectorId);
      if (!target) return;
      target.from = nextFrom;
      target.to = nextTo;
      target.fromSide = nextFromSide;
      target.toSide = nextToSide;
      if (end === "from") delete target.fromPoint; else delete target.toPoint;
    });
    return "updated";
  },

  deleteSelection: () => {
    const state = get();
    if (!state.doc) return;
    const totalBatch = state.selectedCardIds.length + state.selectedColumnIds.length + state.selectedConnectorIds.length;
    if (totalBatch > 1) {
      const board = currentBoard(state.doc.root, state.pathIds);
      const cardIds = new Set(state.selectedCardIds);
      const colIds = new Set(state.selectedColumnIds);
      const lineIds = new Set(state.selectedConnectorIds);
      const removedCardIds = new Set<string>(cardIds);
      for (const col of board.columns) {
        if (colIds.has(col.id)) {
          removedCardIds.add(col.id);
          for (const c of col.cards) removedCardIds.add(c.id);
        }
      }
      state.applyChange((current) => {
        if (cardIds.size > 0) {
          current.freeCards = current.freeCards.filter((f) => !cardIds.has(f.card.id));
        }
        if (colIds.size > 0) {
          current.columns = current.columns.filter((c) => !colIds.has(c.id));
        }
        if (current.connectors && current.connectors.length > 0) {
          current.connectors = current.connectors.filter(
            (c) => !lineIds.has(c.id) && !removedCardIds.has(c.from) && !removedCardIds.has(c.to),
          );
        }
      });
      set({ selection: null, selectedCardIds: [], selectedColumnIds: [], selectedConnectorIds: [], editBase: null });
      state.showToast((isChinese() ? `已删除 ${totalBatch} 个项目 · Ctrl+Z 撤销` : `Deleted ${totalBatch} items · Ctrl+Z to undo`));
      return;
    }
    if (!state.selection) return;
    const selection = state.selection;
    const board = currentBoard(state.doc.root, state.pathIds);
    let message = tr("Deleted", "已删除");
    let removed = false;

    if (selection.kind === "card") {
      const loc = findItemLocation(board, selection.id);
      if (!loc) {
        set({ selection: null });
        return;
      }
      const isFolder = loc.card.type === "folder";
      state.applyChange((current) => {
        if (loc.column) {
          const col = current.columns.find((c) => c.id === loc.column!.id);
          if (col) col.cards = col.cards.filter((c) => c.id !== selection.id);
        } else {
          current.freeCards = current.freeCards.filter((f) => f.card.id !== selection.id);
        }
        // Connectors that pointed at the removed card go with it (undo restores both).
        if (current.connectors && current.connectors.length > 0) {
          current.connectors = current.connectors.filter(
            (c) => c.from !== selection.id && c.to !== selection.id,
          );
        }
      });
      removed = true;
      message = isFolder ? tr("Board and contents deleted · Ctrl+Z to undo", "已删除文件夹画板及其中内容 · Ctrl+Z 撤销") : tr("Card deleted · Ctrl+Z to undo", "已删除卡片 · Ctrl+Z 撤销");
    } else if (selection.kind === "column") {
      const col = board.columns.find((c) => c.id === selection.id);
      if (!col) {
        set({ selection: null });
        return;
      }
      const removedCardIds = new Set<string>([col.id, ...col.cards.map((c) => c.id)]);
      message = col.cards.length > 0 ? (isChinese() ? `已删除分组及其中 ${col.cards.length} 张卡片 · Ctrl+Z 撤销` : `Column deleted with ${col.cards.length} cards · Ctrl+Z to undo`) : tr("Column deleted · Ctrl+Z to undo", "已删除分组 · Ctrl+Z 撤销");
      state.applyChange((current) => {
        current.columns = current.columns.filter((c) => c.id !== selection.id);
        if (current.connectors && current.connectors.length > 0) {
          current.connectors = current.connectors.filter(
            (c) => !removedCardIds.has(c.from) && !removedCardIds.has(c.to),
          );
        }
      });
      removed = true;
    } else if (selection.kind === "connector") {
      const exists = (board.connectors ?? []).some((c) => c.id === selection.id);
      if (!exists) {
        set({ selection: null });
        return;
      }
      state.applyChange((current) => {
        current.connectors = (current.connectors ?? []).filter((c) => c.id !== selection.id);
      });
      removed = true;
      message = tr("Line deleted · Ctrl+Z to undo", "已删除连线 · Ctrl+Z 撤销");
    }
    set({ selection: null, selectedCardIds: [], selectedColumnIds: [], selectedConnectorIds: [], editBase: null });
    if (removed) state.showToast(message);
  },

  duplicateCard: (cardId, _columnId) => {
    const state = get();
    if (!state.doc) return;
    const board = currentBoard(state.doc.root, state.pathIds);
    const loc = findItemLocation(board, cardId);
    if (!loc) return;
    const copy = cloneCardWithNewIds(loc.card);
    if (loc.column) {
      state.applyChange((current) => {
        const col = current.columns.find((c) => c.id === loc.column!.id);
        if (!col) return;
        const idx = col.cards.findIndex((c) => c.id === cardId);
        col.cards.splice(idx + 1, 0, copy);
      });
      set({ selection: { kind: "card", id: copy.id, columnId: loc.column.id } });
    } else {
      const original = board.freeCards[loc.freeIndex];
      const width = original.width || (copy.type === "folder" || copy.type === "pdf" ? FOLDER_SIZE : NOTE_WIDTH);
      const newFree = createFreeCard(copy, round(original.x + 26), round(original.y + 26), width);
      state.applyChange((current) => {
        const idx = current.freeCards.findIndex((f) => f.card.id === cardId);
        current.freeCards.splice(idx + 1, 0, newFree);
      });
      set({ selection: { kind: "card", id: copy.id } });
    }
    state.showToast(copy.type === "folder" ? tr("Board duplicated", "已复制文件夹画板") : tr("Card duplicated", "已复制卡片"));
  },

  chooseImageForCard: async (cardId, _columnId) => {
    const state = get();
    if (!state.doc) return;
    try {
      const picked = await bridge().assets.pickImage();
      if (!picked) return;
      state.updateCard(cardId, undefined, (card) => {
        if (card.type === "image" || card.type === "link") card.asset = picked.asset;
      });
    } catch (error) {
      console.error(tr("[SuperNote] Image selection failed", "[Mila] 选择图片失败"), error);
      state.showToast(tr("Could not select the image", "选择图片失败"));
    }
  },

  setCamera: (camera) => {
    const state = get();
    if (!state.doc) return;
    const boardId = state.pathIds[state.pathIds.length - 1] ?? state.doc.root.id;
    const next = {
      x: round(camera.x),
      y: round(camera.y),
      zoom: Math.round(clamp(camera.zoom, 0.2, 2.5) * 1000) / 1000,
    };
    let doc: BoardDoc;
    if (boardId === state.doc.root.id) {
      doc = { ...state.doc, view: next };
    } else {
      doc = { ...state.doc, views: { ...(state.doc.views ?? {}), [boardId]: next } };
    }
    changeVersion += 1;
    set({ doc, saveStatus: "saving" });
    scheduleSave(false);
  },

  undo: () => {
    const state = get();
    if (!state.doc || state.history.past.length === 0) return;
    const past = [...state.history.past];
    const previous = past.pop() as BoardNode;
    const before = state.doc.root;
    const chain = resolveChain(previous, state.pathIds);
    const doc: BoardDoc = {
      ...state.doc,
      root: previous,
      title: previous.title || state.doc.title,
      updatedAt: Date.now(),
    };
    changeVersion += 1;
    set({
      doc,
      pathIds: chain.map((b) => b.id),
      history: { past, future: [before, ...state.history.future].slice(0, 60) },
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [], selectedConnectorIds: [],
      editBase: null,
      focusRequest: null,
      saveStatus: "saving",
    });
    scheduleSave();
  },

  redo: () => {
    const state = get();
    if (!state.doc || state.history.future.length === 0) return;
    const [nextRoot, ...rest] = state.history.future;
    const before = state.doc.root;
    const chain = resolveChain(nextRoot, state.pathIds);
    const doc: BoardDoc = {
      ...state.doc,
      root: nextRoot,
      title: nextRoot.title || state.doc.title,
      updatedAt: Date.now(),
    };
    changeVersion += 1;
    set({
      doc,
      pathIds: chain.map((b) => b.id),
      history: { past: [...state.history.past, before].slice(-60), future: rest },
      selection: null,
      selectedCardIds: [],
      selectedColumnIds: [], selectedConnectorIds: [],
      editBase: null,
      focusRequest: null,
      saveStatus: "saving",
    });
    scheduleSave();
  },

  saveNow: async () => {
    clearSaveTimer();
    const state = get();
    if (!state.doc) return;
    if (inFlightSave) {
      needsAnotherSave = true;
      return inFlightSave;
    }
    inFlightSave = flushSaveQueue().finally(() => {
      inFlightSave = null;
    });
    return inFlightSave;
  },

  flushSave: async () => {
    clearSaveTimer();
    const state = get();
    if (!state.doc) return;
    if (state.saveStatus === "saving" || changeVersion !== savedVersion || inFlightSave) {
      if (inFlightSave) needsAnotherSave = true;
      await get().saveNow();
    }
  },

  showToast: (message) => {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    const id = Date.now();
    set({ toast: { id, message } });
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2600);
  },
}));

/** Convenient derived helpers for components that only need a value. */
export const selectBoardSummaries = (state: Pick<StoreState, "index">) => {
  if (!state.index) return [];
  return state.index.boardOrder
    .map((id) => state.index!.summaries[id])
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt);
};

export { formatRelativeTime, normalizeUrl };
