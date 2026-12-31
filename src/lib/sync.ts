import type { BoardDoc, MilaBridge, WorkspaceIndex } from "../types";
import { absorbBoardIntoPrimary, collectBoardAssets, isBoardEmpty, mergeBoardDocs, restoreLocalViews, stripLocalViews } from "./syncMerge";
import { registerRemoteAssetFetcher } from "./webBridge";

/**
 * Bidirectional Cloudflare Workers (D1 + R2) Sync Engine.
 * Works identically on Electron Desktop (local disk) and iPhone PWA (IndexedDB).
 */

export type SyncState = "disabled" | "idle" | "syncing" | "synced" | "offline" | "error";

export interface SyncConfig {
  enabled: boolean;
  serverUrl: string;
  token: string;
}

export interface SyncStatusSnapshot {
  state: SyncState;
  lastSyncAt: number | null;
  lastError: string | null;
  pendingCount: number;
}

interface PersistedSyncMeta {
  enabled: boolean;
  serverUrl: string;
  token: string;
  /** Last synced server revision per board id. */
  boardRevs: Record<string, number>;
  /** Local board ids modified since last sync (need push). */
  dirtyBoards: Record<string, number>;
  /** Local board ids deleted since last sync (need tombstone push). */
  deletedBoards: Record<string, number>;
  /** Known uploaded asset names to avoid redundant HEAD/PUT calls. */
  uploadedAssets: string[];
  lastSyncAt: number | null;
}

interface RemoteManifest {
  serverTime: number;
  workspace: {
    name: string;
    boardOrder: string[];
    updatedAt: number;
    rev: number;
  };
  boards: Array<{
    id: string;
    title: string;
    color: string;
    createdAt: number;
    updatedAt: number;
    deleted: boolean;
    rev: number;
  }>;
}

interface RemoteBoardPayload {
  id: string;
  title: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  rev: number;
  doc: BoardDoc | null;
}

export interface SyncRunResult {
  pulledBoardIds: string[];
  pushedBoardIds: string[];
  deletedBoardIds: string[];
  primaryBoardId: string | null;
  appliedRevs: Record<string, number>;
  indexUpdated: boolean;
  index: WorkspaceIndex | null;
}

const STORAGE_KEY = "supernote:cloudSync:v1";

function isBrowserHttpOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const origin = window.location?.origin;
  if (typeof origin !== "string" || !/^https?:\/\//i.test(origin)) return false;
  // In Electron dev mode window.mila.platform is darwin/win32/linux, not "web".
  if (window.mila && window.mila.platform && window.mila.platform !== "web") return false;
  return true;
}

export function defaultSyncServerUrl(): string {
  return isBrowserHttpOrigin() ? window.location.origin : "";
}

