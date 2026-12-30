import { tr } from "./lib/i18n";
export type ThemeMode = "light" | "dark";
export type CardColor = "white" | "butter" | "peach" | "rose" | "sage" | "sky" | "lilac";
export type ColumnTone = "plain" | "sand" | "peach" | "rose" | "sage" | "sky" | "lilac";

export interface ColorOption<T extends string> {
  id: T;
  label: string;
  swatch: string;
}

export const CARD_COLORS: ColorOption<CardColor>[] = [
  { id: "white", get label() { return tr("White", "纯白"); }, swatch: "#ffffff" },
  { id: "butter", get label() { return tr("Butter", "奶油黄"); }, swatch: "#ffecb0" },
  { id: "peach", get label() { return tr("Peach", "蜜桃"); }, swatch: "#ffd4bb" },
  { id: "rose", get label() { return tr("Rose", "玫瑰"); }, swatch: "#f9cbd5" },
  { id: "sage", get label() { return tr("Sage", "鼠尾草"); }, swatch: "#cfe6c8" },
  { id: "sky", get label() { return tr("Sky", "天空蓝"); }, swatch: "#c9e2f7" },
  { id: "lilac", get label() { return tr("Lilac", "丁香紫"); }, swatch: "#e0d2f6" },
];

export const COLUMN_TONES: ColorOption<ColumnTone>[] = [
  { id: "plain", get label() { return tr("Plain", "无色调"); }, swatch: "#f4f1ea" },
  { id: "sand", get label() { return tr("Sand", "沙色"); }, swatch: "#eee4d1" },
  { id: "peach", get label() { return tr("Peach", "蜜桃"); }, swatch: "#fbdfcd" },
  { id: "rose", get label() { return tr("Rose", "玫瑰"); }, swatch: "#fad8df" },
  { id: "sage", get label() { return tr("Sage", "鼠尾草"); }, swatch: "#d9ead3" },
  { id: "sky", get label() { return tr("Sky", "天空蓝"); }, swatch: "#d5e7f6" },
  { id: "lilac", get label() { return tr("Lilac", "丁香紫"); }, swatch: "#e7ddf6" },
];

export type CardType = "note" | "todo" | "link" | "image" | "folder" | "doc" | "calendar" | "pdf";

export interface BaseCard {
  id: string;
  type: CardType;
  color: CardColor;
  /** Manual sizes only. Unset height follows the content. */
  height?: number;
  columnWidth?: number;
}

