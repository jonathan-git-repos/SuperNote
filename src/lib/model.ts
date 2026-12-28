import { tr, isChinese } from "./i18n";
import { nanoid } from "nanoid";
import type {
  BoardDoc,
  BoardNode,
  BoardSummary,
  Card,
  CalendarCard,
  CardColor,
  Column,
  ColumnTone,
  Connector,
  DocCard,
  FileFormat,
  FolderCard,
  FreeCard,
  ImageCard,
  LinkCard,
  NoteCard,
  PdfAnnotation,
  PdfCard,
  TodoCard,
  TodoItem,
} from "../types";
import { inferFileFormat, isPdfHighlightColor, pdfTitleFromName } from "./pdf";

export const uid = (prefix: string): string => `${prefix}_${nanoid(10)}`;

export const NOTE_WIDTH = 288;
export const NOTE_WIDTH_SMALL = 264;
export const FOLDER_SIZE = 152;
export const COLUMN_WIDTH = 308;
export const COLUMN_GAP = 12;
export const COLUMN_MIN_WIDTH = 248;
export const FOLDER_INSET = 30;

export function createNote(title = "", body = "", color: CardColor = "white"): NoteCard {
  return { id: uid("note"), type: "note", color, title, body };
}

// Preserve legacy titles as the first line, without rewriting untouched notes.
export function noteText(card: NoteCard): string {
  return [card.title, card.body].filter(Boolean).join("\n");
}

export function createCalendar(): CalendarCard {
  return { id: uid("calendar"), type: "calendar", title: tr("Work calendar", "工作日历"), color: "white", plans: {} };
}

export function createTodo(
  title = "",
  items: Array<string | [string, boolean]> = [],
  color: CardColor = "white",
): TodoCard {
  return {
    id: uid("todo"),
    type: "todo",
    color,
    title,
    items: items.map((entry) => {
      const [text, done] = Array.isArray(entry) ? entry : [entry, false];
      return { id: uid("item"), text, done };
    }),
  };
}

export function createLink(
  title = "",
  url = "",
  description = "",
  color: CardColor = "white",
  asset?: string,
): LinkCard {
  return { id: uid("link"), type: "link", color, title, url, description, ...(asset ? { asset } : {}) };
}

export function createImage(asset = "", caption = "", color: CardColor = "white"): ImageCard {
  return { id: uid("image"), type: "image", color, asset, caption };
}

export function createDoc(title = "", markdown = "", color: CardColor = "white"): DocCard {
  return { id: uid("doc"), type: "doc", color, title, markdown };
}

export function createPdf(
  asset = "",
  title = "",
  fileName = "",
  color: CardColor = "white",
  format?: FileFormat,
): PdfCard {
  const resolvedFormat = inferFileFormat(fileName || asset, format);
  const cleanTitle =
    title.trim() ||
    (fileName ? pdfTitleFromName(fileName, resolvedFormat) : tr("Untitled file", "未命名文件"));
  return {
    id: uid("pdf"),
    type: "pdf",
    format: resolvedFormat,
    color,
    title: cleanTitle,
    asset,
    ...(fileName ? { fileName } : {}),
    annotations: [],
  };
}

export function createBoardNode(title = tr("Untitled board", "未命名画板"), color: CardColor = "sky"): BoardNode {
  return { id: uid("root"), title, color, columns: [], freeCards: [] };
}

export function createFolder(title = tr("Board", "新建文件夹"), board?: BoardNode, color: CardColor = "white"): FolderCard {
  return {
    id: uid("folder"),
    type: "folder",
    color,
    title,
    board: board ?? createBoardNode(title, color),
  };
}

export function createColumn(
  title = tr("New column", "新分组"),
  cards: Card[] = [],
  tone: ColumnTone = "plain",
  pos?: { x?: number; y?: number; width?: number },
): Column {
  return {
    id: uid("col"),
    title,
    tone,
    cards,
    x: pos?.x ?? 0,
    y: pos?.y ?? 0,
    width: pos?.width ?? COLUMN_WIDTH,
  };
}

export function createFreeCard(card: Card, x: number, y: number, width?: number): FreeCard {
  const defaultWidth = card.type === "folder" || card.type === "pdf" ? FOLDER_SIZE : NOTE_WIDTH;
  return { x, y, width: width ?? defaultWidth, card };
}

export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const round = (value: number): number => Math.round(value * 10) / 10;

