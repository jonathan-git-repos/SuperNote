import { tr, isChinese } from "./i18n";
import type { BoardNode, DocCard, FileFormat, PdfAnnotation, PdfCard, PdfHighlightColor } from "../types";

export interface PdfHighlightOption {
  id: PdfHighlightColor;
  label: string;
  swatch: string;
  fill: string;
  border: string;
}

export const PDF_HIGHLIGHT_COLORS: PdfHighlightOption[] = [
  {
    id: "yellow",
    get label() { return tr("Yellow", "黄色"); },
    swatch: "#f6c945",
    fill: "rgba(250, 204, 21, 0.34)",
    border: "#d99b00",
  },
  {
    id: "green",
    get label() { return tr("Green", "绿色"); },
    swatch: "#52c47c",
    fill: "rgba(34, 197, 94, 0.28)",
    border: "#16a34a",
  },
  {
    id: "blue",
    get label() { return tr("Blue", "蓝色"); },
    swatch: "#4fa3f7",
    fill: "rgba(59, 130, 246, 0.28)",
    border: "#2563eb",
  },
  {
    id: "rose",
    get label() { return tr("Rose", "粉红"); },
    swatch: "#f26b8a",
    fill: "rgba(244, 63, 94, 0.26)",
    border: "#e11d48",
  },
  {
    id: "purple",
    get label() { return tr("Purple", "紫色"); },
    swatch: "#a77cf5",
    fill: "rgba(139, 92, 246, 0.28)",
    border: "#7c3aed",
  },
];

export const PDF_HIGHLIGHT_COLOR_IDS = new Set<PdfHighlightColor>(["yellow", "green", "blue", "rose", "purple"]);

export function isPdfHighlightColor(value: unknown): value is PdfHighlightColor {
  return typeof value === "string" && PDF_HIGHLIGHT_COLOR_IDS.has(value as PdfHighlightColor);
}

export function pdfColorOption(color: PdfHighlightColor): PdfHighlightOption {
  return PDF_HIGHLIGHT_COLORS.find((c) => c.id === color) ?? PDF_HIGHLIGHT_COLORS[0];
}

/** Detect whether a File card (or filename/asset) is an EPUB or PDF. */
export function inferFileFormat(nameOrAsset?: string | null, explicit?: FileFormat): FileFormat {
  if (explicit === "epub" || explicit === "pdf") return explicit;
  if (nameOrAsset && /\.epub$/i.test(nameOrAsset.trim())) return "epub";
  return "pdf";
}

export function fileFormatOf(card: Pick<PdfCard, "format" | "asset" | "fileName">): FileFormat {
  if (card.format === "epub" || card.format === "pdf") return card.format;
  if (card.asset && /\.epub$/i.test(card.asset)) return "epub";
  if (card.fileName && /\.epub$/i.test(card.fileName)) return "epub";
  return "pdf";
}

export function fileFormatLabel(format: FileFormat): string {
  return format === "epub" ? "EPUB" : "PDF";
}

/** Strip `.pdf` or `.epub` extension from a filename to create a clean default File card title. */
export function pdfTitleFromName(name: string, format?: FileFormat): string {
  const clean = String(name || "").trim().replace(/\.(?:pdf|epub)$/i, "").trim();
  if (clean) return clean;
  return format === "epub" ? tr("Untitled EPUB", "未命名 EPUB") : tr("Untitled file", "未命名文件");
}

/* ------------------------------------------------------------------ */
/* PDF++ / EPUB style citation links (#pdf=... and #file=...)          */
/* ------------------------------------------------------------------ */

export interface PdfCitationTarget {
  pdfId: string;
  page: number;
  annotationId?: string;
  color?: PdfHighlightColor;
  format?: FileFormat;
}

export function buildPdfCitationUrl(target: PdfCitationTarget): string {
  const params = new URLSearchParams();
  if (target.format === "epub") {
    params.set("file", target.pdfId);
    params.set("ch", String(Math.max(1, Math.round(target.page || 1))));
  } else {
    params.set("pdf", target.pdfId);
    params.set("page", String(Math.max(1, Math.round(target.page || 1))));
  }
  if (target.annotationId) params.set("ann", target.annotationId);
  if (target.color && isPdfHighlightColor(target.color)) params.set("color", target.color);
  return `#${params.toString()}`;
}

export function parsePdfCitationUrl(rawHref: string | null | undefined): PdfCitationTarget | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  const pdfIndex = trimmed.indexOf("#pdf=");
  const fileIndex = trimmed.indexOf("#file=");
  const hashIndex = pdfIndex >= 0 ? pdfIndex : fileIndex;
  if (hashIndex < 0) return null;
  const query = trimmed.slice(hashIndex + 1);
  try {
    const params = new URLSearchParams(query);
    const pdfId = (params.get("pdf") || params.get("file"))?.trim();
    if (!pdfId) return null;
    const isFileLink = Boolean(params.get("file"));
    const rawPage = Number(params.get("page") || params.get("ch") || "1");
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const annotationId = params.get("ann")?.trim() || undefined;
    const rawColor = params.get("color")?.trim();
    const color = isPdfHighlightColor(rawColor) ? rawColor : undefined;
    return { pdfId, page, annotationId, color, format: isFileLink ? "epub" : "pdf" };
  } catch {
    return null;
  }
}