function normalizeUrl(raw: string): string {
  let clean = String(raw || "").trim().replace(/\s+/g, "").replace(/\/+$/, "");
  if (!clean) return "";
  if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`;
  return clean;
}

function normalizeToken(raw: string): string {
  return String(raw || "").trim().replace(/[\r\n\s]+/g, "");
}

async function syncFetch(input: string, init: RequestInit = {}, timeoutMs = 25_000): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Sync request timed out — please check network or proxy");
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function readMeta(): PersistedSyncMeta {
  const fallback: PersistedSyncMeta = {
    enabled: false,
    serverUrl: defaultSyncServerUrl(),
    token: "",
    boardRevs: {},
    dirtyBoards: {},
    deletedBoards: {},
    uploadedAssets: [],
    lastSyncAt: null,
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSyncMeta>;
    return {
      enabled: Boolean(parsed.enabled),
      serverUrl: typeof parsed.serverUrl === "string" && parsed.serverUrl.trim() ? normalizeUrl(parsed.serverUrl) : fallback.serverUrl,
      token: typeof parsed.token === "string" ? normalizeToken(parsed.token) : "",
      boardRevs: parsed.boardRevs && typeof parsed.boardRevs === "object" ? parsed.boardRevs : {},
      dirtyBoards: parsed.dirtyBoards && typeof parsed.dirtyBoards === "object" ? parsed.dirtyBoards : {},
      deletedBoards: parsed.deletedBoards && typeof parsed.deletedBoards === "object" ? parsed.deletedBoards : {},
      uploadedAssets: Array.isArray(parsed.uploadedAssets) ? parsed.uploadedAssets.filter((x): x is string => typeof x === "string") : [],
      lastSyncAt: typeof parsed.lastSyncAt === "number" ? parsed.lastSyncAt : null,
    };
  } catch {
    return fallback;
  }
}

function writeMeta(meta: PersistedSyncMeta): void {
  try {
    // Keep uploadedAssets bounded to prevent localStorage bloat.
    const trimmed =
      meta.uploadedAssets.length > 2000
        ? { ...meta, uploadedAssets: meta.uploadedAssets.slice(-2000) }
        : meta;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* ignore quota errors */
  }
}

export function getSyncConfig(): SyncConfig {
  const meta = readMeta();
  return {
    enabled: meta.enabled,
    serverUrl: meta.serverUrl || defaultSyncServerUrl(),
    token: meta.token,
  };
}

export function isSyncConfigured(cfg?: SyncConfig): boolean {
  const c = cfg ?? getSyncConfig();
  return Boolean(c.enabled && normalizeUrl(c.serverUrl || defaultSyncServerUrl()) && normalizeToken(c.token).length >= 8);
}

export function saveSyncConfig(patch: Partial<SyncConfig>): SyncConfig {
  const meta = readMeta();
  if (patch.enabled !== undefined) meta.enabled = Boolean(patch.enabled);
  if (patch.serverUrl !== undefined) meta.serverUrl = normalizeUrl(patch.serverUrl) || defaultSyncServerUrl();
  if (patch.token !== undefined) meta.token = normalizeToken(patch.token);
  writeMeta(meta);
  return { enabled: meta.enabled, serverUrl: meta.serverUrl || defaultSyncServerUrl(), token: meta.token };
}

/** Build a one-tap quick-connect URL (credentials live only in #hash, never sent in HTTP requests). */
export function buildQuickConnectUrl(serverUrl: string, token: string): string | null {
  const base = normalizeUrl(serverUrl || defaultSyncServerUrl());
  const cleanToken = normalizeToken(token);
  if (!base || cleanToken.length < 8) return null;
  const payload = JSON.stringify({ u: base, t: cleanToken });
  const encoded = btoa(unescape(encodeURIComponent(payload))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${base}/#sync=${encoded}`;
}

/** Auto-configure Cloud Sync if the page was opened via a `#sync=...` quick-connect link. */
export function consumeSyncHashFromUrl(): boolean {
  if (typeof window === "undefined" || !window.location?.hash) return false;
  const match = /^#sync=([A-Za-z0-9_-]+)$/.exec(window.location.hash.trim());
  if (!match) return false;
  try {
    const b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = decodeURIComponent(escape(atob(padded)));
    const parsed = JSON.parse(json) as { u?: string; t?: string };
    const url = normalizeUrl(parsed.u || defaultSyncServerUrl());
    const token = normalizeToken(parsed.t || "");
    if (!url || token.length < 8) return false;
    saveSyncConfig({ enabled: true, serverUrl: url, token });
    try {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    } catch {
      /* ignore */
    }
    return true;
  } catch {
    return false;
  }
}

export function markBoardDirtyForSync(boardId: string): void {
  const meta = readMeta();
  meta.dirtyBoards[boardId] = Date.now();
  delete meta.deletedBoards[boardId];
  writeMeta(meta);
}

export function markBoardDeletedForSync(boardId: string): void {
  const meta = readMeta();
  meta.deletedBoards[boardId] = Date.now();
  delete meta.dirtyBoards[boardId];
  writeMeta(meta);
}

export function getSyncMetaSnapshot(): { lastSyncAt: number | null; pendingCount: number; boardRevs: Record<string, number> } {
  const meta = readMeta();
  return {
    lastSyncAt: meta.lastSyncAt,
    pendingCount: Object.keys(meta.dirtyBoards).length + Object.keys(meta.deletedBoards).length,
    boardRevs: { ...meta.boardRevs },
  };
}