export interface NoteCard extends BaseCard {
  type: "note";
  title: string;
  body: string;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

export interface TodoCard extends BaseCard {
  type: "todo";
  title: string;
  items: TodoItem[];
}

export interface LinkCard extends BaseCard {
  type: "link";
  title: string;
  url: string;
  description: string;
  /** Optional custom cover image (asset filename inside workspace/assets). */
  asset?: string;
}

export interface ImageCard extends BaseCard {
  type: "image";
  asset: string;
  caption: string;
}

/**
 * Icon a folder card can wear on its tile. "folder" / undefined is the classic folder glyph.
 * Built-in ids are defined (grouped into categories) in components/FolderIcon.tsx; unknown ids
 * simply fall back to the folder glyph, so this stays a plain string for forward compatibility.
 */
export type FolderIconId = string;

export interface FolderCard extends BaseCard {
  type: "folder";
  title: string;
  board: BoardNode;
  /** Built-in icon id (see FOLDER_ICON_CATEGORIES). */
  icon?: FolderIconId;
  /** Optional user image (asset filename inside workspace/assets) used as the folder icon instead. */
  iconAsset?: string;
}

/**
 * 笔记：一张可以打开成独立页面的 Markdown 长笔记卡片。
 * `markdown` 是 Markdown 源文（支持图片引用 `asset:img_xxx.png` 与 KaTeX 数学公式）。
 */
export interface DocCard extends BaseCard {
  type: "doc";
  title: string;
  markdown: string;
}

export interface CalendarCard extends BaseCard {
  type: "calendar";
  title: string;
  /** Local YYYY-MM-DD to Markdown. Each calendar owns its plans. */
  plans: Record<string, string>;
}

export type FileFormat = "pdf" | "epub";

export type PdfHighlightColor = "yellow" | "green" | "blue" | "rose" | "purple";

export interface PdfRect {
  /** Normalized 0..1 coordinates relative to the page width and height. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfAnnotation {
  id: string;
  /** 1-indexed PDF page number, or 1-indexed EPUB chapter number. */
  page: number;
  kind: "text" | "area";
  color: PdfHighlightColor;
  rects: PdfRect[];
  /** EPUB highlight anchors: 0-indexed chapter & character offsets within chapter text. */
  chapterIndex?: number;
  chapterTitle?: string;
  startOffset?: number;
  endOffset?: number;
  quote: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface PdfCard extends BaseCard {
  type: "pdf";
  /** Document format: defaults to "pdf" for backward compatibility. */
  format?: FileFormat;
  title: string;
  /** Asset filename inside workspace/assets (e.g. pdf_xxx.pdf or epub_xxx.epub). */
  asset: string;
  /** Original filename when imported. */
  fileName?: string;
  pageCount?: number;
  lastPage?: number;
  /** Last read 0-indexed chapter for EPUB files. */
  lastChapter?: number;
  annotations: PdfAnnotation[];
}

export type Card = CalendarCard | NoteCard | TodoCard | LinkCard | ImageCard | FolderCard | DocCard | PdfCard;

export interface Column {
  id: string;
  title: string;
  tone: ColumnTone;
  x: number;
  y: number;
  width: number;
  height?: number;
  collapsed?: boolean;
  cards: Card[];
}

export interface FreeCard {
  x: number;
  y: number;
  width: number;
  card: Card;
}

export type ConnectorSide = "top" | "right" | "bottom" | "left";
export type ConnectorLineStyle = "solid" | "dashed" | "dotted";

/** A line that links two cards on the same board. */
export interface Connector {
  id: string;
  from: string;
  to: string;
  /** World coordinates for detached ends. */
  fromPoint?: { x: number; y: number };
  toPoint?: { x: number; y: number };
  /** Perpendicular displacement of the curve midpoint in world units. */
  bend?: number;
  fromSide?: ConnectorSide;
  toSide?: ConnectorSide;
  /** Stroke color as a hex string; undefined = theme default (soft gray-white). */
  color?: string;
  /** Stroke width in (world) pixels; undefined = default 1.4. */
  width?: number;
  /** Solid, dashed or dotted; undefined = theme default (dashed). */
  lineStyle?: ConnectorLineStyle;
  label?: string;
  dashed?: boolean;
  startArrow?: boolean;
}

export const DEFAULT_CONNECTOR_COLOR = "#646c77";
export const DEFAULT_CONNECTOR_WIDTH = 1.4;
export const DEFAULT_CONNECTOR_STYLE: ConnectorLineStyle = "dashed";

export const CONNECTOR_COLOR_OPTIONS: ColorOption<string>[] = [
  { id: "default", get label() { return tr("Slate", "石板灰"); }, swatch: DEFAULT_CONNECTOR_COLOR },
  { id: "#1f242b", get label() { return tr("Black", "墨黑"); }, swatch: "#1f242b" },
  { id: "#2563eb", get label() { return tr("Cobalt", "钴蓝"); }, swatch: "#2563eb" },
  { id: "#16a34a", get label() { return tr("Emerald", "翠绿"); }, swatch: "#16a34a" },
  { id: "#d97706", get label() { return tr("Amber", "琥珀"); }, swatch: "#d97706" },
  { id: "#ea580c", get label() { return tr("Orange", "橘橙"); }, swatch: "#ea580c" },
  { id: "#e11d48", get label() { return tr("Crimson", "绯红"); }, swatch: "#e11d48" },
  { id: "#7c3aed", get label() { return tr("Violet", "鸢尾紫"); }, swatch: "#7c3aed" },
];

export const CONNECTOR_WIDTH_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1.4, get label() { return tr("Thin", "细"); } },
  { value: 1.8, get label() { return tr("Regular", "标准"); } },
  { value: 3, get label() { return tr("Thick", "粗"); } },
  { value: 4.5, get label() { return tr("Heavy", "特粗"); } },
];

export const CONNECTOR_STYLE_OPTIONS: Array<{ id: ConnectorLineStyle; label: string }> = [
  { id: "solid", get label() { return tr("Solid", "实线"); } },
  { id: "dashed", get label() { return tr("Dashed", "虚线"); } },
  { id: "dotted", get label() { return tr("Dotted", "点线"); } },
];

