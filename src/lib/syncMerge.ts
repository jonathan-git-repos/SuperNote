import type { BoardDoc, BoardNode, Card, Column, Connector, FreeCard, PdfAnnotation } from "../types";

/**
 * Pure sync helpers shared by Electron Desktop and iPhone PWA:
 *  - strip/restore device-local camera views so panning/zooming never causes cross-device conflicts
 *  - extract all referenced asset filenames from a BoardDoc tree
 *  - entity-level (column / card / folder / connector / annotation / calendar) merge for 409 conflicts
 */

const SAFE_ASSET_RE = /^[a-zA-Z0-9_-]{3,120}\.[a-zA-Z0-9]{1,8}$/;
const MARKDOWN_ASSET_RE = /(?:\basset:\/\/|\basset:)(img_[A-Za-z0-9_-]+\.[A-Za-z0-9]+)/gi;

export function stripLocalViews(doc: BoardDoc): BoardDoc {
  const copy = structuredClone(doc);
  delete copy.view;
  delete copy.views;
  return copy;
}

export function restoreLocalViews(remoteDoc: BoardDoc, localDoc: BoardDoc | null): BoardDoc {
  const copy = structuredClone(remoteDoc);
  if (localDoc?.view !== undefined) copy.view = structuredClone(localDoc.view);
  else delete copy.view;
  if (localDoc?.views !== undefined) copy.views = structuredClone(localDoc.views);
  else copy.views = {};
  return copy;
}

function collectAssetsInCard(card: Card, out: Set<string>): void {
  const add = (value?: string) => {
    if (typeof value === "string" && SAFE_ASSET_RE.test(value)) out.add(value);
  };
  const scanMarkdown = (text?: string) => {
    if (!text) return;
    let m: RegExpExecArray | null;
    MARKDOWN_ASSET_RE.lastIndex = 0;
    while ((m = MARKDOWN_ASSET_RE.exec(text))) {
      add(m[1]);
    }
  };

  if (card.type === "image") {
    add(card.asset);
  } else if (card.type === "link") {
    add(card.asset);
  } else if (card.type === "pdf") {
    add(card.asset);
  } else if (card.type === "doc") {
    scanMarkdown(card.markdown);
  } else if (card.type === "calendar") {
    for (const plan of Object.values(card.plans ?? {})) {
      scanMarkdown(plan);
    }
  } else if (card.type === "folder") {
    add(card.iconAsset);
    if (card.board) collectAssetsInNode(card.board, out);
  }
}

function collectAssetsInNode(node: BoardNode, out: Set<string>): void {
  for (const free of node.freeCards ?? []) {
    if (free?.card) collectAssetsInCard(free.card, out);
  }
  for (const col of node.columns ?? []) {
    for (const card of col.cards ?? []) {
      collectAssetsInCard(card, out);
    }
  }
}

export function collectBoardAssets(doc: BoardDoc): string[] {
  const out = new Set<string>();
  if (doc?.root) collectAssetsInNode(doc.root, out);
  return Array.from(out);
}

