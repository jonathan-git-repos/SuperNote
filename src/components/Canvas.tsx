import { tr, isChinese } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Columns2,
  Copy,
  ImagePlus,
  LayoutGrid,
  Maximize2,
  Minus,
  Palette,
  Plus,
  Rows2,
  Trash2,
  X,
} from "lucide-react";
import {
  CARD_COLORS,
  DEFAULT_CONNECTOR_STYLE,
  type BoardNode,
  type Camera,
  type Card,
  type CardColor,
  type Column,
  type Connector,
  type ConnectorSide,
  type FreeCard,
} from "../types";
import {
  clamp,
  COLUMN_WIDTH,
  NOTE_WIDTH,
  currentBoard,
  findCardInBoard,
  findItemLocation,
  FOLDER_SIZE,
  FOLDER_INSET,
  round,
} from "../lib/model";
import {
  arrangeLayoutBoxes,
  selectionBounds,
  snapDrag,
  type ArrangeMode,
  type LayoutBox,
} from "../lib/cardLayout";
import {
  selectCamera,
  selectCurrentBoard,
  useWorkspace,
} from "../store/useWorkspace";
import { CardView } from "./Cards";
import { useItemResize } from "./useItemResize";
import { ColumnView } from "./ColumnView";
import {
  ConnectorsLayer,
  anchorForCard,
  anchorTowardCard,
  connectorCenter,
  connectorBoxElement,
  connectorWidth,
  type ConnectorPreview,
  connectorDash,
  draftCurve,
  facingSide,
  findEndpointElement,
  type Anchor,
  type Point,
  type RectBox,
} from "./Connectors";

const alignActions = [
  { mode: "align-left", get label() { return tr("Align left", "左对齐"); }, icon: AlignStartVertical },
  { mode: "align-center-x", get label() { return tr("Center horizontally", "水平居中"); }, icon: AlignCenterVertical },
  { mode: "align-right", get label() { return tr("Align right", "右对齐"); }, icon: AlignEndVertical },
  { mode: "align-top", get label() { return tr("Align top", "顶部对齐"); }, icon: AlignStartHorizontal },
  { mode: "align-center-y", get label() { return tr("Center vertically", "垂直居中"); }, icon: AlignCenterHorizontal },
  { mode: "align-bottom", get label() { return tr("Align bottom", "底部对齐"); }, icon: AlignEndHorizontal },
] as const;

export type ToolSnap = (type: Card["type"] | "column", x: number, y: number, bypass: boolean, preview: boolean) => Point;

interface CanvasProps {
  toolSnap: React.RefObject<ToolSnap | null>;
  onCardMenu: (event: ReactMouseEvent, card: Card, columnId?: string) => void;
  onColumnMenu: (event: ReactMouseEvent, column: Column) => void;
  onConnectorMenu: (event: ReactMouseEvent, connector: Connector) => void;
}

export const DEFAULT_CAMERA: Camera = { x: 108, y: 56, zoom: 1 };
const FALLBACK_WIDTH = 980;

/* ------------------------------------------------------------------ */
/* Drag & drop helpers for cards <-> columns                           */
/* ------------------------------------------------------------------ */

export type DropTargetRef =
  | { kind: "free" }
  | { kind: "column"; columnId: string; index: number; lineY: number }
  | { kind: "folder"; folderId: string; title: string; rect: DOMRect };

/** Check whether the pointer is directly over a sibling Board (folder card) icon tile to drop items into it. */
export function probeFolderDrop(
  clientX: number,
  clientY: number,
  excludeCardIds: Set<string>,
  excludeColumnIds: Set<string> = new Set(),
): Extract<DropTargetRef, { kind: "folder" }> | null {
  const stack = document.elementsFromPoint(clientX, clientY) as HTMLElement[];
  for (const el of stack) {
    if (el.closest(".is-dragging, .drag-ghost, .drag-drop-ring, .drag-drop-line, .drag-folder-ring, .drag-folder-pill")) continue;
    const folderCard = el.closest<HTMLElement>('.card[data-card-type="folder"]');
    if (!folderCard) continue;
    const folderId = folderCard.dataset.cardId;
    if (!folderId || excludeCardIds.has(folderId)) continue;
    const parentCol = folderCard.closest<HTMLElement>(".column");
    const parentColId = parentCol?.dataset.columnId;
    if (parentColId && excludeColumnIds.has(parentColId)) continue;

    const tile = folderCard.querySelector<HTMLElement>(".folder-tile");
    const tileRect = (tile ?? folderCard).getBoundingClientRect();
    if (parentCol) {
      // Inside a column: hitting the icon tile or the middle vertical band drops into the board;
      // hovering the top/bottom edges still lets you reorder cards above/below the board.
      const cardRect = folderCard.getBoundingClientRect();
      const padY = cardRect.height * 0.22;
      const onTile =
        clientX >= tileRect.left - 4 &&
        clientX <= tileRect.right + 4 &&
        clientY >= tileRect.top - 4 &&
        clientY <= tileRect.bottom + 4;
      const inMiddleBand =
        clientX >= cardRect.left &&
        clientX <= cardRect.right &&
        clientY >= cardRect.top + padY &&
        clientY <= cardRect.bottom - padY;
      if (!onTile && !inMiddleBand) continue;
      const label = folderCard.querySelector<HTMLElement>(".folder-label")?.textContent?.trim() || tr("Board", "新建文件夹");
      return { kind: "folder", folderId, title: label, rect: cardRect };
    }
    // On the free canvas: hitting the board's square icon tile (with a small 6px margin) drops inside it.
    if (
      clientX >= tileRect.left - 6 &&
      clientX <= tileRect.right + 6 &&
      clientY >= tileRect.top - 6 &&
      clientY <= tileRect.bottom + 6
    ) {
      const label = folderCard.querySelector<HTMLElement>(".folder-label")?.textContent?.trim() || tr("Board", "新建文件夹");
      return { kind: "folder", folderId, title: label, rect: tileRect };
    }
  }
  return null;
}

/** What sits under the pointer right now: a Board folder, a column (plus the slot to insert at), or the free canvas. */
export function probeDrop(
  clientX: number,
  clientY: number,
  excludeCardId: string | null,
  allowFolder = false,
): DropTargetRef {
  if (allowFolder) {
    const exclude = new Set<string>(excludeCardId ? [excludeCardId] : []);
    const folderHit = probeFolderDrop(clientX, clientY, exclude);
    if (folderHit) return folderHit;
  }
  const under = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  const colEl = under?.closest<HTMLElement>(".column");
  const columnId = colEl?.dataset.columnId;
  if (!colEl || !columnId || colEl.classList.contains("is-collapsed")) return { kind: "free" };
  const cardsEl = colEl.querySelector<HTMLElement>(".column-cards");
  if (!cardsEl) return { kind: "free" };
  const box = cardsEl.getBoundingClientRect();
  const slots = Array.from(cardsEl.querySelectorAll<HTMLElement>(":scope > .column-card-slot")).filter(
    (slot) => slot.dataset.cardId !== excludeCardId,
  );
  if (slots.length === 0) {
    return { kind: "column", columnId, index: 0, lineY: Math.max(box.top + 8, box.top + box.height / 2 - 8) };
  }
  for (let i = 0; i < slots.length; i++) {
    const r = slots[i].getBoundingClientRect();
    if (clientY < r.top + r.height / 2) {
      return { kind: "column", columnId, index: i, lineY: Math.max(box.top - 4, r.top - 5) };
    }
  }
  const last = slots[slots.length - 1].getBoundingClientRect();
  return { kind: "column", columnId, index: slots.length, lineY: last.bottom + 5 };
}

/** Floating highlight (ring around the target column/folder + insertion line or folder pill) drawn outside React's tree. */
export function createDropIndicator() {
  let line: HTMLDivElement | null = null;
  let ring: HTMLDivElement | null = null;
  let folderRing: HTMLDivElement | null = null;
  let folderPill: HTMLDivElement | null = null;
  const clearColumn = (): void => {
    line?.remove();
    line = null;
    ring?.remove();
    ring = null;
  };
  const clearFolder = (): void => {
    folderRing?.remove();
    folderRing = null;
    folderPill?.remove();
    folderPill = null;
  };
  const clear = (): void => {
    clearColumn();
    clearFolder();
  };
  const show = (target: DropTargetRef): void => {
    if (target.kind === "folder") {
      clearColumn();
      const r = target.rect;
      if (!folderRing) {
        folderRing = document.createElement("div");
        folderRing.className = "drag-folder-ring";
        document.body.appendChild(folderRing);
      }
      folderRing.style.left = `${r.left - 4}px`;
      folderRing.style.top = `${r.top - 4}px`;
      folderRing.style.width = `${r.width + 8}px`;
      folderRing.style.height = `${r.height + 8}px`;
      if (!folderPill) {
        folderPill = document.createElement("div");
        folderPill.className = "drag-folder-pill";
        document.body.appendChild(folderPill);
      }
      folderPill.textContent = isChinese() ? `松开移入「${target.title}」` : `Drop into “${target.title}”`;
      folderPill.style.left = `${Math.round(r.left + r.width / 2)}px`;
      folderPill.style.top = `${Math.max(52, Math.round(r.top - 10))}px`;
      return;
    }
    clearFolder();
    if (target.kind !== "column") {
      clearColumn();
      return;
    }
    const colEl = document.querySelector<HTMLElement>(`.column[data-column-id="${target.columnId}"]`);
    const boxEl = colEl?.querySelector<HTMLElement>(".column-cards");
    if (!colEl || !boxEl) {
      clearColumn();
      return;
    }
    const cr = colEl.getBoundingClientRect();
    const br = boxEl.getBoundingClientRect();
    if (!ring) {
      ring = document.createElement("div");
      ring.className = "drag-drop-ring";
      document.body.appendChild(ring);
    }
    ring.style.left = `${cr.left - 3}px`;
    ring.style.top = `${cr.top - 3}px`;
    ring.style.width = `${cr.width + 6}px`;
    ring.style.height = `${cr.height + 6}px`;
    if (!line) {
      line = document.createElement("div");
      line.className = "drag-drop-line";
      document.body.appendChild(line);
    }
    line.style.left = `${br.left + 2}px`;
    line.style.width = `${Math.max(24, br.width - 4)}px`;
    line.style.top = `${Math.round(target.lineY - 1.5)}px`;
  };
  return { show, clear };
}

/* ------------------------------------------------------------------ */
/* Magnetic snapping for connector drafts                              */
/* ------------------------------------------------------------------ */

/** Pointer distance from an object's visible bounds, in canvas pixels. */
const SNAP_RADIUS = 32;

interface ConnectorSnap {
  cardId: string;
  cardEl: HTMLElement;
  side: ConnectorSide;
  anchor: Anchor;
  center: Point;
}