/** Resolve the chain of boards from the root to the current path. */
export function resolveChain(root: BoardNode, pathIds: string[]): BoardNode[] {
  const chain: BoardNode[] = [root];
  if (pathIds.length === 0 || pathIds[0] !== root.id) return chain;
  let current = root;
  for (let i = 1; i < pathIds.length; i++) {
    const wanted = pathIds[i];
    let next: BoardNode | null = null;
    for (const col of current.columns) {
      for (const card of col.cards) {
        if (card.type === "folder" && card.board.id === wanted) {
          next = card.board;
          break;
        }
      }
      if (next) break;
    }
    if (!next) {
      for (const free of current.freeCards) {
        if (free.card.type === "folder" && free.card.board.id === wanted) {
          next = free.card.board;
          break;
        }
      }
    }
    if (!next) break;
    chain.push(next);
    current = next;
  }
  return chain;
}

export function currentBoard(root: BoardNode, pathIds: string[]): BoardNode {
  const chain = resolveChain(root, pathIds);
  return chain[chain.length - 1] ?? root;
}

export function findCardInBoard(board: BoardNode, cardId: string): Card | null {
  for (const col of board.columns) {
    const card = col.cards.find((c) => c.id === cardId);
    if (card) return card;
  }
  const free = board.freeCards.find((f) => f.card.id === cardId);
  return free ? free.card : null;
}

export function countDirectCards(board: BoardNode): number {
  return board.columns.reduce((sum, col) => sum + col.cards.length, 0) + board.freeCards.length;
}

export function formatBoardStats(board: BoardNode): string {
  if (board.columns.length > 0) return (isChinese() ? `${board.columns.length} 个分组 · ${countDirectCards(board)} 张卡片` : `Columns: ${board.columns.length} · Cards: ${countDirectCards(board)}`);
  if (board.freeCards.length > 0) return (isChinese() ? `${board.freeCards.length} 张卡片 · 自由画布` : `Cards: ${board.freeCards.length} · Free canvas`);
  return tr("Empty canvas", "空白画布");
}