export interface BoardNode {
  id: string;
  title: string;
  color?: CardColor;
  columns: Column[];
  freeCards: FreeCard[];
  connectors?: Connector[];
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface BoardDoc {
  version: 1;
  id: string;
  title: string;
  color: CardColor;
  root: BoardNode;
  view?: Camera | null;
  views?: Record<string, Camera>;
  createdAt: number;
  updatedAt: number;
}

export interface BoardSummary {
  id: string;
  title: string;
  color: CardColor;
  file?: string;
  createdAt: number;
  updatedAt: number;
  columns: number;
  cards: number;
}

export interface WorkspaceIndex {
  version: 1;
  name: string;
  boardOrder: string[];
  recent: string[];
  summaries: Record<string, BoardSummary>;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspacePayload {
  dir: string;
  index: WorkspaceIndex;
}

export interface AssetPickResult {
  asset: string;
  dataUrl: string;
  name: string;
}

export interface PdfPickResult {
  asset: string;
  name: string;
  size?: number;
  format?: FileFormat;
}

export interface EpubChapter {
  id: string;
  index: number;
  href: string;
  title: string;
  html: string;
}

export interface EpubTocEntry {
  id: string;
  title: string;
  chapterIndex: number | null;
  fragment?: string;
  level: number;
}

export interface ParsedEpub {
  title: string;
  author: string;
  chapters: EpubChapter[];
  toc: EpubTocEntry[];
}

export interface MilaBridge {
  platform?: string;
  language?: import("./lib/i18n").Language;
  setLanguage?: (language: import("./lib/i18n").Language) => Promise<void>;
  workspace: {
    load: () => Promise<WorkspacePayload>;
    rename: (name: string) => Promise<{ index: WorkspaceIndex }>;
    setBoardOrder?: (order: string[]) => Promise<{ index: WorkspaceIndex }>;
    choose: () => Promise<{ dir: string | null }>;
    reveal: () => Promise<boolean>;
  };
  boards: {
    create: (payload: { title?: string; color?: CardColor; root: BoardNode }) => Promise<{ index: WorkspaceIndex; doc: BoardDoc }>;
    load: (id: string) => Promise<BoardDoc>;
    save: (payload: { id: string; doc: BoardDoc; preserveUpdatedAt?: boolean }) => Promise<{ index: WorkspaceIndex; updatedAt: number }>;
    delete: (id: string) => Promise<{ index: WorkspaceIndex }>;
  };
  assets: {
    pickImage: () => Promise<AssetPickResult | null>;
    /** Copy an image file from disk (dropped from Explorer, or chosen as folder icon) into the workspace assets. */
    importImage: (filePath: string) => Promise<AssetPickResult | null>;
    /** Copy an in-memory image (data URL, e.g. pasted screenshot or file-input File) into the workspace assets. */
    importImageData: (dataUrl: string, name: string) => Promise<AssetPickResult | null>;
    read: (asset: string, fileUrl?: boolean) => Promise<string | null>;
    pickPdf: () => Promise<PdfPickResult | null>;
    importPdf: (filePath: string) => Promise<PdfPickResult | null>;
    importPdfData: (bytes: Uint8Array, name: string) => Promise<PdfPickResult | null>;
    pickFile?: () => Promise<PdfPickResult | null>;
    importFile?: (filePath: string) => Promise<PdfPickResult | null>;
    importFileData?: (bytes: Uint8Array, name: string) => Promise<PdfPickResult | null>;
    parseEpub?: (asset: string) => Promise<ParsedEpub | null>;
    readBinary: (asset: string) => Promise<Uint8Array | null>;
    has?: (asset: string) => Promise<boolean>;
    writeBinary?: (asset: string, bytes: Uint8Array) => Promise<boolean>;
    openExternal?: (asset: string) => Promise<boolean>;
  };
  files: {
    /** Real filesystem path of a File coming from an OS drag & drop (empty string when unavailable). */
    getPath: (file: File) => string;
  };
  shell: {
    openExternal: (url: string) => Promise<boolean>;
  };
  app: {
    info: () => Promise<{ version: string; workspaceDir: string; platform: string }>;
  };
  window: {
    minimize: () => Promise<boolean>;
    toggleMaximize: () => Promise<boolean>;
    isMaximized: () => Promise<boolean>;
    getZoom?: () => Promise<number>;
    setZoom?: (factor: number) => Promise<number>;
    getTheme?: () => Promise<ThemeMode>;
    setTheme?: (theme: ThemeMode) => Promise<ThemeMode>;
    close: () => Promise<boolean>;
    closeNow: () => Promise<boolean>;
    onBeforeClose: (callback: () => void) => () => void;
    onMaximizedChange: (callback: (value: boolean) => void) => () => void;
    onZoomChange?: (callback: (factor: number) => void) => () => void;
  };
}

declare global {
  interface Window {
    mila?: MilaBridge;
  }
}

export type Selection =
  | { kind: "card"; id: string; columnId?: string }
  | { kind: "column"; id: string }
  | { kind: "connector"; id: string }
  | null;