function escapeLinkLabel(text: string): string {
  return text.replace(/[\[\]\r\n]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Format an Obsidian PDF++ style citation in Markdown (works for both PDF pages and EPUB chapters):
 * - `"quote"` mode: blockquote with excerpt + optional user note + clickable deep-link back to the highlight.
 * - `"link"` mode: compact clickable citation link `[Title, p. N](#pdf=...)` or `[Title, Ch. N](#file=...)`.
 */
export function formatPdfCitationMarkdown(
  pdf: Pick<PdfCard, "id" | "title" | "format" | "asset" | "fileName">,
  annotation: Pick<PdfAnnotation, "id" | "page" | "kind" | "color" | "quote" | "note" | "chapterIndex" | "chapterTitle">,
  mode: "quote" | "link" = "quote",
): string {
  const format = fileFormatOf({ format: pdf.format, asset: pdf.asset ?? "", fileName: pdf.fileName });
  const title = escapeLinkLabel(pdf.title || (format === "epub" ? tr("Untitled EPUB", "未命名 EPUB") : tr("Untitled PDF", "未命名 PDF")));
  const locNum = format === "epub" && typeof annotation.chapterIndex === "number" ? annotation.chapterIndex + 1 : annotation.page;
  const url = buildPdfCitationUrl({
    pdfId: pdf.id,
    page: locNum,
    annotationId: annotation.id,
    color: annotation.color,
    format,
  });
  const locLabel =
    format === "epub"
      ? (isChinese() ? `第 ${locNum} 章` : `Ch. ${locNum}`)
      : `p. ${locNum}`;
  const link = `[${title}, ${locLabel}](${url})`;
  if (mode === "link") return link;

  const cleanQuote = annotation.quote.replace(/\r\n/g, "\n").trim();
  const cleanNote = annotation.note.replace(/\r\n/g, "\n").trim();
  const lines: string[] = [];

  if (cleanQuote) {
    for (const line of cleanQuote.split("\n")) {
      lines.push(`> ${line.trim()}`);
    }
  } else if (annotation.kind === "area") {
    lines.push(`> [${tr("Selected area", "框选区域")}]`);
  }
  lines.push(`> — ${link}`);

  if (cleanNote) {
    lines.push("");
    lines.push(cleanNote);
  }
  return lines.join("\n");
}

export function formatAllPdfAnnotationsMarkdown(
  pdf: Pick<PdfCard, "id" | "title" | "annotations" | "format" | "asset" | "fileName">,
): string {
  const sorted = sortPdfAnnotations(pdf.annotations);
  if (sorted.length === 0) return "";
  return sorted.map((ann) => formatPdfCitationMarkdown(pdf, ann, "quote")).join("\n\n");
}

export function sortPdfAnnotations(annotations: PdfAnnotation[]): PdfAnnotation[] {
  return [...annotations].sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    if (typeof a.startOffset === "number" && typeof b.startOffset === "number" && a.startOffset !== b.startOffset) {
      return a.startOffset - b.startOffset;
    }
    const ay = a.rects[0]?.y ?? 0;
    const by = b.rects[0]?.y ?? 0;
    if (Math.abs(ay - by) > 0.005) return ay - by;
    return a.createdAt - b.createdAt;
  });
}

/* ------------------------------------------------------------------ */
/* Sibling Document / PDF lookup on the same board level               */
/* ------------------------------------------------------------------ */

export interface SiblingDocItem {
  card: DocCard;
  columnId?: string;
  columnTitle?: string;
}

export interface SiblingPdfItem {
  card: PdfCard;
  columnId?: string;
  columnTitle?: string;
}

/** Collect all Document cards sitting on the same board level (both free canvas and inside columns). */
export function listSiblingDocs(board: BoardNode): SiblingDocItem[] {
  const items: SiblingDocItem[] = [];
  for (const free of board.freeCards) {
    if (free.card.type === "doc") items.push({ card: free.card });
  }
  for (const col of board.columns) {
    for (const card of col.cards) {
      if (card.type === "doc") {
        items.push({ card, columnId: col.id, columnTitle: col.title });
      }
    }
  }
  return items;
}

/** Collect all PDF cards sitting on the same board level (both free canvas and inside columns). */
export function listSiblingPdfs(board: BoardNode): SiblingPdfItem[] {
  const items: SiblingPdfItem[] = [];
  for (const free of board.freeCards) {
    if (free.card.type === "pdf") items.push({ card: free.card });
  }
  for (const col of board.columns) {
    for (const card of col.cards) {
      if (card.type === "pdf") {
        items.push({ card, columnId: col.id, columnTitle: col.title });
      }
    }
  }
  return items;
}

/** Recursively locate a PDF card anywhere in a BoardDoc tree, returning its board path. */
export function findPdfInTree(
  root: BoardNode,
  pdfId: string,
  prefix: string[] = [root.id],
): { card: PdfCard; pathIds: string[] } | null {
  for (const free of root.freeCards) {
    if (free.card.type === "pdf" && free.card.id === pdfId) {
      return { card: free.card, pathIds: prefix };
    }
  }
  for (const col of root.columns) {
    for (const card of col.cards) {
      if (card.type === "pdf" && card.id === pdfId) {
        return { card, pathIds: prefix };
      }
    }
  }
  for (const free of root.freeCards) {
    if (free.card.type === "folder") {
      const hit = findPdfInTree(free.card.board, pdfId, [...prefix, free.card.board.id]);
      if (hit) return hit;
    }
  }
  for (const col of root.columns) {
    for (const card of col.cards) {
      if (card.type === "folder") {
        const hit = findPdfInTree(card.board, pdfId, [...prefix, card.board.id]);
        if (hit) return hit;
      }
    }
  }
  return null;
}