/** Find the closest visible object within the magnetic range. */
function findConnectorSnap(
  canvas: HTMLElement,
  canvasRect: DOMRect,
  px: number,
  py: number,
  excludeCardId: string,
  referencePoint: Point,
): ConnectorSnap | null {
  let best: ConnectorSnap | null = null;
  let bestScore = Infinity;
  for (const target of canvas.querySelectorAll<HTMLElement>(".card[data-card-id], .column[data-column-id]")) {
    const id = target.dataset.cardId ?? target.dataset.columnId;
    if (!id || id === excludeCardId) continue;
    const box = connectorBoxElement(target).getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    const left = box.left - canvasRect.left, top = box.top - canvasRect.top;
    const dx = Math.max(left - px, 0, px - (left + box.width));
    const dy = Math.max(top - py, 0, py - (top + box.height));
    const distance = Math.hypot(dx, dy);
    if (distance > SNAP_RADIUS) continue;
    // A card inside a group takes precedence when the pointer is over both.
    const score = distance + (target.classList.contains("column") ? 0.5 : 0);
    if (score >= bestScore) continue;
    bestScore = score;
    const rect = { left, top, width: box.width, height: box.height };
    best = { cardId: id, cardEl: target, side: facingSide(referencePoint, rect),
      anchor: anchorTowardCard(target, referencePoint, canvasRect),
      center: connectorCenter(target, canvasRect) };
  }
  return best;
}

// The system clipboard carries only a private format token. Board data stays in this window.
const BOARD_CLIPBOARD = "application/x-supernote-selection";
let copiedObjects: {
  token: string; snapshot: BoardNode; workspace: string | undefined;
  origin: Point; pastes: number;
} | null = null;