export function commitAppliedBoardRevs(revs: Record<string, number>): void {
  const entries = Object.entries(revs);
  if (entries.length === 0) return;
  const meta = readMeta();
  for (const [id, rev] of entries) {
    if (typeof rev === "number" && rev > 0) {
      meta.boardRevs[id] = Math.max(meta.boardRevs[id] ?? 0, rev);
    }
  }
  writeMeta(meta);
}

export function resetSyncStateForForcePull(): void {
  const meta = readMeta();
  meta.boardRevs = {};
  meta.dirtyBoards = {};
  meta.deletedBoards = {};
  writeMeta(meta);
}

function authHeaders(token: string, extra?: Record<string, string>): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "X-SuperNote-Client": typeof window !== "undefined" && window.mila?.platform === "web" ? "pwa" : "desktop",
    ...extra,
  };
}

export async function testSyncConnection(config: { serverUrl: string; token: string }): Promise<{ ok: boolean; error?: string; serverTime?: number }> {
  const base = normalizeUrl(config.serverUrl || defaultSyncServerUrl());
  const token = normalizeToken(config.token);
  if (!base) return { ok: false, error: "Server URL is required" };
  if (token.length < 8) return { ok: false, error: "Sync token must be at least 8 characters" };
  try {
    const res = await syncFetch(`${base}/api/sync/ping`, {
      method: "GET",
      headers: authHeaders(token),
    });
    if (res.status === 401) return { ok: false, error: "Invalid sync token (401 Unauthorized)" };
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { ok?: boolean; serverTime?: number };
    return data.ok ? { ok: true, serverTime: data.serverTime } : { ok: false, error: "Unexpected response" };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function downloadAssetFromCloud(asset: string): Promise<Uint8Array | null> {
  const cfg = getSyncConfig();
  if (!isSyncConfigured(cfg)) return null;
  try {
    const res = await syncFetch(
      `${normalizeUrl(cfg.serverUrl || defaultSyncServerUrl())}/api/sync/assets/${encodeURIComponent(asset)}`,
      {
        method: "GET",
        headers: authHeaders(normalizeToken(cfg.token)),
      },
      60_000,
    );
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    return new Uint8Array(ab);
  } catch {
    return null;
  }
}

// Wire up lazy cloud asset download for Web/iPhone PWA automatically.
registerRemoteAssetFetcher(downloadAssetFromCloud);

async function uploadMissingAssets(
  bridge: MilaBridge,
  base: string,
  token: string,
  assets: string[],
  uploadedSet: Set<string>,
): Promise<void> {
  for (const asset of assets) {
    if (uploadedSet.has(asset)) continue;
    // Check if the asset already exists in R2 first to avoid redundant uploads.
    const headRes = await syncFetch(`${base}/api/sync/assets/${encodeURIComponent(asset)}`, {
      method: "HEAD",
      headers: authHeaders(token),
    });
    if (headRes.ok) {
      uploadedSet.add(asset);
      continue;
    }
    const bytes = await bridge.assets.readBinary(asset);
    if (!bytes || bytes.byteLength === 0) continue;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const putRes = await syncFetch(
      `${base}/api/sync/assets/${encodeURIComponent(asset)}`,
      {
        method: "PUT",
        headers: authHeaders(token, { "Content-Type": "application/octet-stream" }),
        body: copy,
      },
      120_000,
    );
    if (putRes.ok) {
      uploadedSet.add(asset);
    }
  }
}

async function ensureLocalAssetsOnDesktop(
  bridge: MilaBridge,
  base: string,
  token: string,
  assets: string[],
): Promise<void> {
  // Desktop keeps a complete offline copy of all assets on disk; PWA fetches PDFs/images lazily on demand.
  if (bridge.platform === "web" || !bridge.assets.has || !bridge.assets.writeBinary) return;
  for (const asset of assets) {
    const exists = await bridge.assets.has(asset);
    if (exists) continue;
    const res = await syncFetch(
      `${base}/api/sync/assets/${encodeURIComponent(asset)}`,
      {
        method: "GET",
        headers: authHeaders(token),
      },
      90_000,
    );
    if (!res.ok) continue;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > 0) {
      await bridge.assets.writeBinary(asset, bytes);
    }
  }
}

export async function runCloudSync(bridge: MilaBridge, options?: { forcePullOnly?: boolean }): Promise<SyncRunResult> {
  const forcePullOnly = Boolean(options?.forcePullOnly);
  const cfg = getSyncConfig();
  if (!isSyncConfigured(cfg)) {
    return { pulledBoardIds: [], pushedBoardIds: [], deletedBoardIds: [], primaryBoardId: null, appliedRevs: {}, indexUpdated: false, index: null };
  }

  const base = normalizeUrl(cfg.serverUrl || defaultSyncServerUrl());
  const token = normalizeToken(cfg.token);
  const meta = readMeta();
  const appliedRevs: Record<string, number> = {};
  const uploadedSet = new Set(meta.uploadedAssets);

  // 1) Load local workspace index and remote manifest.
  const localWorkspace = await bridge.workspace.load();
  let localIndex = localWorkspace.index;
  const manifestRes = await syncFetch(`${base}/api/sync/manifest`, {
    method: "GET",
    headers: authHeaders(token),
  });
  if (manifestRes.status === 401) throw new Error("Sync token rejected by server (401)");
  if (!manifestRes.ok) throw new Error(`Sync manifest failed (HTTP ${manifestRes.status})`);
  const manifest = (await manifestRes.json()) as RemoteManifest;

  const remoteById = new Map(manifest.boards.map((b) => [b.id, b]));
  const localBoardIds = new Set(localIndex.boardOrder);
  const pulledBoardIds: string[] = [];
  const pushedBoardIds: string[] = [];
  const deletedBoardIds: string[] = [];
  let indexUpdated = false;

  // 2) Push pending local deletions first.
  for (const deletedId of Object.keys(meta.deletedBoards)) {
    const remote = remoteById.get(deletedId);
    if (!remote || remote.deleted) {
      delete meta.deletedBoards[deletedId];
      delete meta.boardRevs[deletedId];
      continue;
    }
    const baseRev = meta.boardRevs[deletedId] ?? remote.rev;
    const res = await syncFetch(`${base}/api/sync/boards/${encodeURIComponent(deletedId)}`, {
      method: "PUT",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ baseRev, deleted: true }),
    });
    if (res.ok) {
      const data = (await res.json()) as { rev: number };
      meta.boardRevs[deletedId] = data.rev;
      delete meta.deletedBoards[deletedId];
      deletedBoardIds.push(deletedId);
    } else if (res.status === 409) {
      // Server was modified more recently than our delete — pull server version instead of discarding edits.
      delete meta.deletedBoards[deletedId];
    }
  }

  // 3) Pull remote boards that are newer or missing locally.
  for (const remoteSummary of manifest.boards) {
    const knownRev = meta.boardRevs[remoteSummary.id] ?? 0;
    const isDirtyLocally = Boolean(meta.dirtyBoards[remoteSummary.id]);

    if (remoteSummary.deleted) {
      if (localBoardIds.has(remoteSummary.id) && remoteSummary.rev > knownRev) {
        const res = await bridge.boards.delete(remoteSummary.id);
        localIndex = res.index;
        localBoardIds.delete(remoteSummary.id);
        delete meta.dirtyBoards[remoteSummary.id];
        meta.boardRevs[remoteSummary.id] = remoteSummary.rev;
        deletedBoardIds.push(remoteSummary.id);
        indexUpdated = true;
      } else {
        meta.boardRevs[remoteSummary.id] = Math.max(knownRev, remoteSummary.rev);
      }
      continue;
    }

    const needPull = forcePullOnly || !localBoardIds.has(remoteSummary.id) || remoteSummary.rev > knownRev;
    if (!needPull) continue;

    const boardRes = await syncFetch(`${base}/api/sync/boards/${encodeURIComponent(remoteSummary.id)}`, {
      method: "GET",
      headers: authHeaders(token),
    });
    if (!boardRes.ok) continue;
    const remotePayload = (await boardRes.json()) as RemoteBoardPayload;
    if (!remotePayload.doc || !remotePayload.doc.root) continue;

    let localDoc: BoardDoc | null = null;
    if (localBoardIds.has(remoteSummary.id)) {
      try {
        localDoc = await bridge.boards.load(remoteSummary.id);
      } catch {
        localDoc = null;
      }
    }

    if (localDoc && isDirtyLocally && !forcePullOnly) {
      // Both sides changed: perform entity-level merge and keep dirty so step 5 pushes merged result.
      const merged = mergeBoardDocs(localDoc, remotePayload.doc);
      await ensureLocalAssetsOnDesktop(bridge, base, token, collectBoardAssets(merged));
      const saved = await bridge.boards.save({ id: merged.id, doc: merged });
      localIndex = saved.index;
      appliedRevs[remoteSummary.id] = remotePayload.rev;
      pulledBoardIds.push(remoteSummary.id);
      indexUpdated = true;
    } else {
      const nextDoc = restoreLocalViews(remotePayload.doc, localDoc);
      await ensureLocalAssetsOnDesktop(bridge, base, token, collectBoardAssets(nextDoc));
      const saved = await bridge.boards.save({ id: nextDoc.id, doc: nextDoc, preserveUpdatedAt: true });
      localIndex = saved.index;
      localBoardIds.add(nextDoc.id);
      delete meta.dirtyBoards[remoteSummary.id];
      appliedRevs[remoteSummary.id] = remotePayload.rev;
      pulledBoardIds.push(nextDoc.id);
      indexUpdated = true;
    }
  }

  // 4) Single-root-board consolidation: SuperNote uses one unified root canvas across all devices.
  // Pick one canonical primary board ID (prefer remote workspace boardOrder / oldest active remote board).
  const activeRemoteBoards = manifest.boards.filter((b) => !b.deleted);
  const activeRemoteSet = new Set(activeRemoteBoards.map((b) => b.id));
  let primaryBoardId: string | null =
    manifest.workspace.boardOrder.find((id) => activeRemoteSet.has(id)) ??
    [...activeRemoteBoards].sort((a, b) => a.createdAt - b.createdAt)[0]?.id ??
    localIndex.recent.find((id) => localBoardIds.has(id)) ??
    localIndex.boardOrder[0] ??
    null;

  // Consolidate any extra local root boards into `primaryBoardId` so Mac, Windows, and iPhone
  // always stay locked onto the exact same board without losing offline edits.
  if (primaryBoardId && localBoardIds.has(primaryBoardId)) {
    const extraLocalIds = localIndex.boardOrder.filter((id) => id !== primaryBoardId);
    if (extraLocalIds.length > 0) {
      let primaryDoc = await bridge.boards.load(primaryBoardId);
      let primaryModified = false;

      for (const extraId of extraLocalIds) {
        let extraDoc: BoardDoc | null = null;
        try {
          extraDoc = await bridge.boards.load(extraId);
        } catch {
          extraDoc = null;
        }
        if (!forcePullOnly && extraDoc && !isBoardEmpty(extraDoc)) {
          await uploadMissingAssets(bridge, base, token, collectBoardAssets(extraDoc), uploadedSet);
          primaryDoc = absorbBoardIntoPrimary(primaryDoc, extraDoc);
          primaryModified = true;
        }
        const delRes = await bridge.boards.delete(extraId);
        localIndex = delRes.index;
        localBoardIds.delete(extraId);
        delete meta.dirtyBoards[extraId];
        deletedBoardIds.push(extraId);
        indexUpdated = true;

        // If the extra board also existed on remote as active, mark it deleted remotely so all devices drop it.
        const remoteExtra = remoteById.get(extraId);
        if (remoteExtra && !remoteExtra.deleted) {
          const baseRev = Math.max(meta.boardRevs[extraId] ?? 0, remoteExtra.rev);
          const delRemote = await syncFetch(`${base}/api/sync/boards/${encodeURIComponent(extraId)}`, {
            method: "PUT",
            headers: authHeaders(token, { "Content-Type": "application/json" }),
            body: JSON.stringify({ baseRev, deleted: true }),
          }).catch(() => null);
          if (delRemote?.ok) {
            const ack = (await delRemote.json()) as { rev: number };
            meta.boardRevs[extraId] = ack.rev;
          }
        }
      }

      if (primaryModified) {
        const saved = await bridge.boards.save({ id: primaryBoardId, doc: primaryDoc });
        localIndex = saved.index;
        meta.dirtyBoards[primaryBoardId] = Date.now();
        pulledBoardIds.push(primaryBoardId);
        indexUpdated = true;
      }
    }
  }

  // 5) Push local boards that are new (not on remote yet) or marked dirty (skipped in forcePullOnly mode).
  for (const boardId of forcePullOnly ? [] : [...localIndex.boardOrder]) {
    const remote = remoteById.get(boardId);
    const isNewToRemote = !remote;
    const isDirty = Boolean(meta.dirtyBoards[boardId]);
    if (!isNewToRemote && !isDirty) continue;

    let localDoc: BoardDoc;
    try {
      localDoc = await bridge.boards.load(boardId);
    } catch {
      delete meta.dirtyBoards[boardId];
      continue;
    }

    // Upload all referenced images / PDFs / EPUBs first.
    await uploadMissingAssets(bridge, base, token, collectBoardAssets(localDoc), uploadedSet);

    let baseRev = appliedRevs[boardId] ?? meta.boardRevs[boardId] ?? 0;
    let docToPush = stripLocalViews(localDoc);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const putRes = await syncFetch(`${base}/api/sync/boards/${encodeURIComponent(boardId)}`, {
        method: "PUT",
        headers: authHeaders(token, { "Content-Type": "application/json" }),
        body: JSON.stringify({ baseRev, doc: docToPush }),
      });

      if (putRes.ok) {
        const ack = (await putRes.json()) as { rev: number; updatedAt: number };
        meta.boardRevs[boardId] = ack.rev;
        appliedRevs[boardId] = ack.rev;
        delete meta.dirtyBoards[boardId];
        pushedBoardIds.push(boardId);
        break;
      }

      if (putRes.status === 409) {
        const conflict = (await putRes.json()) as {
          serverRev: number;
          serverDoc: BoardDoc | null;
        };
        if (conflict.serverDoc && conflict.serverDoc.root) {
          const merged = mergeBoardDocs(localDoc, conflict.serverDoc);
          await ensureLocalAssetsOnDesktop(bridge, base, token, collectBoardAssets(merged));
          const saved = await bridge.boards.save({ id: merged.id, doc: merged });
          localIndex = saved.index;
          localDoc = merged;
          docToPush = stripLocalViews(merged);
          baseRev = conflict.serverRev;
          pulledBoardIds.push(boardId);
          indexUpdated = true;
          continue;
        }
        baseRev = conflict.serverRev;
        continue;
      }

      throw new Error(`Upload board ${boardId} failed (HTTP ${putRes.status})`);
    }
  }

  // 5) Reconcile workspace name & boardOrder.
  if (manifest.workspace.updatedAt > (localIndex.updatedAt || 0) && manifest.workspace.name) {
    if (manifest.workspace.name !== localIndex.name) {
      const renamed = await bridge.workspace.rename(manifest.workspace.name);
      localIndex = renamed.index;
      indexUpdated = true;
    }
    if (manifest.workspace.boardOrder.length > 0 && bridge.workspace.setBoardOrder) {
      const ordered = await bridge.workspace.setBoardOrder(manifest.workspace.boardOrder);
      localIndex = ordered.index;
      indexUpdated = true;
    }
  } else if (pushedBoardIds.length > 0 || deletedBoardIds.length > 0 || manifest.workspace.rev === 0) {
    await syncFetch(`${base}/api/sync/workspace`, {
      method: "PUT",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        name: localIndex.name,
        boardOrder: localIndex.boardOrder,
        updatedAt: localIndex.updatedAt || Date.now(),
      }),
    }).catch(() => undefined);
  }

  meta.uploadedAssets = Array.from(uploadedSet);
  meta.lastSyncAt = Date.now();
  writeMeta(meta);

  return {
    pulledBoardIds,
    pushedBoardIds,
    deletedBoardIds,
    primaryBoardId,
    appliedRevs,
    indexUpdated,
    index: localIndex,
  };
}