function mergeAnnotations(local: PdfAnnotation[], remote: PdfAnnotation[], localNewer: boolean): PdfAnnotation[] {
  const byId = new Map<string, PdfAnnotation>();
  for (const ann of remote ?? []) byId.set(ann.id, structuredClone(ann));
  for (const ann of local ?? []) {
    const existing = byId.get(ann.id);
    if (!existing) {
      byId.set(ann.id, structuredClone(ann));
    } else if (ann.updatedAt > existing.updatedAt || (ann.updatedAt === existing.updatedAt && localNewer)) {
      byId.set(ann.id, structuredClone(ann));
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
}

function mergeCard(local: Card, remote: Card, localNewer: boolean): Card {
  if (local.type !== remote.type) {
    return structuredClone(localNewer ? local : remote);
  }
  if (local.type === "folder" && remote.type === "folder") {
    const preferred = localNewer ? local : remote;
    return {
      ...structuredClone(preferred),
      board: mergeBoardNodes(local.board, remote.board, localNewer),
    };
  }
  if (local.type === "pdf" && remote.type === "pdf") {
    const preferred = localNewer ? local : remote;
    return {
      ...structuredClone(preferred),
      pageCount: Math.max(local.pageCount ?? 0, remote.pageCount ?? 0) || preferred.pageCount,
      annotations: mergeAnnotations(local.annotations ?? [], remote.annotations ?? [], localNewer),
    };
  }
  if (local.type === "calendar" && remote.type === "calendar") {
    const preferred = localNewer ? local : remote;
    const basePlans = localNewer ? { ...(remote.plans ?? {}), ...(local.plans ?? {}) } : { ...(local.plans ?? {}), ...(remote.plans ?? {}) };
    return {
      ...structuredClone(preferred),
      plans: basePlans,
    };
  }
  return structuredClone(localNewer ? local : remote);
}

function mergeColumn(local: Column, remote: Column, localNewer: boolean): Column {
  const preferred = localNewer ? local : remote;
  const primaryCards = localNewer ? local.cards : remote.cards;
  const secondaryCards = localNewer ? remote.cards : local.cards;
  const secondaryById = new Map<string, Card>();
  for (const c of secondaryCards ?? []) secondaryById.set(c.id, c);

  const mergedCards: Card[] = [];
  const seen = new Set<string>();
  for (const c of primaryCards ?? []) {
    seen.add(c.id);
    const other = secondaryById.get(c.id);
    if (!other) {
      mergedCards.push(structuredClone(c));
    } else {
      mergedCards.push(localNewer ? mergeCard(c, other, true) : mergeCard(other, c, false));
    }
  }
  for (const c of secondaryCards ?? []) {
    if (!seen.has(c.id)) mergedCards.push(structuredClone(c));
  }

  return {
    ...structuredClone(preferred),
    cards: mergedCards,
  };
}

export function mergeBoardNodes(local: BoardNode, remote: BoardNode, localNewer: boolean): BoardNode {
  const preferred = localNewer ? local : remote;

  // Merge columns by id.
  const localCols = new Map((local.columns ?? []).map((c) => [c.id, c]));
  const remoteCols = new Map((remote.columns ?? []).map((c) => [c.id, c]));
  const colOrder = [...(localNewer ? local.columns ?? [] : remote.columns ?? []).map((c) => c.id)];
  for (const c of localNewer ? remote.columns ?? [] : local.columns ?? []) {
    if (!colOrder.includes(c.id)) colOrder.push(c.id);
  }
  const columns: Column[] = [];
  for (const id of colOrder) {
    const l = localCols.get(id);
    const r = remoteCols.get(id);
    if (l && r) columns.push(mergeColumn(l, r, localNewer));
    else if (l) columns.push(structuredClone(l));
    else if (r) columns.push(structuredClone(r));
  }

  // Track cards already placed inside columns so a card moved between freeCanvas <-> column isn't duplicated.
  const cardsInColumns = new Set<string>();
  for (const col of columns) {
    for (const card of col.cards) cardsInColumns.add(card.id);
  }

  // Merge freeCards by card.id.
  const localFree = new Map((local.freeCards ?? []).map((f) => [f.card.id, f]));
  const remoteFree = new Map((remote.freeCards ?? []).map((f) => [f.card.id, f]));
  const freeOrder = [...(localNewer ? local.freeCards ?? [] : remote.freeCards ?? []).map((f) => f.card.id)];
  for (const f of localNewer ? remote.freeCards ?? [] : local.freeCards ?? []) {
    if (!freeOrder.includes(f.card.id)) freeOrder.push(f.card.id);
  }
  const freeCards: FreeCard[] = [];
  for (const id of freeOrder) {
    if (cardsInColumns.has(id)) continue;
    const l = localFree.get(id);
    const r = remoteFree.get(id);
    if (l && r) {
      const winner = localNewer ? l : r;
      freeCards.push({
        ...structuredClone(winner),
        card: mergeCard(l.card, r.card, localNewer),
      });
    } else if (l) {
      freeCards.push(structuredClone(l));
    } else if (r) {
      freeCards.push(structuredClone(r));
    }
  }

  // Merge connectors by id.
  const connMap = new Map<string, Connector>();
  for (const c of localNewer ? remote.connectors ?? [] : local.connectors ?? []) {
    connMap.set(c.id, structuredClone(c));
  }
  for (const c of localNewer ? local.connectors ?? [] : remote.connectors ?? []) {
    connMap.set(c.id, structuredClone(c));
  }

  return {
    id: preferred.id || local.id || remote.id,
    title: preferred.title || local.title || remote.title,
    ...(preferred.color ? { color: preferred.color } : {}),
    columns,
    freeCards,
    connectors: Array.from(connMap.values()),
  };
}

export function isBoardEmpty(doc: BoardDoc): boolean {
  const root = doc?.root;
  if (!root) return true;
  return (
    (root.columns?.length ?? 0) === 0 &&
    (root.freeCards?.length ?? 0) === 0 &&
    (root.connectors?.length ?? 0) === 0
  );
}

/**
 * Merge content from a secondary root board (e.g. created offline on a new device before connecting sync)
 * into the canonical primary root board while preserving the canonical board's ID, title, and root ID.
 */
export function absorbBoardIntoPrimary(primary: BoardDoc, secondary: BoardDoc): BoardDoc {
  if (isBoardEmpty(secondary)) return structuredClone(primary);
  const merged = mergeBoardDocs(primary, {
    ...structuredClone(secondary),
    id: primary.id,
    title: primary.title,
    root: {
      ...structuredClone(secondary.root),
      id: primary.root.id,
      title: primary.root.title,
    },
    updatedAt: Math.min(secondary.updatedAt || 0, Math.max(0, (primary.updatedAt || Date.now()) - 1)),
  });
  return {
    ...merged,
    id: primary.id,
    title: primary.root.title || primary.title,
    root: {
      ...merged.root,
      id: primary.root.id,
      title: primary.root.title || primary.title,
    },
    updatedAt: Math.max(primary.updatedAt || 0, secondary.updatedAt || 0, Date.now()),
  };
}

export function mergeBoardDocs(local: BoardDoc, remote: BoardDoc): BoardDoc {
  const localNewer = (local.updatedAt ?? 0) >= (remote.updatedAt ?? 0);
  const preferred = localNewer ? local : remote;
  const mergedRoot = mergeBoardNodes(local.root, remote.root, localNewer);
  const merged: BoardDoc = {
    version: 1,
    id: local.id || remote.id,
    title: mergedRoot.title || preferred.title,
    color: preferred.color || "sky",
    root: mergedRoot,
    createdAt: Math.min(local.createdAt || Date.now(), remote.createdAt || Date.now()),
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0, Date.now()),
  };
  return restoreLocalViews(merged, local);
}