export function Canvas({ toolSnap, onCardMenu, onColumnMenu, onConnectorMenu }: CanvasProps) {
  const board = useWorkspace(selectCurrentBoard) as BoardNode | null;
  const camera = useWorkspace(selectCamera);
  const background = useWorkspace((s) => s.canvasBackground);
  const pathIds = useWorkspace((s) => s.pathIds);
  const selection = useWorkspace((s) => s.selection);
  const selectedCardIds = useWorkspace((s) => s.selectedCardIds);
  const selectedColumnIds = useWorkspace((s) => s.selectedColumnIds);
  const selectedConnectorIds = useWorkspace((s) => s.selectedConnectorIds);
  const panMode = useWorkspace((s) => s.panMode);
  const openDocId = useWorkspace((s) => s.openDocId);
  const openPdfId = useWorkspace((s) => s.openPdfId);
  const readerOpen = openDocId !== null || openPdfId !== null;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<ConnectorPreview | null>(null);
  const draftPathRef = useRef<SVGPathElement>(null);
  const draftArrowRef = useRef<SVGPathElement>(null);
  const draftDotRef = useRef<SVGCircleElement>(null);
  const snapGuideRef = useRef<SVGPathElement>(null);
  const snapCenterRef = useRef<SVGCircleElement>(null);
  const draftRingRef = useRef<SVGCircleElement>(null);
  const draftLayerRef = useRef<SVGSVGElement>(null);
  const suppressContextRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [fileDragging, setFileDragging] = useState(false);
  const [marqueeRect, setMarqueeRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [batchColorOpen, setBatchColorOpen] = useState(false);
  const boardId = pathIds[pathIds.length - 1] ?? "root";
  const cam = camera ?? DEFAULT_CAMERA;
  const fittedRef = useRef<string | null>(null);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = canvasRef.current?.getBoundingClientRect();
      const state = useWorkspace.getState();
      const c = selectCamera(state) ?? DEFAULT_CAMERA;
      if (!rect) return { x: 0, y: 0 };
      return { x: (clientX - rect.left - c.x) / c.zoom, y: (clientY - rect.top - c.y) / c.zoom };
    },
    [],
  );

  const fitToContent = useCallback(() => {
    const canvas = canvasRef.current;
    const world = worldRef.current;
    const state = useWorkspace.getState();
    const current = selectCurrentBoard(state);
    if (!canvas || !world || !current) return;
    const objects = Array.from(
      world.querySelectorAll<HTMLElement>(":scope > .column, :scope > .free-card"),
    );
    const leftInset = 104;
    const rightInset = 48;
    const topInset = 36;
    const bottomInset = 84;
    if (objects.length === 0) {
      state.setCamera({ ...DEFAULT_CAMERA });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of objects) {
      minX = Math.min(minX, el.offsetLeft);
      minY = Math.min(minY, el.offsetTop);
      maxX = Math.max(maxX, el.offsetLeft + el.offsetWidth);
      maxY = Math.max(maxY, el.offsetTop + el.offsetHeight);
    }
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const availW = Math.max(120, canvas.clientWidth - leftInset - rightInset);
    const availH = Math.max(120, canvas.clientHeight - topInset - bottomInset);
    const zoom = clamp(Math.min(1, availW / contentW, availH / contentH), 0.2, 1);
    const hasFree = current.freeCards.length > 0;
    let x: number;
    let y: number;
    if (hasFree) {
      x = leftInset + (availW - contentW * zoom) / 2 - minX * zoom;
      y = topInset + (availH - contentH * zoom) / 2 - minY * zoom;
    } else {
      x = leftInset - minX * zoom;
      y = topInset - minY * zoom;
    }
    state.setCamera({ x: round(x), y: round(y), zoom: Math.round(zoom * 1000) / 1000 });
  }, []);

  /* First open of a board without a saved camera: fit its content. */
  useEffect(() => {
    if (!board) return;
    if (camera === null && fittedRef.current !== boardId) {
      fittedRef.current = boardId;
      const frame = window.requestAnimationFrame(() => fitToContent());
      return () => window.cancelAnimationFrame(frame);
    }
    fittedRef.current = boardId;
  }, [boardId, camera, board, fitToContent]);

  useEffect(() => {
    fittedRef.current = null;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.focus({ preventScroll: true });
    }
  }, [boardId]);

  /* Track viewport size for toolbar placement. */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = (): void => {
      useWorkspace.getState().setViewport(stage.clientWidth, stage.clientHeight);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  /* Drag image files from Windows Explorer (or another app) onto the canvas → image cards at the drop point. */
  useEffect(() => {
    const hasFiles = (event: DragEvent): boolean => Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files"));
    const insideCanvas = (x: number, y: number): boolean => {
      const canvas = canvasRef.current;
      if (!canvas) return false;
      const rect = canvas.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
      const under = document.elementFromPoint(x, y) as HTMLElement | null;
      return Boolean(under?.closest(".canvas")) && !under?.closest(".zoom-bar");
    };
    const indicator = createDropIndicator();
    let depth = 0;

    // Drags that happen inside the full-page note/PDF editor must not light up the canvas drop hint.
    const fromReaderPage = (event: DragEvent): boolean =>
      Boolean((event.target as HTMLElement | null)?.closest?.(".doc-page, .pdf-page, .reader-split-shell"));
    const onDragEnter = (event: DragEvent): void => {
      if (!hasFiles(event) || fromReaderPage(event)) return;
      event.preventDefault();
      depth += 1;
      setFileDragging(true);
    };
    const onDragOver = (event: DragEvent): void => {
      if (!hasFiles(event) || fromReaderPage(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      if (insideCanvas(event.clientX, event.clientY)) indicator.show(probeDrop(event.clientX, event.clientY, null));
      else indicator.clear();
    };
    const onDragLeave = (event: DragEvent): void => {
      if (!hasFiles(event) || fromReaderPage(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setFileDragging(false);
        indicator.clear();
      }
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event) || fromReaderPage(event)) return;
      event.preventDefault();
      depth = 0;
      setFileDragging(false);
      indicator.clear();
      const canvas = canvasRef.current;
      const data = event.dataTransfer;
      if (!canvas || !data) return;
      const x = event.clientX;
      const y = event.clientY;
      if (!insideCanvas(x, y)) return; // dropped outside the canvas: ignore (the global guard still blocks navigation)
      const files = Array.from(data.files || []);
      if (files.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      const state = useWorkspace.getState();
      const cam = selectCamera(state) ?? DEFAULT_CAMERA;
      const worldX = (x - rect.left - cam.x) / cam.zoom;
      const worldY = (y - rect.top - cam.y) / cam.zoom;
      const dropLinkEl = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(".card.card-link");
      const dropLinkId = dropLinkEl?.dataset.cardId;
      const target = probeDrop(x, y, null);
      const api = window.mila;

      void (async () => {
        if (dropLinkId) {
          for (const file of files) {
            const filePath = api?.files.getPath(file) ?? "";
            if (!filePath) continue;
            let imported: { asset: string } | null = null;
            try {
              imported = await api!.assets.importImage(filePath);
            } catch (error) {
              console.error(tr("[SuperNote] Link cover import failed", "[Mila] 导入链接封面图失败"), error);
            }
            if (imported) {
              useWorkspace.getState().updateCard(dropLinkId, undefined, (c) => {
                if (c.type === "link") c.asset = imported!.asset;
              });
              useWorkspace.getState().showToast(tr("Link cover updated", "已设置链接图片"));
              return;
            }
          }
          useWorkspace.getState().showToast(tr("Supported images: PNG, JPG, GIF, WebP, SVG, BMP and AVIF", "只支持图片文件：png / jpg / gif / webp / svg / bmp / avif"));
          return;
        }
        let addedImages = 0;
        let addedFiles = 0;
        let skipped = 0;
        for (const file of files) {
          const filePath = api?.files.getPath(file) ?? "";
          const isDocFile =
            /\.(?:pdf|epub)$/i.test(file.name) ||
            /\.(?:pdf|epub)$/i.test(filePath) ||
            file.type === "application/pdf" ||
            file.type === "application/epub+zip";
          if (isDocFile) {
            let importedFile: { asset: string; name: string } | null = null;
            try {
              if (filePath && (api?.assets.importFile || api?.assets.importPdf)) {
                importedFile = api.assets.importFile
                  ? await api.assets.importFile(filePath)
                  : await api.assets.importPdf(filePath);
              } else if (api?.assets.importFileData || api?.assets.importPdfData) {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const fallbackName = file.name || (file.type === "application/epub+zip" ? "book.epub" : "document.pdf");
                importedFile = api.assets.importFileData
                  ? await api.assets.importFileData(bytes, fallbackName)
                  : await api.assets.importPdfData(bytes, fallbackName);
              }
            } catch (error) {
              console.error(tr("[SuperNote] File import failed", "[SuperNote] 导入文件失败"), error);
            }
            if (!importedFile) {
              skipped += 1;
              continue;
            }
            const ws = useWorkspace.getState();
            const addedTotal = addedImages + addedFiles;
            if (target.kind === "column") {
              await ws.addCardToColumn(target.columnId, "pdf", target.index + addedTotal, importedFile.asset, importedFile.name);
            } else {
              const spread = (addedTotal * 28) / cam.zoom;
              await ws.addFreeCardAt("pdf", worldX + spread, worldY + spread, importedFile.asset, importedFile.name);
            }
            addedFiles += 1;
            continue;
          }
          if (!filePath) {
            skipped += 1;
            continue;
          }
          let imported: { asset: string } | null = null;
          try {
            imported = await api!.assets.importImage(filePath);
          } catch (error) {
            console.error(tr("[SuperNote] Image import failed", "[Mila] 导入图片失败"), error);
          }
          if (!imported) {
            skipped += 1;
            continue;
          }
          const ws = useWorkspace.getState();
          const addedTotal = addedImages + addedFiles;
          if (target.kind === "column") {
            await ws.addCardToColumn(target.columnId, "image", target.index + addedTotal, imported.asset);
          } else {
            // Several items dropped together are fanned out slightly so they don't stack exactly.
            const spread = (addedTotal * 28) / cam.zoom;
            await ws.addFreeCardAt("image", worldX + spread, worldY + spread, imported.asset);
          }
          addedImages += 1;
        }
        const current = useWorkspace.getState();
        const totalAdded = addedImages + addedFiles;
        if (totalAdded > 0) {
          if (addedFiles > 0 && addedImages === 0) {
            current.showToast(
              skipped > 0
                ? (isChinese() ? `已添加 ${addedFiles} 个文件，${skipped} 个文件不受支持` : `Files added: ${addedFiles} · Unsupported files: ${skipped}`)
                : addedFiles === 1
                  ? tr("File added. Double-click to read, annotate and split with a document.", "已添加文件 · 双击打开阅读、批注与分栏笔记")
                  : (isChinese() ? `已添加 ${addedFiles} 个文件` : `Added ${addedFiles} files`),
            );
          } else if (addedImages > 0 && addedFiles === 0) {
            current.showToast(
              skipped > 0
                ? (isChinese() ? `已添加 ${addedImages} 张图片，${skipped} 个文件不是支持的格式` : `Images added: ${addedImages} · Unsupported files: ${skipped}`)
                : addedImages === 1
                  ? tr("Image added. Drag to move it or add a caption below.", "已添加图片 · 在图片下方写说明，按住图片即可拖动")
                  : (isChinese() ? `已添加 ${addedImages} 张图片，已自动错开摆放` : `Added and staggered ${addedImages} images`),
            );
          } else {
            current.showToast(
              isChinese()
                ? `已添加 ${addedFiles} 个文件和 ${addedImages} 张图片`
                : `Added ${addedFiles} files and ${addedImages} images`,
            );
          }
        } else if (skipped > 0) {
          current.showToast(tr("Supported files: PDF, EPUB and images (PNG, JPG, GIF, WebP, SVG, BMP, AVIF)", "支持的文件格式：PDF、EPUB 以及图片（png / jpg / gif / webp / svg / bmp / avif）"));
        }
      })();
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      indicator.clear();
    };
  }, []);

  // Native clipboard events keep board objects, screenshots and text editing separate.
  // Text inputs and the full-page/day editors retain their own paste handling.
  useEffect(() => {
    const onClipboard = (event: ClipboardEvent): void => {
      const state = useWorkspace.getState();
      const canvas = canvasRef.current;
      if (!canvas || !state.doc || state.view !== "board" || state.openDocId !== null || state.openPdfId !== null ||
          document.querySelector('.dialog-overlay, .day-editor[open]')) return;
      const target = event.target instanceof Element ? event.target : null;
      const active = document.activeElement instanceof Element ? document.activeElement : null;
      const editing = "input, textarea, [contenteditable='true'], .doc-page, .pdf-page, .reader-split-shell, .day-editor";
      if (target?.closest(editing) || active?.closest(editing)) return;
      const data = event.clipboardData;
      if (!data || event.defaultPrevented) return;
      const camera = selectCamera(state) ?? DEFAULT_CAMERA;
      const origin = { x: (canvas.clientWidth / 2 - camera.x) / camera.zoom,
        y: (canvas.clientHeight / 2 - camera.y) / camera.zoom };
      if (event.type === "copy") {
        const rect = canvas.getBoundingClientRect();
        const snapshot = state.captureSelection(id => {
          const el = findEndpointElement(canvas, id);
          if (!el) return undefined;
          const p = connectorCenter(el, rect);
          return { x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom };
        });
        if (!snapshot) return;
        const token = crypto.randomUUID();
        data.setData(BOARD_CLIPBOARD, token);
        event.preventDefault();
        copiedObjects = { token, snapshot, workspace: state.info?.workspaceDir, origin, pastes: 0 };
        state.showToast(tr("Selection copied", "已复制所选对象"));
        return;
      }
      if (copiedObjects && data.getData(BOARD_CLIPBOARD) === copiedObjects.token) {
        event.preventDefault();
        if (copiedObjects.workspace !== state.info?.workspaceDir) {
          state.showToast(tr("Paste in the original workspace", "请在原工作区粘贴"));
          return;
        }
        const offset = 28 * ++copiedObjects.pastes;
        state.pasteSelection(copiedObjects.snapshot, origin.x - copiedObjects.origin.x + offset,
          origin.y - copiedObjects.origin.y + offset);
        return;
      }
      const api = window.mila;
      if (!api) return;
      const files = Array.from(data.files).filter((file) => file.type.startsWith("image/"));
      if (!files.length) return;
      event.preventDefault();
      const boardKey = state.doc.id + "/" + state.pathIds.join("/");
      const workspaceDir = state.info?.workspaceDir;
      const cam = selectCamera(state) ?? DEFAULT_CAMERA;
      const x = (canvas.clientWidth / 2 - cam.x) / cam.zoom;
      const y = (canvas.clientHeight / 2 - cam.y) / cam.zoom;
      const sameBoard = () => {
        const now = useWorkspace.getState();
        return now.view === "board" && now.openDocId === null && now.openPdfId === null && now.info?.workspaceDir === workspaceDir &&
          now.doc && now.doc.id + "/" + now.pathIds.join("/") === boardKey;
      };
      void (async () => {
        let added = 0, failed = 0;
        for (const file of files) {
          if (!sameBoard()) break;
          try {
            if (file.size > 80 * 1024 * 1024) { failed++; continue; }
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result ?? ""));
              reader.onerror = () => reject(reader.error ?? new Error(tr("Could not read the image", "读取图片失败")));
              reader.readAsDataURL(file);
            });
            if (!sameBoard()) break;
            const imported = await api.assets.importImageData(dataUrl, file.name || "clipboard.png");
            if (!imported) { failed++; continue; }
            if (!sameBoard()) break;
            await useWorkspace.getState().addFreeCardAt("image", x + added * 28 / cam.zoom,
              y + added * 28 / cam.zoom, imported.asset);
            added++;
          } catch (error) {
            console.error(tr("[SuperNote] Image paste failed", "[SuperNote] 粘贴图片失败"), error);
            failed++;
          }
        }
        if (!sameBoard()) return;
        useWorkspace.getState().showToast(added
          ? failed ? (isChinese() ? `已粘贴 ${added} 张图片，${failed} 张未能导入` : `Images pasted: ${added} · Failed: ${failed}`) : (isChinese() ? `已粘贴 ${added} 张图片` : `Images pasted: ${added}`)
          : tr("Could not paste the image. Check its format and size.", "图片粘贴失败，请检查图片格式或大小"));
      })();
    };
    window.addEventListener("copy", onClipboard);
    window.addEventListener("paste", onClipboard);
    return () => {
      window.removeEventListener("copy", onClipboard);
      window.removeEventListener("paste", onClipboard);
    };
  }, []);

  /* Wheel: pan; Ctrl/Cmd + wheel: zoom around pointer. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".zoom-bar")) return;
      if (!event.ctrlKey && !event.metaKey) {
        for (let el = target; el && el !== canvas; el = el.parentElement) {
          if (el.matches(".card-content, .column-cards") && el.scrollHeight > el.clientHeight &&
              getComputedStyle(el).overflowY === "auto") return;
        }
      }
      event.preventDefault();
      const state = useWorkspace.getState();
      const c = selectCamera(state) ?? DEFAULT_CAMERA;
      if (event.ctrlKey || event.metaKey) {
        const rect = canvas.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const nextZoom = clamp(c.zoom * Math.exp(-event.deltaY * 0.0015), 0.2, 2.5);
        const wx = (px - c.x) / c.zoom;
        const wy = (py - c.y) / c.zoom;
        state.setCamera({ x: px - wx * nextZoom, y: py - wy * nextZoom, zoom: nextZoom });
      } else {
        const horizontal = event.shiftKey && Math.abs(event.deltaX) < Math.abs(event.deltaY);
        const dx = horizontal ? event.deltaY : event.deltaX;
        const dy = horizontal ? 0 : event.deltaY;
        state.setCamera({ x: c.x - dx, y: c.y - dy, zoom: c.zoom });
      }
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  /* Touch two-finger pinch-to-zoom/pan + single-finger long-press (480ms) context menu for iPhone / iPad PWA. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let pinch: {
      dist: number;
      midX: number;
      midY: number;
      cam: Camera;
    } | null = null;
    let longPressTimer: number | null = null;
    let longPressStart: { x: number; y: number } | null = null;

    const clearLongPress = (): void => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      longPressStart = null;
    };

    const measureTouches = (touches: TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      return {
        dist: Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY)),
        midX: (t0.clientX + t1.clientX) / 2,
        midY: (t0.clientY + t1.clientY) / 2,
      };
    };

    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length === 2) {
        clearLongPress();
        const m = measureTouches(event.touches);
        const camNow = selectCamera(useWorkspace.getState()) ?? DEFAULT_CAMERA;
        pinch = { ...m, cam: { ...camNow } };
        event.preventDefault();
        return;
      }
      if (event.touches.length === 1) {
        clearLongPress();
        const target = event.target as HTMLElement | null;
        if (!target || target.closest("input, textarea, [contenteditable='true'], button, .zoom-bar")) return;
        const cardWrap = target.closest<HTMLElement>(".free-card, .column-card-slot");
        const colEl = target.closest<HTMLElement>(".column");
        if (!cardWrap && !colEl) return;
        const t = event.touches[0];
        longPressStart = { x: t.clientX, y: t.clientY };
        const clientX = t.clientX;
        const clientY = t.clientY;
        longPressTimer = window.setTimeout(() => {
          longPressTimer = null;
          const boardNow = selectCurrentBoard(useWorkspace.getState());
          if (!boardNow) return;
          const synthetic = {
            clientX,
            clientY,
            preventDefault: () => {},
            stopPropagation: () => {},
          } as unknown as ReactMouseEvent;
          if (cardWrap?.dataset.cardId) {
            const card = findCardInBoard(boardNow, cardWrap.dataset.cardId);
            if (card) {
              onCardMenu(synthetic, card, colEl?.dataset.columnId);
              return;
            }
          }
          if (colEl?.dataset.columnId) {
            const column = boardNow.columns.find((c) => c.id === colEl.dataset.columnId);
            if (column) onColumnMenu(synthetic, column);
          }
        }, 480);
      }
    };

    const onTouchMove = (event: TouchEvent): void => {
      if (longPressStart && event.touches.length === 1) {
        const t = event.touches[0];
        if (Math.hypot(t.clientX - longPressStart.x, t.clientY - longPressStart.y) > 10) {
          clearLongPress();
        }
      }
      if (event.touches.length !== 2 || !pinch) return;
      clearLongPress();
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const m = measureTouches(event.touches);
      const scale = m.dist / pinch.dist;
      const nextZoom = clamp(pinch.cam.zoom * scale, 0.2, 2.5);
      const startPx = pinch.midX - rect.left;
      const startPy = pinch.midY - rect.top;
      const curPx = m.midX - rect.left;
      const curPy = m.midY - rect.top;
      const wx = (startPx - pinch.cam.x) / pinch.cam.zoom;
      const wy = (startPy - pinch.cam.y) / pinch.cam.zoom;
      useWorkspace.getState().setCamera({
        x: curPx - wx * nextZoom,
        y: curPy - wy * nextZoom,
        zoom: nextZoom,
      });
    };

    const onTouchEnd = (event: TouchEvent): void => {
      clearLongPress();
      if (event.touches.length < 2) pinch = null;
    };

    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd);
    canvas.addEventListener("touchcancel", onTouchEnd);
    return () => {
      clearLongPress();
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [onCardMenu, onColumnMenu]);

  /* Space held: pan cursor + allow dragging from anywhere. */
  useEffect(() => {
    const isEditable = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      return Boolean(el?.closest("input, textarea, [contenteditable='true'], [contenteditable]"));
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== "Space" || isEditable(event.target) || (event.target as HTMLElement)?.closest?.(".card-calendar button")) return;
      const state = useWorkspace.getState();
      if (state.view !== "board" || state.openDocId !== null || state.openPdfId !== null) return;
      event.preventDefault();
      setSpaceHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code === "Space") setSpaceHeld(false);
    };
    const onBlur = (): void => setSpaceHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  /* Keyboard shortcuts for canvas actions (editing fields keep native shortcuts). */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true'], [contenteditable]")) return;
      if (target?.closest(".dialog-overlay")) return;
      if (event.key === "Enter" && target?.closest(".card-calendar button")) return;
      const state = useWorkspace.getState();
      if (state.view !== "board" || !state.doc) return;
      // The full-page note/PDF editor covers the board: canvas shortcuts (Delete, undo, arrows…) must not
      // delete or move the card sitting underneath the page.
      if (state.openDocId !== null || state.openPdfId !== null || target?.closest(".doc-page, .pdf-page, .reader-split-shell")) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        state.redo();
        return;
      }
      if (mod && event.key.toLowerCase() === "a") {
        const boardNow = currentBoard(state.doc.root, state.pathIds);
        if (boardNow.freeCards.length > 0 || boardNow.columns.length > 0 || (boardNow.connectors?.length ?? 0) > 0) {
          event.preventDefault();
          state.setMultiSelection(
            boardNow.freeCards.map((f) => f.card.id),
            boardNow.columns.map((c) => c.id),
            (boardNow.connectors ?? []).map((c) => c.id),
          );
        }
        return;
      }
      if (mod && event.key.toLowerCase() === "d") {
        if (state.selectedCardIds.length > 0 || state.selectedColumnIds.length > 0 || state.selection?.kind === "card") {
          event.preventDefault();
          state.batchDuplicate();
        }
        return;
      }
      if (mod || event.altKey) return;
      const totalSelected = state.selectedCardIds.length + state.selectedColumnIds.length + state.selectedConnectorIds.length;
      if (event.key === "Delete" || event.key === "Backspace") {
        if (totalSelected > 0 || state.selection) {
          event.preventDefault();
          state.deleteSelection();
        }
        return;
      }
      if (event.key === "Escape") {
        setBatchColorOpen(false);
        if (state.panMode) {
          event.preventDefault();
          state.setPanMode(false);
        }
        if (totalSelected > 0 || state.selection) {
          event.preventDefault();
          state.clearSelection();
        }
        return;
      }
      if (event.key === "Enter" && state.selection?.kind === "card" && totalSelected <= 1) {
        const boardNow = currentBoard(state.doc.root, state.pathIds);
        const card = findCardInBoard(boardNow, state.selection.id);
        if (card?.type === "folder") {
          event.preventDefault();
          state.enterFolder(card.id);
        } else if (card?.type === "doc") {
          event.preventDefault();
          state.openDoc(card.id);
        } else if (card?.type === "pdf") {
          event.preventDefault();
          state.openPdf(card.id);
        }
        return;
      }
      if (event.key.startsWith("Arrow") && (totalSelected > 0 || state.selection)) {
        const step = event.shiftKey ? 32 : 8;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const boardNow = currentBoard(state.doc.root, state.pathIds);
        if (totalSelected > 1) {
          event.preventDefault();
          const cardSet = new Set(state.selectedCardIds);
          const colSet = new Set(state.selectedColumnIds);
          const cardUpdates = boardNow.freeCards
            .filter((f) => cardSet.has(f.card.id))
            .map((f) => ({ id: f.card.id, x: f.x + dx, y: f.y + dy }));
          const colUpdates = boardNow.columns
            .filter((c) => colSet.has(c.id))
            .map((c) => ({ id: c.id, x: c.x + dx, y: c.y + dy }));
          state.moveBoardItems(cardUpdates, colUpdates);
        } else if (state.selection?.kind === "column") {
          const col = boardNow.columns.find((c) => c.id === state.selection!.id);
          if (col) {
            event.preventDefault();
            state.moveColumn(col.id, col.x + dx, col.y + dy);
          }
        } else if (state.selection) {
          const loc = findItemLocation(boardNow, state.selection.id);
          if (loc && !loc.column) {
            const free = boardNow.freeCards[loc.freeIndex];
            event.preventDefault();
            state.moveFreeCard(free.card.id, free.x + dx, free.y + dy);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const startPan = (event: ReactPointerEvent): void => {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    const isRightButton = event.button === 2;
    if (!isRightButton) event.preventDefault();
    const state = useWorkspace.getState();
    const c = selectCamera(state) ?? DEFAULT_CAMERA;
    const startX = event.clientX;
    const startY = event.clientY;
    const camStart = { ...c };
    let moved = false;
    if (!isRightButton) setIsPanning(true);
    canvasRef.current?.focus({ preventScroll: true });
    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > (isRightButton ? 5 : 3)) {
        moved = true;
        if (isRightButton) {
          suppressContextRef.current = true;
          setIsPanning(true);
        }
      }
      if (!moved) return;
      ev.preventDefault();
      useWorkspace.getState().setCamera({ x: camStart.x + dx, y: camStart.y + dy, zoom: camStart.zoom });
    };
    const onUp = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setIsPanning(false);
      if (isRightButton && moved) {
        window.setTimeout(() => {
          suppressContextRef.current = false;
        }, 60);
        return;
      }
      if (!moved && !isRightButton) {
        const st = useWorkspace.getState();
        st.clearSelection();
        if (st.editBase !== null) st.endEdit();
      }
    };
    const onCancel = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setIsPanning(false);
      suppressContextRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  /**
   * Start dragging a new connection from one of a card's four edge dots.
   * A rubber-band line follows the pointer and magnetically snaps to the nearest edge midpoint
   * (or to the facing side of the card under the pointer); releasing creates the link at that snap point.
   */
  const startConnect = (
    event: ReactPointerEvent,
    endpointId: string,
    side: ConnectorSide,
    endpointKind: "card" | "column" = "card",
  ): void => {
    if (event.button !== 0) return;
    const canvas = canvasRef.current;
    const pathEl = draftPathRef.current;
    const arrowEl = draftArrowRef.current;
    const dotEl = draftDotRef.current;
    const ringEl = draftRingRef.current;
    const layerEl = draftLayerRef.current;
    if (!canvas || !pathEl || !arrowEl || !dotEl || !ringEl || !layerEl) return;
    const workspace = useWorkspace.getState();
    if (!selectCurrentBoard(workspace)) return;
    event.preventDefault();
    event.stopPropagation();

    const srcEl = findEndpointElement(canvas, endpointId);
    if (!srcEl) return;
    const cRect = canvas.getBoundingClientRect();
    const anchor = anchorForCard(srcEl, side, cRect);
    const previewWidth = connectorWidth(undefined, cam.zoom);
    pathEl.style.strokeLinecap = "butt";
    const previewDash = connectorDash(DEFAULT_CONNECTOR_STYLE, previewWidth) ?? "none";
    layerEl.style.setProperty("--draft-color", "var(--conn-default)");
    layerEl.style.setProperty("--draft-width", `${previewWidth}px`);
    layerEl.style.setProperty("--draft-dash", previewDash);
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    let hoverEl: HTMLElement | null = null;
    let snap: { cardId: string; side: ConnectorSide } | null = null;
    let lastSnapKey = "";

    const triggerSnapPulse = (): void => {
      layerEl.classList.remove("is-snap-pulse");
      void layerEl.getBoundingClientRect();
      layerEl.classList.add("is-snap-pulse");
    };

    const setTarget = (cardEl: HTMLElement | null, snapSide: ConnectorSide | null): void => {
      if (hoverEl && hoverEl !== cardEl) {
        hoverEl.classList.remove("connect-target");
        delete hoverEl.dataset.snapSide;
      }
      hoverEl = cardEl;
      if (!hoverEl) return;
      hoverEl.classList.add("connect-target");
      if (snapSide) hoverEl.dataset.snapSide = snapSide;
      else delete hoverEl.dataset.snapSide;
    };

    const updateDraft = (clientX: number, clientY: number): void => {
      const px = clientX - cRect.left;
      const py = clientY - cRect.top;
      const found = findConnectorSnap(canvas, cRect, px, py, endpointId, anchor.point);
      if (found) {
        snap = { cardId: found.cardId, side: found.side };
        if (lastSnapKey !== `${found.cardId}:${found.side}`) {
          setPreview({ path: pathEl, arrow: arrowEl, connector: {
            id: "draft", from: endpointId, fromSide: side, to: found.cardId, toSide: found.side,
          } });
        }
        dotEl.style.opacity = "0";
        ringEl.style.opacity = "0";
        layerEl.classList.add("is-snapped");
        const nextKey = `${found.cardId}:${found.side}`;
        if (nextKey !== lastSnapKey) {
          lastSnapKey = nextKey;
          triggerSnapPulse();
        }
        setTarget(found.cardEl, found.side);
      } else {
        snap = null;
        if (lastSnapKey) setPreview(null);
        lastSnapKey = "";
        pathEl.setAttribute("d", draftCurve(anchor.point, anchor.normal, { x: px, y: py }));
        arrowEl.removeAttribute("d");
        dotEl.setAttribute("cx", String(round(px)));
        dotEl.setAttribute("cy", String(round(py)));
        dotEl.style.opacity = "1";
        ringEl.style.opacity = "0";
        layerEl.classList.remove("is-snapped", "is-snap-pulse");
        setTarget(null, null);
      }
    };
    const clearDraft = (): void => {
      setPreview(null);
      pathEl.removeAttribute("d");
      arrowEl.removeAttribute("d");
      dotEl.setAttribute("cx", "-20");
      dotEl.setAttribute("cy", "-20");
      dotEl.style.opacity = "0";
      ringEl.style.opacity = "0";
      layerEl.classList.remove("is-snapped", "is-snap-pulse");
      layerEl.style.removeProperty("--draft-color");
      layerEl.style.removeProperty("--draft-width");
      layerEl.style.removeProperty("--draft-dash");
    };

    workspace.select({ kind: endpointKind, id: endpointId });
    document.body.classList.add("is-connecting");
    updateDraft(event.clientX, event.clientY);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* not fatal: window listeners still receive the pointer events */
    }

    const cleanup = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      try {
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      document.body.classList.remove("is-connecting");
      setTarget(null, null);
      clearDraft();
    };

    const onMove = (ev: PointerEvent): void => {
      updateDraft(ev.clientX, ev.clientY);
    };
    const onUp = (): void => {
      const chosen = snap;
      cleanup();
      if (!chosen) return; // released away from every connection point: cancel
      const result = useWorkspace.getState().addConnector(endpointId, side, chosen.cardId, chosen.side);
      if (result === "exists") useWorkspace.getState().showToast(tr("An identical line exists. Try reversing its direction.", "这组完全相同的连线已经存在了 · 可以换个边缘圆点或反向连一条"));
    };
    const onCancel = (): void => cleanup();
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  /**
   * Grab either end of an existing connector (the tail or the arrow head), pull it away and drop it
   * onto another card / edge to re-attach it. Pulling it loose onto blank space removes the connector
   * (undoable with Ctrl+Z); pressing Esc cancels without deleting.
   */
  const startRetarget = (event: ReactPointerEvent, connectorId: string, end: "from" | "to"): void => {
    if (event.button !== 0) return;
    const canvas = canvasRef.current, path = draftPathRef.current, arrow = draftArrowRef.current;
    if (!canvas || !path || !arrow) return;
    const connector = selectCurrentBoard(useWorkspace.getState())?.connectors?.find((c) => c.id === connectorId);
    if (!connector) return;
    event.preventDefault(); event.stopPropagation();
    useWorkspace.getState().select({ kind: "connector", id: connectorId });
    const rect = canvas.getBoundingClientRect();
    const fixedId = end === "from" ? connector.to : connector.from;
    const group = canvas.querySelector<SVGElement>(`.connector-group[data-connector-id="${connectorId}"]`);
    const guides = canvas.querySelector<SVGElement>(`.connector-guide-group[data-connector-id="${connectorId}"]`);
    const fixedPoint = end === "from" ? connector.toPoint : connector.fromPoint;
    const fixedElement = fixedId ? findEndpointElement(canvas, fixedId) : null;
    const fixed = fixedElement ? connectorCenter(fixedElement, rect)
      : fixedPoint ? { x: cam.x + fixedPoint.x * cam.zoom, y: cam.y + fixedPoint.y * cam.zoom } : null;
    if (!fixed) return;
    let moved = false;
    let last = { x: event.clientX, y: event.clientY };
    let chosen: { cardId: string; side: ConnectorSide } | null = null;
    const start = { ...last };
    const layer = draftLayerRef.current;
    const guide = snapGuideRef.current;
    const center = snapCenterRef.current;
    layer?.style.setProperty("--draft-color", connector.color ?? "var(--conn-default)");
    layer?.style.setProperty("--draft-width", `${connectorWidth(connector.width, cam.zoom)}px`);
    layer?.style.setProperty("--draft-dash", connectorDash(connector.lineStyle ?? DEFAULT_CONNECTOR_STYLE, connectorWidth(connector.width, cam.zoom)) ?? "none");
    const move = (ev: PointerEvent) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!moved && Math.hypot(last.x - start.x, last.y - start.y) < 4) return;
      moved = true;
      document.body.classList.add("is-retargeting");
      if (group) group.style.opacity = "0";
      if (guides) guides.style.opacity = "0";
      const px = last.x - rect.left, py = last.y - rect.top;
      const found = findConnectorSnap(canvas, rect, px, py, fixedId, fixed);
      chosen = found ? { cardId: found.cardId, side: found.side } : null;
      if (guide && center) {
        guide.style.display = found ? "" : "none";
        center.style.display = found ? "" : "none";
        if (found) {
          center.setAttribute("cx", String(found.center.x));
          center.setAttribute("cy", String(found.center.y));
        }
      }
      const world = { x: round((px - cam.x) / cam.zoom), y: round((py - cam.y) / cam.zoom) };
      const candidate = { ...connector, [end]: found?.cardId ?? "",
        [end + "Side"]: found?.side ?? (end === "from" ? "right" : "left"),
        [end + "Point"]: found ? undefined : world };
      setPreview({ connector: candidate, path, arrow, movingEnd: end });
      draftLayerRef.current?.classList.add("is-snapped");
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", key, true);
      document.body.classList.remove("is-retargeting");
      if (group) group.style.opacity = "";
      if (guides) guides.style.opacity = "";
      setPreview(null); path.removeAttribute("d"); arrow.removeAttribute("d");
      draftLayerRef.current?.classList.remove("is-snapped");
      if (guide) guide.style.display = "none";
      if (center) center.style.display = "none";
      layer?.style.removeProperty("--draft-color");
      layer?.style.removeProperty("--draft-width");
      layer?.style.removeProperty("--draft-dash");
    };
    const up = () => {
      cleanup();
      if (!moved) return;
      if (chosen) {
        const result = useWorkspace.getState().moveConnectorEndpoint(connectorId, end, chosen.cardId, chosen.side);
        if (result === "exists") useWorkspace.getState().showToast(tr("This line already exists", "这组连线已经存在"));
      } else useWorkspace.getState().detachConnectorEnd(connectorId, end,
        (last.x - rect.left - cam.x) / cam.zoom, (last.y - rect.top - cam.y) / cam.zoom);
    };
    const cancel = () => cleanup();
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", key, true);
  };

  const measureFreeBox = useCallback((free: FreeCard): LayoutBox => {
    const el = worldRef.current?.querySelector<HTMLElement>(`.free-card[data-free-id="${free.card.id}"]`);
    const isFolder = free.card.type === "folder" || free.card.type === "pdf";
    const width = el?.offsetWidth || free.width || 288;
    const visibleWidth = isFolder ? el?.querySelector<HTMLElement>(".folder-tile")?.offsetWidth || 92 : width;
    return {
      id: free.card.id, x: free.x + (width - visibleWidth) / 2, y: free.y,
      centerHeight: isFolder ? el?.querySelector<HTMLElement>(".folder-tile")?.offsetHeight : undefined,
      width: visibleWidth, height: el?.offsetHeight || (isFolder ? 132 : 140), isFolder,
    };
  }, []);

  const measureColumnBox = useCallback((col: Column): LayoutBox => {
    const el = worldRef.current?.querySelector<HTMLElement>(`.column[data-column-id="${col.id}"]`);
    return {
      id: `col:${col.id}`,
      x: col.x,
      y: col.y,
      width: el?.offsetWidth || col.width,
      height: el?.offsetHeight || 220,
      isFolder: false,
    };
  }, []);

  // Toolbar tools have no mounted card yet. Resolve their known bounds at the
  // same grab offset used for creation and use the live board as the snap target.
  useEffect(() => {
    let targets: LayoutBox[] | null = null;
    toolSnap.current = (type, x, y, bypass, preview) => {
      const current = selectCurrentBoard(useWorkspace.getState());
      if (!current || bypass) {
        targets = null;
        return { x, y };
      }
      targets ??= [...current.freeCards.map(measureFreeBox), ...current.columns.map(measureColumnBox)];
      const isFolder = type === "folder" || type === "pdf";
      const width = isFolder ? 92 : type === "note" || type === "image" ? NOTE_WIDTH : COLUMN_WIDTH;
      const heights = { column: 126, note: 52, folder: 120, pdf: 120, todo: 112, image: 220, link: 160, calendar: 310, doc: 168 };
      const box = { id: "new", x: x - (type === "column" ? 28 : width / 2),
        y: y - (type === "column" ? 20 : isFolder ? 50 : 46), width, height: heights[type], isFolder };
      const snap = snapDrag(box, targets, cam.zoom, false);
      if (!preview) targets = null;
      return { x: x + snap.x - box.x, y: y + snap.y - box.y };
    };
    return () => { toolSnap.current = null; };
  }, [toolSnap, measureFreeBox, measureColumnBox, cam.zoom]);

  const applyArrange = useCallback(
    (mode: ArrangeMode): void => {
      const state = useWorkspace.getState();
      const boardNow = selectCurrentBoard(state);
      const total = state.selectedCardIds.length + state.selectedColumnIds.length;
      if (!boardNow || total < 2) return;
      const cardSet = new Set(state.selectedCardIds);
      const colSet = new Set(state.selectedColumnIds);
      const selectedFree = boardNow.freeCards.filter((f) => cardSet.has(f.card.id));
      const selectedCols = boardNow.columns.filter((c) => colSet.has(c.id));
      const boxes: LayoutBox[] = [
        ...selectedFree.map((f) => {
          const box = measureFreeBox(f);
          // Reserve the full caption width in rows and grids.
          return box.isFolder && !mode.startsWith("align-") ? { ...box, x: f.x, width: FOLDER_SIZE } : box;
        }),
        ...selectedCols.map((c) => measureColumnBox(c)),
      ];
      if (boxes.length < 2) return;
      const arranged = arrangeLayoutBoxes(boxes, mode);
      const originalX = new Map(selectedFree.map((f) => [f.card.id, f.x]));
      const inset = new Map(boxes.map((b) => [b.id, b.x - (originalX.get(b.id) ?? b.x)]));
      const cardUpdates: Array<{ id: string; x: number; y: number }> = [];
      const colUpdates: Array<{ id: string; x: number; y: number }> = [];
      for (const pos of arranged) {
        if (pos.id.startsWith("col:")) colUpdates.push({ id: pos.id.slice(4), x: pos.x, y: pos.y });
        else cardUpdates.push({ ...pos, x: pos.x - (inset.get(pos.id) ?? 0) });
      }
      const labels: Partial<Record<ArrangeMode, string>> = {
        row: tr("Arranged in a row", "已并排等距排列"),
        column: tr("Arranged in a column", "已并列等距排列"),
        grid: tr("Arranged in a grid", "已按网格整齐排列"),
        "distribute-h": tr("Distributed horizontally", "已水平等距分布"),
        "distribute-v": tr("Distributed vertically", "已垂直等距分布"),
      };
      const label = labels[mode] ?? (isChinese() ? `已${alignActions.find((a) => a.mode === mode)?.label}` : `${alignActions.find((a) => a.mode === mode)?.label}`);
      state.moveBoardItems(cardUpdates, colUpdates, (isChinese() ? `${label}（${boxes.length} 项）` : `${label} (${boxes.length})`));
      window.requestAnimationFrame(() => window.dispatchEvent(new Event("mila:layout")));
    },
    [measureFreeBox, measureColumnBox],
  );

  useEffect(() => {
    const onArrange = (event: Event): void => {
      const mode = (event as CustomEvent<ArrangeMode>).detail;
      if (mode) applyArrange(mode);
    };
    window.addEventListener("mila:arrange", onArrange);
    return () => window.removeEventListener("mila:arrange", onArrange);
  }, [applyArrange]);

  useEffect(() => {
    if (selectedCardIds.length + selectedColumnIds.length < 2) setBatchColorOpen(false);
  }, [selectedCardIds.length, selectedColumnIds.length]);

  /** Unified group drag for any mix of multi-selected free cards, folders, and columns. */
  const startGroupDrag = (event: ReactPointerEvent, columnId?: string): boolean => {
    const state = useWorkspace.getState();
    const boardNow = selectCurrentBoard(state);
    if (!boardNow) return false;
    const single = columnId && !(state.selectedColumnIds.includes(columnId) &&
      state.selectedCardIds.length + state.selectedColumnIds.length + state.selectedConnectorIds.length > 1);
    const cardSet = new Set(single ? [] : state.selectedCardIds);
    const colSet = new Set(single ? [columnId] : state.selectedColumnIds);
    const lines = single ? [] : (boardNow.connectors ?? []).filter((c) => state.selectedConnectorIds.includes(c.id));
    const boxes = [...boardNow.freeCards.map(measureFreeBox), ...boardNow.columns.map(measureColumnBox)];
    const moving = (b: LayoutBox) => b.id.startsWith("col:") ? colSet.has(b.id.slice(4)) : cardSet.has(b.id);
    const bounds = selectionBounds(boxes.filter(moving));
    const others = boxes.filter((b) => !moving(b));
    const zoom = (selectCamera(state) ?? DEFAULT_CAMERA).zoom || 1;
    const startX = event.clientX;
    const startY = event.clientY;
    const cardItems = boardNow.freeCards
      .filter((f) => cardSet.has(f.card.id))
      .map((f) => ({
        id: f.card.id,
        origX: f.x,
        origY: f.y,
        el: worldRef.current?.querySelector<HTMLElement>(`.free-card[data-free-id="${f.card.id}"]`) ?? null,
      }));
    const colItems = boardNow.columns
      .filter((c) => colSet.has(c.id))
      .map((c) => ({
        id: c.id,
        origX: c.x,
        origY: c.y,
        el: worldRef.current?.querySelector<HTMLElement>(`.column[data-column-id="${c.id}"]`) ?? null,
      }));
    let dx = 0;
    let dy = 0;
    let moved = false;
    let folderTarget: Extract<DropTargetRef, { kind: "folder" }> | null = null;
    const indicator = createDropIndicator();
    const onMove = (ev: PointerEvent): void => {
      dx = (ev.clientX - startX) / zoom;
      dy = (ev.clientY - startY) / zoom;
      if (!moved) {
        if (Math.hypot(dx, dy) <= 4) return;
        moved = true;
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-dragging-card");
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.isContentEditable) active.blur();
        for (const item of cardItems) item.el?.classList.add("is-dragging");
        for (const item of colItems) item.el?.classList.add("is-dragging");
      }
      ev.preventDefault();
      folderTarget = probeFolderDrop(ev.clientX, ev.clientY, cardSet, colSet);
      indicator.show(folderTarget ?? { kind: "free" });
      if (!folderTarget) {
        const snap = snapDrag({ ...bounds, x: bounds.x + dx, y: bounds.y + dy }, others, zoom, ev.altKey);
        dx = snap.x - bounds.x;
        dy = snap.y - bounds.y;
      }
      for (const item of cardItems) if (item.el) item.el.style.transform = `translate(${dx}px, ${dy}px)`;
      for (const item of colItems) if (item.el) item.el.style.transform = `translate(${dx}px, ${dy}px)`;
      window.dispatchEvent(new Event("mila:layout"));
    };
    const finishGroup = (commit: boolean): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      indicator.clear();
      document.body.classList.remove("is-dragging-card");
      for (const item of cardItems) {
        if (item.el) {
          item.el.style.transform = "";
          item.el.classList.remove("is-dragging");
        }
      }
      for (const item of colItems) {
        if (item.el) {
          item.el.style.transform = "";
          item.el.classList.remove("is-dragging");
        }
      }
      if (moved && commit) {
        if (folderTarget) {
          useWorkspace.getState().moveItemsIntoFolder(folderTarget.folderId, {
            cardIds: cardItems.map((item) => item.id),
            columnIds: colItems.map((item) => item.id),
            connectorIds: lines.map((item) => item.id),
          });
        } else {
          useWorkspace.getState().moveBoardItems(
            cardItems.map((item) => ({ id: item.id, x: item.origX + dx, y: item.origY + dy })),
            colItems.map((item) => ({ id: item.id, x: item.origX + dx, y: item.origY + dy })),
            undefined,
            lines.map((item) => ({ id: item.id, dx, dy })),
          );
        }
        window.requestAnimationFrame(() => window.dispatchEvent(new Event("mila:layout")));
      }
    };
    const onUp = (): void => finishGroup(true);
    const onCancel = (): void => finishGroup(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return true;
  };

  /** Drag a translucent marquee box on blank canvas to multi-select free cards, folders & columns. */
  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    event.preventDefault();
    const cRect = canvas.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const initialCards = additive ? [...useWorkspace.getState().selectedCardIds] : [];
    const initialCols = additive ? [...useWorkspace.getState().selectedColumnIds] : [];
    const initialLines = additive ? [...useWorkspace.getState().selectedConnectorIds] : [];
    let moved = false;

    canvas.focus({ preventScroll: true });

    const hitItems = (
      left: number,
      top: number,
      right: number,
      bottom: number,
    ): { cards: string[]; columns: string[]; lines: string[] } => {
      const cards: string[] = [];
      const columns: string[] = [];
      const cardNodes = canvas.querySelectorAll<HTMLElement>(".world > .free-card");
      for (const el of cardNodes) {
        const id = el.dataset.freeId;
        if (!id) continue;
        const target = el.classList.contains("free-folder") || el.classList.contains("free-pdf")
          ? el.querySelector<HTMLElement>(".folder-tile") ?? el
          : el;
        const r = target.getBoundingClientRect();
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          cards.push(id);
        }
      }
      const colNodes = canvas.querySelectorAll<HTMLElement>(".world > .column");
      for (const el of colNodes) {
        const id = el.dataset.columnId;
        if (!id) continue;
        const r = el.getBoundingClientRect();
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          columns.push(id);
        }
      }
      const lines: string[] = [];
      for (const path of canvas.querySelectorAll<SVGPathElement>(".connector-group .connector-line")) {
        const id = path.closest<SVGGElement>(".connector-group")?.dataset.connectorId;
        if (!id) continue;
        const length = path.getTotalLength();
        const steps = Math.max(1, Math.min(600, Math.ceil(length / 4)));
        for (let i = 0; i <= steps; i++) {
          const p = path.getPointAtLength(length * i / steps);
          if (p.x + cRect.left >= left && p.x + cRect.left <= right &&
              p.y + cRect.top >= top && p.y + cRect.top <= bottom) {
            lines.push(id); break;
          }
        }
      }
      return { cards, columns, lines };
    };

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) <= 4) return;
      moved = true;
      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const right = Math.max(startX, ev.clientX);
      const bottom = Math.max(startY, ev.clientY);
      setMarqueeRect({
        left: left - cRect.left,
        top: top - cRect.top,
        width: right - left,
        height: bottom - top,
      });
      const hits = hitItems(left, top, right, bottom);
      const mergedCards = additive ? Array.from(new Set([...initialCards, ...hits.cards])) : hits.cards;
      const mergedCols = additive ? Array.from(new Set([...initialCols, ...hits.columns])) : hits.columns;
      const mergedLines = additive ? Array.from(new Set([...initialLines, ...hits.lines])) : hits.lines;
      useWorkspace.getState().setMultiSelection(mergedCards, mergedCols, mergedLines);
    };

    const finish = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setMarqueeRect(null);
      const st = useWorkspace.getState();
      if (!moved) {
        if (!additive) st.clearSelection();
        if (st.editBase !== null) st.endEdit();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const isBlankTarget = (target: EventTarget): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return !el.closest(".column, .free-card, button, input, textarea, .zoom-bar, .arrange-bar, .connectors-layer");
  };

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    // Right-drag pans the canvas smoothly (short right-click still opens context menus).
    if (event.button === 2) {
      if (!target.closest("input, textarea, [contenteditable='true']")) startPan(event);
      return;
    }
    // Middle mouse, Space + left drag, explicit Hand/Pan mode, or single-finger touch on blank canvas => pan canvas.
    if (
      event.button === 1 ||
      (event.button === 0 && (spaceHeld || ((useWorkspace.getState().panMode || event.pointerType === "touch") && isBlankTarget(target))))
    ) {
      startPan(event);
      return;
    }
    // Default left-drag on blank canvas => instant Marquee Box Select for batch operations!
    if (event.button === 0 && isBlankTarget(target)) {
      startMarquee(event);
      return;
    }
    const cardEl = target.closest<HTMLElement>(".free-card, .column-card-slot");
    const colEl = target.closest<HTMLElement>(".column");
    const interactive = Boolean(target.closest("input, textarea, button, [contenteditable='true'], [contenteditable]"));
    const st = useWorkspace.getState();
    const totalMulti = st.selectedCardIds.length + st.selectedColumnIds.length + st.selectedConnectorIds.length;
    if (cardEl) {
      const cardId = cardEl.dataset.cardId;
      if (cardId) {
        if (colEl && cardEl.classList.contains("column-card-slot")) {
          st.select({ kind: "card", id: cardId, columnId: colEl.dataset.columnId });
          startColumnCardDrag(event, cardId);
        } else if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
          if (!(totalMulti > 1 && st.selectedCardIds.includes(cardId))) {
            st.select({ kind: "card", id: cardId });
          }
        }
      }
      if (!interactive) canvasRef.current?.focus({ preventScroll: true });
      return;
    }
    if (colEl) {
      const colId = colEl.dataset.columnId;
      if (colId && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (!(totalMulti > 1 && st.selectedColumnIds.includes(colId))) {
          st.select({ kind: "column", id: colId });
        }
      }
      if (!interactive) canvasRef.current?.focus({ preventScroll: true });
    }
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest(".column, .free-card, button, input, textarea, [contenteditable], .zoom-bar, .connectors-layer")) return;
    const world = screenToWorld(event.clientX, event.clientY);
    useWorkspace.getState().addFreeNoteAt(world.x, world.y);
  };

  /** Grab a free card directly (no handle). Small movements stay clicks, real movement drags. */
  const startCardDrag = (event: ReactPointerEvent, cardId: string): void => {
    if (event.button !== 0) return;
    if (canvasRef.current?.classList.contains("space-pan")) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, a, .image-wrap.is-empty, .image-wrap.is-broken, .link-cover.is-empty, .link-cover.is-broken")) return;
    const state = useWorkspace.getState();
    const boardNow = selectCurrentBoard(state);
    if (!boardNow) return;
    const free = boardNow.freeCards.find((f) => f.card.id === cardId);
    if (!free) return;

    // Ctrl / Shift + click toggles this free card/folder in multi-selection without dragging.
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      state.toggleSelectFreeCard(cardId);
      canvasRef.current?.focus({ preventScroll: true });
      return;
    }

    // A focused editor selects text. An unfocused editor can start a card drag,
    // while a click without movement still focuses it for editing.
    const editor = target.closest<HTMLElement>("[contenteditable='true']");
    if (editor && editor === document.activeElement) return;

    // Multi-selection group drag: dragging any selected free card moves the whole group together.
    if (state.selectedCardIds.length + state.selectedColumnIds.length + state.selectedConnectorIds.length > 1 && state.selectedCardIds.includes(cardId)) {
      startGroupDrag(event);
      return;
    }

    const zoom = (selectCamera(state) ?? DEFAULT_CAMERA).zoom || 1;
    const startX = event.clientX;
    const startY = event.clientY;

    let cardEl = worldRef.current?.querySelector<HTMLElement>(`.free-card[data-free-id="${cardId}"]`) ?? null;
    if (!cardEl) return;
    state.select({ kind: "card", id: cardId });
    const movingBox = measureFreeBox(free);
    const otherBoxes: LayoutBox[] = [
      ...boardNow.freeCards.filter((f) => f.card.id !== cardId).map((f) => measureFreeBox(f)),
      ...boardNow.columns.map((c) => measureColumnBox(c)),
    ];
    const origX = free.x;
    const origY = free.y;
    let dx = 0;
    let dy = 0;
    let dropX = origX;
    let dropY = origY;
    let moved = false;
    let lastX = startX;
    let lastY = startY;
    let dropTarget: DropTargetRef = { kind: "free" };
    let dragActive = true;
    const indicator = createDropIndicator();
    const onMove = (ev: PointerEvent): void => {
      dx = (ev.clientX - startX) / zoom;
      dy = (ev.clientY - startY) / zoom;
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!moved) {
        if (Math.hypot(dx, dy) <= 4) return;
        moved = true;
        const active = document.activeElement as HTMLElement | null;
        if (active && cardEl && cardEl.contains(active) && active.isContentEditable) active.blur();
        window.getSelection()?.removeAllRanges();
        cardEl?.classList.add("is-dragging");
        document.body.classList.add("is-dragging-card");
        window.requestAnimationFrame(() => {
          if (!dragActive) return;
          const fresh = worldRef.current?.querySelector<HTMLElement>(`.free-card[data-free-id="${cardId}"]`);
          if (fresh) {
            cardEl = fresh;
            fresh.classList.add("is-dragging");
            fresh.style.transform = `translate(${dropX - origX}px, ${dropY - origY}px)`;
          }
        });
      }
      ev.preventDefault();
      if (cardEl) {
        dropTarget = probeDrop(lastX, lastY, cardId, true);
        indicator.show(dropTarget);
        if (dropTarget.kind === "free" && !ev.altKey) {
          const snap = snapDrag({ ...movingBox, x: movingBox.x + dx, y: movingBox.y + dy }, otherBoxes, zoom, false);
          dropX = origX + snap.x - movingBox.x;
          dropY = snap.y;
          cardEl.classList.toggle("is-snap-align", snap.snappedX || snap.snappedY);
        } else {
          dropX = origX + dx;
          dropY = origY + dy;
          cardEl.classList.remove("is-snap-align");
        }
        cardEl.style.transform = `translate(${dropX - origX}px, ${dropY - origY}px)`;
        window.dispatchEvent(new Event("mila:layout"));
      }
    };
    const finish = (commit: boolean): void => {
      dragActive = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      indicator.clear();
      document.body.classList.remove("is-dragging-card");
      if (cardEl) {
        cardEl.style.transform = "";
        cardEl.classList.remove("is-dragging", "is-snap-align");
      }
      if (!moved || !commit) return;
      const ws = useWorkspace.getState();
      if (dropTarget.kind === "folder") {
        ws.moveItemsIntoFolder(dropTarget.folderId, { cardIds: [cardId] });
      } else if (dropTarget.kind === "column") {
        ws.moveCardTo(cardId, { kind: "column", columnId: dropTarget.columnId, index: dropTarget.index });
      } else {
        ws.moveFreeCard(cardId, dropX, dropY);
      }
      window.requestAnimationFrame(() => window.dispatchEvent(new Event("mila:layout")));
    };
    const onUp = (): void => finish(true);
    const onCancel = (): void => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  /**
   * Grab a card inside a column directly: drag up/down to reorder, into another column to move it,
   * or out onto the canvas to turn it into a free card. A plain click still edits the text.
   */
  const startColumnCardDrag = (event: ReactPointerEvent, cardId: string): void => {
    if (event.button !== 0) return;
    if (canvasRef.current?.classList.contains("space-pan")) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, a, .image-wrap.is-empty, .image-wrap.is-broken, .link-cover.is-empty, .link-cover.is-broken")) return;
    const editor = target.closest<HTMLElement>("[contenteditable='true']");
    if (editor && editor === document.activeElement) return;
    const state0 = useWorkspace.getState();
    const boardNow = selectCurrentBoard(state0);
    const loc = boardNow ? findItemLocation(boardNow, cardId) : null;
    if (!boardNow || !loc || !loc.column) return;
    const slot = worldRef.current?.querySelector<HTMLElement>(`.column-card-slot[data-card-id="${cardId}"]`);
    const cardEl = slot?.querySelector<HTMLElement>(":scope > .card");
    if (!slot || !cardEl) return;
    const zoom = selectCamera(state0)?.zoom ?? 1;
    const others = [...boardNow.freeCards.map(measureFreeBox), ...boardNow.columns.map(measureColumnBox)];
    const folder = loc.card.type === "folder" || loc.card.type === "pdf";
    const freeWidth = folder ? FOLDER_SIZE : loc.card.type === "note" || loc.card.type === "image"
      ? loc.card.columnWidth ?? NOTE_WIDTH : COLUMN_WIDTH;
    let placement: Point | null = null;
    const rect = cardEl.getBoundingClientRect();
    const grabOffsetX = event.clientX - rect.left;
    const grabOffsetY = event.clientY - rect.top;
    const startX = event.clientX;
    const startY = event.clientY;
    let lastX = startX;
    let lastY = startY;
    let moved = false;
    let ghost: HTMLDivElement | null = null;
    let dropTarget: DropTargetRef = { kind: "free" };
    const indicator = createDropIndicator();

    const cleanup = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      indicator.clear();
      document.body.classList.remove("is-dragging-card");
      ghost?.remove();
      ghost = null;
      slot.classList.remove("is-drag-source");
    };

    const onMove = (ev: PointerEvent): void => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!moved) {
        if (Math.hypot(lastX - startX, lastY - startY) <= 4) return;
        moved = true;
        const active = document.activeElement as HTMLElement | null;
        if (active && slot.contains(active) && (active.isContentEditable || active.tagName === "INPUT")) active.blur();
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-dragging-card");
        ghost = document.createElement("div");
        ghost.className = folder ? "drag-ghost free-folder" : "drag-ghost";
        if (loc.card.type === "note" && loc.card.height) {
          if (folder) ghost.style.setProperty("--tile-height", loc.card.height + "px");
          else {
            ghost.dataset.sized = "true";
            ghost.style.height = loc.card.height + "px";
          }
        }
        ghost.style.left = `${rect.left}px`;
        ghost.style.top = `${rect.top}px`;
        ghost.style.width = `${freeWidth}px`;
        ghost.style.transformOrigin = "top left";
        ghost.style.transform = `scale(${zoom})`;
        const clone = cardEl.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
        clone.setAttribute("aria-hidden", "true");
        ghost.appendChild(clone);
        document.body.appendChild(ghost);
        slot.classList.add("is-drag-source");
      }
      ev.preventDefault();
      dropTarget = probeDrop(lastX, lastY, cardId, true);
      if (ghost) {
        const left = lastX - grabOffsetX;
        const top = lastY - grabOffsetY;
        const world = screenToWorld(left, top);
        const inset = folder ? FOLDER_INSET : 0;
        const snap = snapDrag({
          id: cardId, x: world.x + inset, y: world.y, width: freeWidth - inset * 2,
          height: ghost.offsetHeight, isFolder: folder, centerHeight: folder ? loc.card.height : undefined,
        }, others, zoom, ev.altKey || dropTarget.kind !== "free");
        placement = { x: snap.x - inset, y: snap.y };
        ghost.style.left = `${left + (placement.x - world.x) * zoom}px`;
        ghost.style.top = `${top + (placement.y - world.y) * zoom}px`;
      }
      indicator.show(dropTarget);
    };

    const finish = (commit: boolean): void => {
      cleanup();
      if (!moved || !commit) return;
      const canvasRect = canvasRef.current?.getBoundingClientRect();
      if (
        canvasRect &&
        (lastX < canvasRect.left || lastX > canvasRect.right || lastY < canvasRect.top || lastY > canvasRect.bottom)
      ) {
        return; // released outside the canvas: cancel
      }
      const ws = useWorkspace.getState();
      if (dropTarget.kind === "folder") {
        ws.moveItemsIntoFolder(dropTarget.folderId, { cardIds: [cardId] });
      } else if (dropTarget.kind === "column") {
        ws.moveCardTo(cardId, { kind: "column", columnId: dropTarget.columnId, index: dropTarget.index });
      } else {
        // Pulled out of the column: place the new free card under the pointer, keeping the grab offset.
        const world = placement ?? screenToWorld(lastX - grabOffsetX, lastY - grabOffsetY);
        ws.moveCardTo(cardId, { kind: "free", x: world.x, y: world.y });
      }
    };
    const onUp = (): void => finish(true);
    const onCancel = (): void => finish(false);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (suppressContextRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest(".zoom-bar, .connectors-layer")) return;
    if (target.closest("input, textarea")) return; // keep native copy/paste menu inside URL fields
    const state = useWorkspace.getState();
    const boardNow = selectCurrentBoard(state);
    if (!boardNow) return;
    const cardWrap = target.closest<HTMLElement>(".free-card, .column-card-slot");
    const colEl = target.closest<HTMLElement>(".column");
    if (cardWrap) {
      const cardId = cardWrap.dataset.cardId;
      const card = cardId ? findCardInBoard(boardNow, cardId) : null;
      if (card) {
        event.preventDefault();
        event.stopPropagation();
        onCardMenu(event, card, colEl?.dataset.columnId);
        return;
      }
    }
    if (colEl?.dataset.columnId) {
      const column = boardNow.columns.find((c) => c.id === colEl.dataset.columnId);
      if (column) {
        event.preventDefault();
        event.stopPropagation();
        onColumnMenu(event, column);
      }
    }
  };

  const zoomAtCenter = (nextZoom: number): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const state = useWorkspace.getState();
    const c = selectCamera(state) ?? DEFAULT_CAMERA;
    const px = canvas.clientWidth / 2;
    const py = canvas.clientHeight / 2;
    const zoom = clamp(nextZoom, 0.2, 2.5);
    const wx = (px - c.x) / c.zoom;
    const wy = (py - c.y) / c.zoom;
    state.setCamera({ x: px - wx * zoom, y: py - wy * zoom, zoom });
  };

  if (!board) {
    return <div className="stage canvas-stage" ref={stageRef} />;
  }

  const isEmpty = board.columns.length === 0 && board.freeCards.length === 0 && !(board.connectors?.length);
  const selectedCardId = selection?.kind === "card" ? selection.id : undefined;
  const multiCardSet = new Set(selectedCardIds);
  const multiColSet = new Set(selectedColumnIds);
  const multiCount = selectedCardIds.length + selectedColumnIds.length;

  return (
    <div className="stage canvas-stage" ref={stageRef}>
      <div
        ref={canvasRef}
        data-background={background}
        className={`canvas${spaceHeld || panMode ? " space-pan" : ""}${isPanning ? " is-panning" : ""}${fileDragging ? " is-file-dragging" : ""}`}
        tabIndex={0}
        style={{
          ["--grid-size" as string]: `${12 * cam.zoom * 2 ** -Math.round(Math.log2(cam.zoom))}px`,
          ["--grid-x" as string]: `${cam.x}px`,
          ["--grid-y" as string]: `${cam.y}px`,
        }}
        onPointerDown={onCanvasPointerDown}
        onDoubleClick={onCanvasDoubleClick}
        onContextMenu={onCanvasContextMenu}
        onDragStart={(event) => event.preventDefault()}
      >
        <ConnectorsLayer
          preview={preview}
          board={board}
          canvasRef={canvasRef}
          zoom={cam.zoom}
          selectedId={selection?.kind === "connector" ? selection.id : null}
          selectedIds={selectedConnectorIds}
          onMenu={onConnectorMenu}
          onRetargetStart={startRetarget}
        />
        <div
          ref={worldRef}
          className="world"
          style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}
        >
          {board.columns.map((column) => (
            <ColumnView
              key={column.id}
              column={column}
              selected={multiColSet.has(column.id) || (selection?.kind === "column" && selection.id === column.id)}
              selectedCardId={selectedCardId}
              onDragStart={(event) => startGroupDrag(event, column.id)}
            />
          ))}
          {board.freeCards.map((free) => (
            <FreeCardItem
              key={free.card.id}
              free={free}
              selected={
                multiCardSet.has(free.card.id) ||
                (selection?.kind === "card" && selection.id === free.card.id && !selection.columnId)
              }
              onStartDrag={startCardDrag}
            />
          ))}
        </div>
        {/* Rubber-band preview while dragging a new connection; snaps into exact final connector state. */}
        <svg ref={draftLayerRef} className="connector-draft-layer" aria-hidden="true">
          <path ref={draftPathRef} className="connector-draft-path" />
          <path ref={draftArrowRef} className="connector-draft-arrow" />
          <path ref={snapGuideRef} className="connector-snap-guide" style={{ display: "none" }} />
          <circle ref={snapCenterRef} className="connector-snap-center" r="3" style={{ display: "none" }} />
          <circle ref={draftRingRef} className="connector-snap-ring" cx="-20" cy="-20" r="10" />
          <circle ref={draftDotRef} className="connector-draft-dot" cx="-20" cy="-20" r="4.5" style={{ opacity: 0 }} />
        </svg>
      </div>

      {marqueeRect && (
        <div
          className="marquee-box"
          style={{
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height,
          }}
          aria-hidden="true"
        />
      )}

      {multiCount >= 2 && !readerOpen && (
        <div className="arrange-bar" role="toolbar" aria-label={tr("Layout", "布局编排")}>
          <span className="arrange-count">{multiCount} {tr("selected", "项已选")}</span>
          <span className="arrange-sep" />
          <button type="button" className="arrange-btn" title={tr("Align tops and space evenly in a row", "横向并排、顶部齐平并等间距排列")} onClick={() => applyArrange("row")}>
            <Columns2 size={14} />
            <span>{tr("Row", "并排等距")}</span>
          </button>
          <button type="button" className="arrange-btn" title={tr("Align left edges and space evenly in a column", "纵向并列、左侧齐平并等间距排列")} onClick={() => applyArrange("column")}>
            <Rows2 size={14} />
            <span>{tr("Column", "并列等距")}</span>
          </button>
          <button type="button" className="arrange-btn" title={tr("Arrange in a grid", "自动多行多列整齐网格排列")} onClick={() => applyArrange("grid")}>
            <LayoutGrid size={14} />
            <span>{tr("Grid", "网格排列")}</span>
          </button>
          <span className="arrange-sep" />
          <button
            type="button"
            className="arrange-btn icon-only"
            disabled={multiCount < 3}
            title={multiCount < 3 ? tr("Select at least three objects to distribute horizontally", "水平等距分布（至少选中 3 项）") : tr("Space evenly between the leftmost and rightmost objects", "水平等距分布：保持两端位置，中间等间距")}
            aria-label={tr("Distribute horizontally", "水平等距分布")}
            onClick={() => applyArrange("distribute-h")}
          >
            <AlignHorizontalSpaceAround size={15} />
          </button>
          <button
            type="button"
            className="arrange-btn icon-only"
            disabled={multiCount < 3}
            title={multiCount < 3 ? tr("Select at least three objects to distribute vertically", "垂直等距分布（至少选中 3 项）") : tr("Space evenly between the top and bottom objects", "垂直等距分布：保持两端位置，中间等间距")}
            aria-label={tr("Distribute vertically", "垂直等距分布")}
            onClick={() => applyArrange("distribute-v")}
          >
            <AlignVerticalSpaceAround size={15} />
          </button>
          {alignActions.map(({ mode, label, icon: Icon }) => (
            <button key={mode} type="button" className="arrange-btn icon-only"
              title={label} aria-label={label} onClick={() => applyArrange(mode)}>
              <Icon size={15} />
            </button>
          ))}
          <span className="arrange-sep" />
          <div className="arrange-color-wrap">
            <button
              type="button"
              className={`arrange-btn icon-only${batchColorOpen ? " is-active" : ""}`}
              title={tr("Recolor selection", "批量修改颜色")}
              aria-label={tr("Recolor selection", "批量修改颜色")}
              aria-expanded={batchColorOpen}
              onClick={() => setBatchColorOpen((v) => !v)}
            >
              <Palette size={15} />
            </button>
            {batchColorOpen && (
              <div className="arrange-color-popover" role="menu" aria-label={tr("Colors", "批量配色")}>
                {CARD_COLORS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-swatch-id={opt.id}
                    className="swatch-btn"
                    title={(isChinese() ? `全部设为：${opt.label}` : `Apply ${opt.label} to all`)}
                    aria-label={opt.label}
                    style={{ ["--swatch" as string]: opt.swatch }}
                    onClick={() => {
                      useWorkspace.getState().batchSetColor(opt.id as CardColor);
                      setBatchColorOpen(false);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="arrange-btn icon-only"
            title={tr("Duplicate selection (Ctrl+D)", "批量复制选中项（Ctrl+D）")}
            aria-label={tr("Duplicate", "批量复制")}
            onClick={() => useWorkspace.getState().batchDuplicate()}
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="arrange-btn icon-only danger"
            title={tr("Delete selection (Delete)", "批量删除选中项（Delete）")}
            aria-label={tr("Delete", "批量删除")}
            onClick={() => useWorkspace.getState().deleteSelection()}
          >
            <Trash2 size={14} />
          </button>
          <span className="arrange-sep" />
          <button
            type="button"
            className="arrange-btn icon-only"
            title={tr("Deselect (Esc)", "取消多选（Esc）")}
            aria-label={tr("Deselect", "取消多选")}
            onClick={() => useWorkspace.getState().clearSelection()}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {isEmpty && (
        <div className="empty-hint" aria-hidden="true">
          {tr("Double-click to add a note or drag a tool onto the canvas.", "双击空白处新建便签，或从左侧把工具拖到画布上")}
        </div>
      )}

      {fileDragging && (
        <div className="file-drop-hint" role="status">
          <ImagePlus size={16} />
          <span>{tr("Drop to add PDF / EPUB files or images", "松开鼠标，把 PDF / EPUB 文件或图片放到画布上")}</span>
        </div>
      )}

      <div className="zoom-bar" role="group" aria-label={tr("Zoom and view", "缩放与视图")}>
        <button type="button" className="zoom-btn" title={tr("Zoom out (Ctrl + scroll)", "缩小（Ctrl+滚轮）")} aria-label={tr("Zoom out", "缩小")} onClick={() => zoomAtCenter(cam.zoom / 1.15)}>
          <Minus size={15} />
        </button>
        <button type="button" className="zoom-label" title={tr("Reset to 100%", "恢复到 100%")} onClick={() => zoomAtCenter(1)}>
          {Math.round(cam.zoom * 100)}%
        </button>
        <button type="button" className="zoom-btn" title={tr("Zoom in (Ctrl + scroll)", "放大（Ctrl+滚轮）")} aria-label={tr("Zoom in", "放大")} onClick={() => zoomAtCenter(cam.zoom * 1.15)}>
          <Plus size={15} />
        </button>
        <span className="zoom-sep" />
        <button type="button" className="zoom-btn" title={tr("Fit all objects on screen", "适应画布：显示全部内容")} aria-label={tr("Fit to screen", "适应画布")} onClick={fitToContent}>
          <Maximize2 size={15} />
        </button>
      </div>
    </div>
  );
}

interface FreeCardItemProps {
  free: FreeCard;
  selected: boolean;
  onStartDrag: (event: ReactPointerEvent, cardId: string) => void;
}

export function FreeCardItem({ free, selected, onStartDrag }: FreeCardItemProps) {
  const resize = useItemResize({ free });
  return (
    <div
      className={`free-card free-${free.card.type}${selected ? " selected" : ""}`}
      data-free-id={free.card.id}
      data-card-id={free.card.id}
      {...resize.attributes}
      onPointerDown={(event) => onStartDrag(event, free.card.id)}
    >
      <CardView card={free.card} free />
      {resize.handles}
    </div>
  );
}

export type { BoardNode };