export function formatSummary(summary: BoardSummary): string {
  if (summary.columns > 0) return (isChinese() ? `${summary.columns} 个分组 · ${summary.cards} 张卡片` : `Columns: ${summary.columns} · Cards: ${summary.cards}`);
  if (summary.cards > 0) return (isChinese() ? `${summary.cards} 张卡片 · 自由画布` : `Cards: ${summary.cards} · Free canvas`);
  return tr("Empty canvas", "空白画布");
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return tr("Just now", "刚刚");
  if (diff < hour) return (isChinese() ? `${Math.floor(diff / minute)} 分钟前` : `${Math.floor(diff / minute)} min ago`);
  if (diff < day) return (isChinese() ? `${Math.floor(diff / hour)} 小时前` : `${Math.floor(diff / hour)} hr ago`);
  if (diff < 7 * day) return (isChinese() ? `${Math.floor(diff / day)} 天前` : `${Math.floor(diff / day)} d ago`);
  const d = new Date(timestamp);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * Deep clone a board subtree while generating brand-new ids (used for duplicate).
 * `idMap` remembers old card id -> new card id so connector endpoints are remapped too.
 */
function cloneBoardInternal(board: BoardNode, idMap: Map<string, string>): BoardNode {
  const columns = board.columns.map((col) => {
    const nextId = uid("col");
    idMap.set(col.id, nextId);
    return {
      ...col,
      id: nextId,
      cards: col.cards.map((card) => cloneCardInternal(card, idMap)),
    };
  });
  const freeCards = board.freeCards.map((free) => ({
    ...free,
    card: cloneCardInternal(free.card, idMap),
  }));
  // All cards of this board are cloned above, so both endpoints can be looked up in the map.
  const connectors = (board.connectors ?? []).flatMap((connector) => {
    const from = connector.from ? idMap.get(connector.from) : "";
    const to = connector.to ? idMap.get(connector.to) : "";
    if ((!from && (connector.from || !connector.fromPoint)) || (!to && (connector.to || !connector.toPoint))) return [];
    return [{ ...structuredClone(connector), id: uid("line"), from: from ?? "", to: to ?? "" }];
  });
  return { id: uid("root"), title: board.title, color: board.color, columns, freeCards, connectors };
}

function cloneCardInternal(card: Card, idMap: Map<string, string>): Card {
  switch (card.type) {
    case "note": {
      const id = uid("note");
      idMap.set(card.id, id);
      return { ...card, id };
    }
    case "calendar": {
      const id = uid("calendar");
      idMap.set(card.id, id);
      return { ...card, id, plans: { ...card.plans } };
    }
    case "todo": {
      const id = uid("todo");
      idMap.set(card.id, id);
      return { ...card, id, items: card.items.map((item) => ({ ...item, id: uid("item") })) };
    }
    case "link": {
      const id = uid("link");
      idMap.set(card.id, id);
      return { ...card, id };
    }
    case "image": {
      const id = uid("image");
      idMap.set(card.id, id);
      return { ...card, id };
    }
    case "folder": {
      const id = uid("folder");
      idMap.set(card.id, id);
      return { ...card, id, board: cloneBoardInternal(card.board, idMap) };
    }
    case "doc": {
      const id = uid("doc");
      idMap.set(card.id, id);
      return { ...card, id };
    }
    case "pdf": {
      const id = uid("pdf");
      idMap.set(card.id, id);
      return {
        ...card,
        id,
        annotations: (card.annotations ?? []).map((ann) => ({
          ...ann,
          id: uid("ann"),
          rects: (ann.rects ?? []).map((rect) => ({ ...rect })),
        })),
      };
    }
  }
}

export function cloneBoardWithNewIds(board: BoardNode): BoardNode {
  return cloneBoardInternal(board, new Map());
}

export function cloneCardWithNewIds(card: Card): Card {
  return cloneCardInternal(card, new Map());
}

export function normalizeUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return "";
  if (/^www\./i.test(url)) url = `https://${url}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function urlDomain(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "mailto:" ? parsed.pathname : parsed.hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

export function nextColumnX(board: BoardNode): number {
  if (board.columns.length === 0) return 0;
  return Math.max(...board.columns.map((col) => col.x + col.width)) + COLUMN_GAP;
}

export function topColumnY(board: BoardNode): number {
  if (board.columns.length === 0) return 0;
  return Math.min(...board.columns.map((col) => col.y));
}

export function findItemLocation(
  board: BoardNode,
  cardId: string,
): { card: Card; column: Column | null; freeIndex: number; cardIndex: number } | null {
  for (const column of board.columns) {
    const cardIndex = column.cards.findIndex((c) => c.id === cardId);
    if (cardIndex >= 0) return { card: column.cards[cardIndex], column, freeIndex: -1, cardIndex };
  }
  const freeIndex = board.freeCards.findIndex((f) => f.card.id === cardId);
  if (freeIndex >= 0) return { card: board.freeCards[freeIndex].card, column: null, freeIndex, cardIndex: -1 };
  return null;
}

/** True when `id` refers to any direct card or column on `board` (valid connector endpoint). */
export function hasConnectableEndpoint(board: BoardNode, id: string): boolean {
  return Boolean(findCardInBoard(board, id)) || board.columns.some((c) => c.id === id);
}

/** Keep only well-formed connectors and give older ones default attachment sides. */
export function normalizeConnectors(list: Connector[] | undefined): Connector[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((c) => c && typeof c.id === "string" && typeof c.from === "string" && typeof c.to === "string" && (c.from !== c.to || (!c.from && c.fromPoint && c.toPoint)))
    .map((c) => {
      const next: Connector = { ...c, fromSide: c.fromSide ?? "right", toSide: c.toSide ?? "left" };
      // Older links used an optional `dashed` flag; fold it into the richer style fields.
      if (!next.lineStyle && typeof next.dashed === "boolean") next.lineStyle = next.dashed ? "dashed" : "solid";
      if (next.width !== undefined && (!Number.isFinite(next.width) || next.width <= 0)) delete next.width;
      else if (next.width !== undefined) next.width = clamp(next.width, 1, 8);
      return next;
    });
}

export function normalizeBoardDoc(doc: BoardDoc): BoardDoc {
  doc.views = doc.views ?? {};
  doc.color = doc.color ?? "sky";
  doc.root.columns = doc.root.columns ?? [];
  doc.root.freeCards = doc.root.freeCards ?? [];
  doc.root.connectors = normalizeConnectors(doc.root.connectors);
  for (const col of doc.root.columns) {
    col.width = col.width || COLUMN_WIDTH;
    col.cards = col.cards ?? [];
    for (const card of col.cards) normalizeCardInPlace(card);
  }
  for (const free of doc.root.freeCards) {
    free.width = free.width || (free.card.type === "folder" || free.card.type === "pdf" ? FOLDER_SIZE : NOTE_WIDTH);
    normalizeCardInPlace(free.card);
  }
  return doc;
}

function normalizeCardInPlace(card: Card): void {
  if (card.type === "folder") {
    card.board.columns = card.board.columns ?? [];
    card.board.freeCards = card.board.freeCards ?? [];
    card.board.connectors = normalizeConnectors(card.board.connectors);
    for (const col of card.board.columns) {
      col.width = col.width || COLUMN_WIDTH;
      col.cards = col.cards ?? [];
      for (const c of col.cards) normalizeCardInPlace(c);
    }
    for (const free of card.board.freeCards) normalizeCardInPlace(free.card);
  } else if (card.type === "calendar") {
    if (typeof card.title !== "string") card.title = tr("Work calendar", "工作日历");
    card.plans = Object.fromEntries(
      Object.entries(card.plans ?? {}).filter(([key, text]) => /^\d{4}-\d{2}-\d{2}$/.test(key) && typeof text === "string"),
    );
  } else if (card.type === "todo") {
    card.items = card.items ?? [];
  } else if (card.type === "link") {
    if (typeof card.title !== "string") card.title = "";
    if (typeof card.url !== "string") card.url = "";
    if (typeof card.description !== "string") card.description = "";
    if (card.asset !== undefined && typeof card.asset !== "string") delete card.asset;
  } else if (card.type === "doc") {
    if (typeof card.title !== "string") card.title = "";
    if (typeof card.markdown !== "string") card.markdown = "";
  } else if (card.type === "pdf") {
    if (typeof card.title !== "string") card.title = tr("Untitled file", "未命名文件");
    if (typeof card.asset !== "string") card.asset = "";
    if (card.fileName !== undefined && typeof card.fileName !== "string") delete card.fileName;
    card.format = inferFileFormat(card.fileName || card.asset, card.format);
    if (card.pageCount !== undefined && (!Number.isFinite(card.pageCount) || card.pageCount < 1)) delete card.pageCount;
    if (card.lastPage !== undefined && (!Number.isFinite(card.lastPage) || card.lastPage < 1)) delete card.lastPage;
    if (card.lastChapter !== undefined && (!Number.isFinite(card.lastChapter) || card.lastChapter < 0)) delete card.lastChapter;
    card.annotations = Array.isArray(card.annotations)
      ? card.annotations
          .filter((a): a is PdfAnnotation => Boolean(a && typeof a === "object" && typeof a.id === "string"))
          .map((a) => ({
            id: a.id,
            page: Number.isFinite(a.page) && a.page >= 1 ? Math.floor(a.page) : 1,
            kind: a.kind === "area" ? "area" : "text",
            color: isPdfHighlightColor(a.color) ? a.color : "yellow",
            rects: Array.isArray(a.rects)
              ? a.rects
                  .filter((r) => r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h))
                  .map((r) => ({
                    x: clamp(r.x, 0, 1),
                    y: clamp(r.y, 0, 1),
                    w: clamp(r.w, 0, 1),
                    h: clamp(r.h, 0, 1),
                  }))
              : [],
            ...(typeof a.chapterIndex === "number" && Number.isFinite(a.chapterIndex) && a.chapterIndex >= 0
              ? { chapterIndex: Math.floor(a.chapterIndex) }
              : {}),
            ...(typeof a.chapterTitle === "string" && a.chapterTitle ? { chapterTitle: a.chapterTitle } : {}),
            ...(typeof a.startOffset === "number" && Number.isFinite(a.startOffset) && a.startOffset >= 0
              ? { startOffset: Math.floor(a.startOffset) }
              : {}),
            ...(typeof a.endOffset === "number" && Number.isFinite(a.endOffset) && a.endOffset >= 0
              ? { endOffset: Math.floor(a.endOffset) }
              : {}),
            quote: typeof a.quote === "string" ? a.quote : "",
            note: typeof a.note === "string" ? a.note : "",
            createdAt: typeof a.createdAt === "number" && Number.isFinite(a.createdAt) ? a.createdAt : Date.now(),
            updatedAt: typeof a.updatedAt === "number" && Number.isFinite(a.updatedAt) ? a.updatedAt : Date.now(),
          }))
      : [];
  }
}

export function cardHasBody(card: Card): boolean {
  return card.type !== "folder" && card.type !== "pdf";
}
