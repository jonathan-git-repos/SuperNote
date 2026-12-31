import { tr, isChinese } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeft,
  BookMarked,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Highlighter,
  Link2,
  ListTree,
  MessageSquarePlus,
  MessageSquareText,
  Minus,
  PanelLeft,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PdfAnnotation, PdfCard, PdfHighlightColor, PdfRect } from "../types";
import { clamp } from "../lib/model";
import {
  formatAllPdfAnnotationsMarkdown,
  formatPdfCitationMarkdown,
  listSiblingDocs,
  PDF_HIGHLIGHT_COLORS,
  pdfColorOption,
  sortPdfAnnotations,
} from "../lib/pdf";
import { selectCurrentBoard, useWorkspace } from "../store/useWorkspace";

// Configure PDF.js worker once using Vite's asset URL so both dev and production Electron work offline.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDF_PREFS_KEY = "supernote:pdfPrefs:v1";

interface PdfPrefs {
  scale: number;
  sidebarOpen: boolean;
  defaultColor: PdfHighlightColor;
}

function loadPdfPrefs(): PdfPrefs {
  const defaultSidebar = typeof window !== "undefined" ? window.innerWidth > 768 : true;
  try {
    const raw = window.localStorage.getItem(PDF_PREFS_KEY);
    if (!raw) return { scale: 1.15, sidebarOpen: defaultSidebar, defaultColor: "yellow" };
    const parsed = JSON.parse(raw) as Partial<PdfPrefs>;
    return {
      scale: clamp(Number(parsed.scale) || 1.15, 0.5, 2.5),
      sidebarOpen: typeof window !== "undefined" && window.innerWidth <= 768 ? false : parsed.sidebarOpen !== false,
      defaultColor: parsed.defaultColor ?? "yellow",
    };
  } catch {
    return { scale: 1.15, sidebarOpen: defaultSidebar, defaultColor: "yellow" };
  }
}

function savePdfPrefs(prefs: PdfPrefs): void {
  try {
    window.localStorage.setItem(PDF_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota errors */
  }
}

interface OutlineEntry {
  title: string;
  page: number | null;
  level: number;
}

interface SelectionDraft {
  page: number;
  rects: PdfRect[];
  quote: string;
  /** Viewport client coordinates for placing the floating toolbar. */
  clientX: number;
  clientY: number;
}

interface ActiveAnnotationPopover {
  annotationId: string;
  clientX: number;
  clientY: number;
}

/** Merge tiny/adjacent client rects on the same line into clean highlight boxes. */
function mergeNormalizedRects(rects: PdfRect[]): PdfRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => (Math.abs(a.y - b.y) > 0.008 ? a.y - b.y : a.x - b.x));
  const merged: PdfRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.h, r.h) * 0.45 &&
      Math.abs(prev.h - r.h) < Math.max(prev.h, r.h) * 0.65 &&
      r.x <= prev.x + prev.w + 0.015
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      const bottom = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = Math.min(prev.x, r.x);
      prev.y = Math.min(prev.y, r.y);
      prev.w = right - prev.x;
      prev.h = bottom - prev.y;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/** Resolve pdfjs outline tree into flat navigable entries. */
async function resolveOutlineEntries(
  pdfDoc: PDFDocumentProxy,
  items: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>,
  level = 0,
  out: OutlineEntry[] = [],
): Promise<OutlineEntry[]> {
  if (!items || level > 3) return out;
  for (const item of items) {
    let page: number | null = null;
    try {
      let dest = item.dest;
      if (typeof dest === "string") dest = await pdfDoc.getDestination(dest);
      if (Array.isArray(dest) && dest[0]) {
        const ref = dest[0];
        if (typeof ref === "object" && ref !== null) {
          const idx = await pdfDoc.getPageIndex(ref);
          page = idx + 1;
        } else if (typeof ref === "number") {
          page = ref + 1;
        }
      }
    } catch {
      page = null;
    }
    if (item.title?.trim()) {
      out.push({ title: item.title.trim(), page, level });
    }
    if (item.items && item.items.length > 0 && out.length < 300) {
      await resolveOutlineEntries(pdfDoc, item.items, level + 1, out);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Single virtualized PDF page: Canvas + TextLayer + Highlights        */
/* ------------------------------------------------------------------ */

interface PdfPageFrameProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
  scale: number;
  visible: boolean;
  annotations: PdfAnnotation[];
  activeAnnId: string | null;
  flashedAnnId: string | null;
  areaMode: boolean;
  onSelectAnnotation: (ann: PdfAnnotation, event: ReactMouseEvent) => void;
  onCreateAreaAnnotation: (page: number, rect: PdfRect, clientX: number, clientY: number) => void;
  registerFrame: (page: number, el: HTMLDivElement | null) => void;
}

function PdfPageFrame({
  pdfDoc,
  pageNumber,
  baseWidth,
  baseHeight,
  scale,
  visible,
  annotations,
  activeAnnId,
  flashedAnnId,
  areaMode,
  onSelectAnnotation,
  onCreateAreaAnnotation,
  registerFrame,
}: PdfPageFrameProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendered, setRendered] = useState(false);
  const [areaDraft, setAreaDraft] = useState<PdfRect | null>(null);

  const width = Math.round(baseWidth * scale);
  const height = Math.round(baseHeight * scale);

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      frameRef.current = el;
      registerFrame(pageNumber, el);
    },
    [pageNumber, registerFrame],
  );

  useEffect(() => {
    if (!visible) {
      setRendered(false);
      if (textLayerRef.current) textLayerRef.current.replaceChildren();
      return;
    }

    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        const task = page.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTask = task;
        await task.promise;
        if (cancelled) return;
        setRendered(true);

        const textContainer = textLayerRef.current;
        if (textContainer) {
          textContainer.replaceChildren();
          const textContent = await page.getTextContent();
          if (cancelled) return;
          const layer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          textLayerInstance = layer;
          await layer.render();
        }
      } catch (error) {
        if (!cancelled && (error as { name?: string })?.name !== "RenderingCancelledException") {
          console.error("[SuperNote] PDF page render error:", pageNumber, error);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        /* ignore */
      }
      try {
        textLayerInstance?.cancel();
      } catch {
        /* ignore */
      }
    };
  }, [pdfDoc, pageNumber, scale, visible]);

  const startAreaDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!areaMode || event.button !== 0) return;
    const frame = frameRef.current;
    if (!frame) return;
    event.preventDefault();
    event.stopPropagation();
    const box = frame.getBoundingClientRect();
    const startX = clamp((event.clientX - box.left) / box.width, 0, 1);
    const startY = clamp((event.clientY - box.top) / box.height, 0, 1);
    let current: PdfRect = { x: startX, y: startY, w: 0, h: 0 };
    setAreaDraft(current);

    const onMove = (ev: PointerEvent): void => {
      const cx = clamp((ev.clientX - box.left) / box.width, 0, 1);
      const cy = clamp((ev.clientY - box.top) / box.height, 0, 1);
      current = {
        x: Math.min(startX, cx),
        y: Math.min(startY, cy),
        w: Math.abs(cx - startX),
        h: Math.abs(cy - startY),
      };
      setAreaDraft({ ...current });
    };

    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setAreaDraft(null);
      if (current.w >= 0.012 && current.h >= 0.012) {
        onCreateAreaAnnotation(pageNumber, current, ev.clientX, ev.clientY);
      }
    };

    const onCancel = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setAreaDraft(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  return (
    <div className="pdf-page-shell" data-page={pageNumber}>
      <div
        ref={setRef}
        className={`pdf-page-frame${areaMode ? " is-area-mode" : ""}${rendered ? " is-rendered" : ""}`}
        data-page={pageNumber}
        style={{ width, height, ["--scale-factor" as string]: scale } as CSSProperties}
      >
        <canvas ref={canvasRef} className="pdf-page-canvas" />
        <div
          ref={textLayerRef}
          className="textLayer pdf-text-layer"
          style={{ ["--scale-factor" as string]: scale } as CSSProperties}
        />

        {/* Highlight & area annotation overlay */}
        <div className="pdf-ann-layer">
          {annotations.map((ann) => {
            const colorOpt = pdfColorOption(ann.color);
            const isActive = activeAnnId === ann.id;
            const isFlashed = flashedAnnId === ann.id;
            return ann.rects.map((rect, idx) => (
              <button
                key={`${ann.id}-${idx}`}
                type="button"
                data-ann-id={ann.id}
                className={`pdf-hl-rect is-${ann.color}${ann.kind === "area" ? " is-area" : ""}${isActive ? " is-active" : ""}${isFlashed ? " is-flash" : ""}`}
                style={
                  {
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.w * 100}%`,
                    height: `${rect.h * 100}%`,
                    ["--hl-fill" as string]: colorOpt.fill,
                    ["--hl-border" as string]: colorOpt.border,
                  } as CSSProperties
                }
                title={ann.note ? `${ann.note}\n${ann.quote}` : ann.quote || tr("Click to inspect annotation", "点击查看或引用批注")}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectAnnotation(ann, event);
                }}
              >
                {idx === 0 && ann.note.trim() && (
                  <span className="pdf-hl-note-dot" aria-hidden="true" />
                )}
              </button>
            ));
          })}
        </div>

        {/* Area drag overlay when area annotation tool is active */}
        {areaMode && (
          <div className="pdf-area-capture" onPointerDown={startAreaDrag}>
            {areaDraft && (
              <div
                className="pdf-area-marquee"
                style={{
                  left: `${areaDraft.x * 100}%`,
                  top: `${areaDraft.y * 100}%`,
                  width: `${areaDraft.w * 100}%`,
                  height: `${areaDraft.h * 100}%`,
                }}
              />
            )}
          </div>
        )}

        {!rendered && (
          <div className="pdf-page-skeleton" aria-hidden="true">
            <span>{pageNumber}</span>
          </div>
        )}
      </div>
      <div className="pdf-page-number">{pageNumber}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main PDF Reader & Annotator View                                    */
/* ------------------------------------------------------------------ */

export interface PdfPageProps {
  card: PdfCard;
  columnId?: string;
  splitMode?: boolean;
  onClosePane?: () => void;
}

export function PdfPage({ card, columnId, splitMode = false, onClosePane }: PdfPageProps) {
  const st = useWorkspace.getState;
  const board = useWorkspace(selectCurrentBoard);
  const openDocId = useWorkspace((s) => s.openDocId);
  const pdfJumpTarget = useWorkspace((s) => s.pdfJumpTarget);

  const [prefs, setPrefs] = useState<PdfPrefs>(() => loadPdfPrefs());
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageSizes, setPageSizes] = useState<Array<{ width: number; height: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, card.lastPage ?? 1));
  const [pageInput, setPageInput] = useState<string>(String(Math.max(1, card.lastPage ?? 1)));
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3]));
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [sidebarTab, setSidebarTab] = useState<"annotations" | "outline">("annotations");
  const [annSearch, setAnnSearch] = useState("");
  const [annColorFilter, setAnnColorFilter] = useState<PdfHighlightColor | "all">("all");
  const [areaMode, setAreaMode] = useState(false);

  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(null);
  const [activePopover, setActivePopover] = useState<ActiveAnnotationPopover | null>(null);
  const [flashedAnnId, setFlashedAnnId] = useState<string | null>(null);
  const [docPickerOpen, setDocPickerOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const pageFramesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const docPickerRef = useRef<HTMLDivElement>(null);
  const flashTimerRef = useRef<number | null>(null);
  const restoredPageRef = useRef<string | null>(null);
  const scaleRef = useRef<number>(prefs.scale);
  scaleRef.current = prefs.scale;
  const pendingScrollAnchorRef = useRef<{ rx: number; ry: number; px: number; py: number } | null>(null);

  const updatePrefs = useCallback((patch: Partial<PdfPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePdfPrefs(next);
      return next;
    });
  }, []);

  const siblingDocs = useMemo(() => (board ? listSiblingDocs(board) : []), [board]);
  const activeSplitDoc = useMemo(
    () => siblingDocs.find((item) => item.card.id === openDocId)?.card ?? null,
    [siblingDocs, openDocId],
  );

  // Close doc picker dropdown on outside pointer down or Escape.
  useEffect(() => {
    if (!docPickerOpen) return;
    const onDown = (event: PointerEvent): void => {
      if (docPickerRef.current && !docPickerRef.current.contains(event.target as Node)) {
        setDocPickerOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setDocPickerOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [docPickerOpen]);

  // Load PDF binary from workspace assets via Electron bridge.
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoading(true);
    setLoadError(null);
    setPdfDoc(null);
    setPageSizes([]);
    setOutline([]);
    setSelectionDraft(null);
    setActivePopover(null);
    restoredPageRef.current = null;

    if (!card.asset) {
      setLoading(false);
      setLoadError(tr("No PDF file attached to this card yet.", "此 PDF 对象尚未关联文件。"));
      return;
    }

    void (async () => {
      try {
        const raw = await window.mila?.assets.readBinary(card.asset);
        if (cancelled) return;
        if (!raw || raw.byteLength === 0) {
          setLoadError(tr("PDF file not found in workspace assets.", "在工作区 assets 目录中找不到该 PDF 文件。"));
          setLoading(false);
          return;
        }
        // Make an independent Uint8Array copy because PDF.js transfers the buffer to its worker.
        const data = new Uint8Array(raw.byteLength);
        data.set(raw);

        const baseUrl = new URL("./pdfjs/", window.location.href).href;
        const loadingTask = pdfjsLib.getDocument({
          data,
          cMapUrl: `${baseUrl}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${baseUrl}standard_fonts/`,
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        loadedDoc = doc;

        // Probe page 1 first for instant dimensions, then probe remaining pages (usually identical).
        const firstPage = await doc.getPage(1);
        const firstVp = firstPage.getViewport({ scale: 1 });
        const sizes: Array<{ width: number; height: number }> = Array.from({ length: doc.numPages }, () => ({
          width: firstVp.width,
          height: firstVp.height,
        }));
        setPageSizes(sizes);
        setPdfDoc(doc);
        setLoading(false);

        if (card.pageCount !== doc.numPages) {
          st().updatePdfMeta(card.id, { pageCount: doc.numPages }, true);
        }

        // Load exact dimensions for pages with different orientations/sizes in the background.
        if (doc.numPages > 1) {
          void (async () => {
            const nextSizes = [...sizes];
            let changed = false;
            for (let p = 2; p <= doc.numPages; p += 1) {
              if (cancelled) return;
              try {
                const pg = await doc.getPage(p);
                const vp = pg.getViewport({ scale: 1 });
                if (Math.abs(vp.width - nextSizes[p - 1].width) > 1 || Math.abs(vp.height - nextSizes[p - 1].height) > 1) {
                  nextSizes[p - 1] = { width: vp.width, height: vp.height };
                  changed = true;
                }
              } catch {
                /* keep default size */
              }
            }
            if (!cancelled && changed) setPageSizes(nextSizes);
          })();
        }

        // Load PDF built-in outline/TOC if available.
        void doc
          .getOutline()
          .then((rawOutline) => (rawOutline ? resolveOutlineEntries(doc, rawOutline) : []))
          .then((entries) => {
            if (!cancelled) setOutline(entries);
          })
          .catch(() => undefined);
      } catch (error) {
        if (!cancelled) {
          console.error("[SuperNote] Failed to open PDF:", error);
          setLoadError(
            error instanceof Error
              ? error.message
              : tr("Could not read this PDF file.", "无法解析此 PDF 文件。"),
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void loadedDoc.destroy().catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, card.asset]);

  const registerFrame = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageFramesRef.current.set(page, el);
    else pageFramesRef.current.delete(page);
  }, []);

  // Track which pages are near the viewport for lazy rendering & active page indicator.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !pdfDoc || pageSizes.length === 0) return;

    const inView = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = Number((entry.target as HTMLElement).dataset.page || "0");
          if (!p) continue;
          if (entry.isIntersecting) inView.add(p);
          else inView.delete(p);
        }
        // Always include a ±1 page buffer around intersecting pages for smooth scrolling.
        const expanded = new Set<number>();
        for (const p of inView) {
          if (p > 1) expanded.add(p - 1);
          expanded.add(p);
          if (p < pdfDoc.numPages) expanded.add(p + 1);
        }
        if (expanded.size === 0) expanded.add(currentPage);
        setVisiblePages((prev) => {
          if (prev.size === expanded.size && Array.from(expanded).every((n) => prev.has(n))) return prev;
          return expanded;
        });
      },
      { root: scroller, rootMargin: "900px 0px", threshold: 0.01 },
    );

    for (const el of pageFramesRef.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [pdfDoc, pageSizes.length, currentPage]);

  // Update active page number on scroll.
  const handleScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || pageSizes.length === 0) return;
    const midY = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.35;
    let bestPage = 1;
    let bestDist = Infinity;
    for (const [page, el] of pageFramesRef.current.entries()) {
      const r = el.getBoundingClientRect();
      const center = r.top + r.height / 2;
      const dist = Math.abs(center - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = page;
      }
    }
    setCurrentPage((prev) => {
      if (prev !== bestPage) {
        setPageInput(String(bestPage));
        st().updatePdfMeta(card.id, { lastPage: bestPage }, true);
      }
      return bestPage;
    });
  }, [card.id, pageSizes.length]);

  const scrollToPage = useCallback(
    (pageNum: number, annotationId?: string) => {
      const total = pdfDoc?.numPages || pageSizes.length || 1;
      const clamped = clamp(Math.floor(pageNum), 1, total);
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      setVisiblePages((prev) => {
        const next = new Set(prev);
        if (clamped > 1) next.add(clamped - 1);
        next.add(clamped);
        if (clamped < total) next.add(clamped + 1);
        return next;
      });
      st().updatePdfMeta(card.id, { lastPage: clamped }, true);

      const frame = pageFramesRef.current.get(clamped);
      const scroller = scrollRef.current;
      if (frame && scroller) {
        const ann = annotationId ? card.annotations.find((a) => a.id === annotationId) : null;
        const scrollerRect = scroller.getBoundingClientRect();
        const frameRect = frame.getBoundingClientRect();
        const offsetInFrame = ann && ann.rects[0] ? Math.max(0, ann.rects[0].y * frameRect.height - 96) : 0;
        const targetTop = scroller.scrollTop + (frameRect.top - scrollerRect.top) + offsetInFrame - 18;
        scroller.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      }

      if (annotationId) {
        if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
        setFlashedAnnId(null);
        window.requestAnimationFrame(() => {
          setFlashedAnnId(annotationId);
          flashTimerRef.current = window.setTimeout(() => {
            setFlashedAnnId(null);
            flashTimerRef.current = null;
          }, 2200);
        });
      }
    },
    [card.id, card.annotations, pdfDoc, pageSizes.length],
  );

  // Restore last read page on initial PDF load (unless a citation jump is pending).
  useEffect(() => {
    if (!pdfDoc || pageSizes.length === 0) return;
    if (restoredPageRef.current === `${card.id}:${card.asset}`) return;
    restoredPageRef.current = `${card.id}:${card.asset}`;
    if (pdfJumpTarget && pdfJumpTarget.pdfId === card.id) return;
    if (card.lastPage && card.lastPage > 1 && card.lastPage <= pdfDoc.numPages) {
      window.requestAnimationFrame(() => scrollToPage(card.lastPage!));
    }
  }, [pdfDoc, pageSizes.length, card.id, card.asset, card.lastPage, pdfJumpTarget, scrollToPage]);

  // Execute external citation jumps (from DocPage or context menu).
  useEffect(() => {
    if (!pdfJumpTarget || pdfJumpTarget.pdfId !== card.id || !pdfDoc || pageSizes.length === 0) return;
    const { page, annotationId } = pdfJumpTarget;
    st().clearPdfJumpTarget();
    window.requestAnimationFrame(() => {
      scrollToPage(page, annotationId);
    });
  }, [pdfJumpTarget, card.id, pdfDoc, pageSizes.length, scrollToPage]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Keyboard shortcuts inside PDF reader (Escape clears popovers/area mode).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".doc-page")) return;
      if (event.key === "Escape") {
        if (selectionDraft) {
          setSelectionDraft(null);
          window.getSelection()?.removeAllRanges();
          return;
        }
        if (activePopover) {
          setActivePopover(null);
          return;
        }
        if (areaMode) {
          setAreaMode(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionDraft, activePopover, areaMode]);

  const fitWidth = useCallback(() => {
    const scroller = scrollRef.current;
    const first = pageSizes[currentPage - 1] ?? pageSizes[0];
    if (!scroller || !first) return;
    const avail = Math.max(280, scroller.clientWidth - 52);
    const nextScale = clamp(Math.round((avail / first.width) * 20) / 20, 0.5, 2.5);
    updatePrefs({ scale: nextScale });
  }, [pageSizes, currentPage, updatePrefs]);

  // Ctrl/Cmd + mouse wheel zooms the PDF around the pointer position.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const prevScale = scaleRef.current;
      const factor = Math.exp(-event.deltaY * 0.0016);
      const nextScale = clamp(Math.round(prevScale * factor * 100) / 100, 0.5, 2.5);
      if (Math.abs(nextScale - prevScale) < 0.005) return;

      const rect = scroller.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const sw = Math.max(1, scroller.scrollWidth);
      const sh = Math.max(1, scroller.scrollHeight);
      pendingScrollAnchorRef.current = {
        rx: (scroller.scrollLeft + px) / sw,
        ry: (scroller.scrollTop + py) / sh,
        px,
        py,
      };
      setSelectionDraft(null);
      setActivePopover(null);
      updatePrefs({ scale: nextScale });
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [updatePrefs]);

  // Keep the point under the cursor anchored after a Ctrl+Wheel zoom reflows page sizes.
  useEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    const scroller = scrollRef.current;
    if (!anchor || !scroller) return;
    pendingScrollAnchorRef.current = null;
    window.requestAnimationFrame(() => {
      scroller.scrollLeft = Math.max(0, anchor.rx * scroller.scrollWidth - anchor.px);
      scroller.scrollTop = Math.max(0, anchor.ry * scroller.scrollHeight - anchor.py);
    });
  }, [prefs.scale]);

  // Capture text selection inside any PDF page to show the floating PDF++ highlight bar.
  const handleViewportMouseUp = useCallback(() => {
    if (areaMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionDraft(null);
      return;
    }
    const text = sel.toString().replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
    if (!text) {
      setSelectionDraft(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const startEl =
      range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const frame = startEl?.closest<HTMLElement>(".pdf-page-frame");
    if (!frame || !scrollRef.current?.contains(frame)) {
      setSelectionDraft(null);
      return;
    }
    const pageNum = Number(frame.dataset.page || "0");
    if (!pageNum) return;
    const frameBox = frame.getBoundingClientRect();
    if (frameBox.width < 10 || frameBox.height < 10) return;

    const rawRects: PdfRect[] = [];
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 2 || r.height < 2) continue;
      // Ignore rects outside this page frame.
      if (r.right < frameBox.left || r.left > frameBox.right || r.bottom < frameBox.top || r.top > frameBox.bottom) {
        continue;
      }
      const x1 = clamp((r.left - frameBox.left) / frameBox.width, 0, 1);
      const y1 = clamp((r.top - frameBox.top) / frameBox.height, 0, 1);
      const x2 = clamp((r.right - frameBox.left) / frameBox.width, 0, 1);
      const y2 = clamp((r.bottom - frameBox.top) / frameBox.height, 0, 1);
      if (x2 - x1 > 0.002 && y2 - y1 > 0.002) {
        rawRects.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      }
    }
    if (rawRects.length === 0) {
      setSelectionDraft(null);
      return;
    }
    const rects = mergeNormalizedRects(rawRects);
    const bounding = range.getBoundingClientRect();
    setActivePopover(null);
    setSelectionDraft({
      page: pageNum,
      rects,
      quote: text,
      clientX: clamp(bounding.left + bounding.width / 2, 160, window.innerWidth - 160),
      clientY: Math.max(88, bounding.top - 10),
    });
  }, [areaMode]);

  // Cite an annotation into the currently open split Document, or copy citation Markdown if standalone.
  const citeAnnotation = useCallback(
    (ann: PdfAnnotation, mode: "quote" | "link" = "quote") => {
      const markdown = formatPdfCitationMarkdown(card, ann, mode);
      if (activeSplitDoc) {
        st().citeToDoc(activeSplitDoc.id, markdown, mode === "link");
        st().showToast(
          isChinese()
            ? `已插入引用到「${activeSplitDoc.title || "未命名笔记"}」`
            : `Cited into “${activeSplitDoc.title || "Untitled document"}”`,
        );
        return;
      }
      void navigator.clipboard
        .writeText(markdown)
        .then(() => {
          st().showToast(
            tr(
              "Citation copied. Open a split document to insert directly, or paste into any document.",
              "已复制 PDF 引用 · 开启分栏笔记可直接一键插入，或粘贴到任意笔记中",
            ),
          );
        })
        .catch(() => {
          st().showToast(tr("Open a split document to insert citations directly.", "请先开启右侧分栏笔记以直接插入引用"));
        });
    },
    [card, activeSplitDoc],
  );

  const exportAllAnnotations = useCallback(() => {
    const markdown = formatAllPdfAnnotationsMarkdown(card);
    if (!markdown) return;
    if (activeSplitDoc) {
      st().citeToDoc(activeSplitDoc.id, markdown, false);
      st().showToast(
        isChinese()
          ? `已导出 ${card.annotations.length} 条批注到「${activeSplitDoc.title || "未命名笔记"}」`
          : `Exported ${card.annotations.length} annotations to “${activeSplitDoc.title || "Untitled document"}”`,
      );
      return;
    }
    void navigator.clipboard.writeText(markdown).then(() => {
      st().showToast(
        isChinese()
          ? `已复制全部 ${card.annotations.length} 条批注为 Markdown 引用`
          : `Copied all ${card.annotations.length} annotations as Markdown citations`,
      );
    });
  }, [card, activeSplitDoc]);

  const commitTextSelection = useCallback(
    (color: PdfHighlightColor, after: "none" | "note" | "cite-quote" | "cite-link" = "none") => {
      if (!selectionDraft) return;
      updatePrefs({ defaultColor: color });
      const created = st().addPdfAnnotation(card.id, {
        page: selectionDraft.page,
        kind: "text",
        color,
        rects: selectionDraft.rects,
        quote: selectionDraft.quote,
        note: "",
      });
      const { clientX, clientY } = selectionDraft;
      setSelectionDraft(null);
      window.getSelection()?.removeAllRanges();
      if (!created) return;

      if (after === "note") {
        setActivePopover({ annotationId: created.id, clientX, clientY: clientY + 34 });
      } else if (after === "cite-quote") {
        citeAnnotation(created, "quote");
      } else if (after === "cite-link") {
        citeAnnotation(created, "link");
      }
    },
    [selectionDraft, card.id, updatePrefs, citeAnnotation],
  );

  const handleCreateAreaAnnotation = useCallback(
    (page: number, rect: PdfRect, clientX: number, clientY: number) => {
      const created = st().addPdfAnnotation(card.id, {
        page,
        kind: "area",
        color: prefs.defaultColor,
        rects: [rect],
        quote: isChinese() ? `第 ${page} 页区域标注` : `Page ${page} area highlight`,
        note: "",
      });
      if (!created) return;
      setAreaMode(false);
      setActivePopover({
        annotationId: created.id,
        clientX: clamp(clientX, 180, window.innerWidth - 180),
        clientY: clamp(clientY, 100, window.innerHeight - 240),
      });
    },
    [card.id, prefs.defaultColor],
  );

  const handleSelectAnnotation = useCallback((ann: PdfAnnotation, event: ReactMouseEvent) => {
    setSelectionDraft(null);
    setActivePopover({
      annotationId: ann.id,
      clientX: clamp(event.clientX, 180, window.innerWidth - 180),
      clientY: clamp(event.clientY + 12, 96, window.innerHeight - 240),
    });
  }, []);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfAnnotation[]>();
    for (const ann of card.annotations ?? []) {
      const list = map.get(ann.page) ?? [];
      list.push(ann);
      map.set(ann.page, list);
    }
    return map;
  }, [card.annotations]);

  const filteredAnnotations = useMemo(() => {
    const sorted = sortPdfAnnotations(card.annotations ?? []);
    const q = annSearch.trim().toLowerCase();
    return sorted.filter((ann) => {
      if (annColorFilter !== "all" && ann.color !== annColorFilter) return false;
      if (!q) return true;
      return ann.quote.toLowerCase().includes(q) || ann.note.toLowerCase().includes(q) || `p.${ann.page}`.includes(q);
    });
  }, [card.annotations, annSearch, annColorFilter]);

  const activeAnn = useMemo(
    () => (activePopover ? card.annotations.find((a) => a.id === activePopover.annotationId) ?? null : null),
    [activePopover, card.annotations],
  );

  const totalPages = pdfDoc?.numPages || card.pageCount || 0;

  return (
    <div
      className={`pdf-page${splitMode ? " is-split" : ""}${prefs.sidebarOpen ? " has-sidebar" : ""}`}
      role="region"
      aria-label={tr("PDF: ", "PDF：") + (card.title || tr("Untitled PDF", "未命名 PDF"))}
    >
      {/* Top reader toolbar */}
      <header className="pdf-header">
        <div className="pdf-header-left">
          <button
            type="button"
            className="doc-back-btn pdf-back-btn"
            title={tr("Return to board", "返回画板")}
            onClick={() => st().closeAllReaders()}
          >
            <ArrowLeft size={15} />
            <span className="pdf-back-label">{tr("Back to board", "返回画板")}</span>
          </button>

          <button
            type="button"
            className={`doc-ctrl-btn icon-only${prefs.sidebarOpen ? " is-active" : ""}`}
            title={tr("Toggle annotations & outline sidebar", "展开/收起批注与目录栏")}
            aria-pressed={prefs.sidebarOpen}
            onClick={() => updatePrefs({ sidebarOpen: !prefs.sidebarOpen })}
          >
            <PanelLeft size={15} />
          </button>

          <span className="pdf-header-title" title={card.title}>
            {card.title || tr("Untitled PDF", "未命名 PDF")}
          </span>
        </div>

        <div className="pdf-header-center">
          {totalPages > 0 && (
            <div className="pdf-pager" role="group" aria-label={tr("Page navigation", "页码导航")}>
              <button
                type="button"
                className="pdf-tool-btn"
                disabled={currentPage <= 1}
                title={tr("Previous page", "上一页")}
                onClick={() => scrollToPage(currentPage - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <input
                type="text"
                inputMode="numeric"
                className="pdf-page-input"
                aria-label={tr("Current page", "当前页码")}
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ""))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    const n = Number(pageInput);
                    if (Number.isFinite(n) && n >= 1) scrollToPage(n);
                    else setPageInput(String(currentPage));
                    event.currentTarget.blur();
                  }
                }}
                onBlur={() => {
                  const n = Number(pageInput);
                  if (Number.isFinite(n) && n >= 1 && n !== currentPage) scrollToPage(n);
                  else setPageInput(String(currentPage));
                }}
              />
              <span className="pdf-page-total">/ {totalPages}</span>
              <button
                type="button"
                className="pdf-tool-btn"
                disabled={currentPage >= totalPages}
                title={tr("Next page", "下一页")}
                onClick={() => scrollToPage(currentPage + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <span className="doc-header-sep pdf-header-sep" />

          <div className="pdf-zoom-group" role="group" aria-label={tr("PDF zoom (Ctrl + scroll)", "PDF 缩放（Ctrl + 滚轮）")}>
            <button
              type="button"
              className="pdf-tool-btn"
              disabled={prefs.scale <= 0.55}
              title={tr("Zoom out (Ctrl + scroll)", "缩小（Ctrl + 滚轮）")}
              onClick={() => updatePrefs({ scale: clamp(Math.round((prefs.scale - 0.15) * 20) / 20, 0.5, 2.5) })}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              className="pdf-zoom-val"
              title={tr("Fit page width (Ctrl + scroll to zoom)", "适应页面宽度（Ctrl + 滚轮自由缩放）")}
              onClick={fitWidth}
            >
              {Math.round(prefs.scale * 100)}%
            </button>
            <button
              type="button"
              className="pdf-tool-btn"
              disabled={prefs.scale >= 2.45}
              title={tr("Zoom in (Ctrl + scroll)", "放大（Ctrl + 滚轮）")}
              onClick={() => updatePrefs({ scale: clamp(Math.round((prefs.scale + 0.15) * 20) / 20, 0.5, 2.5) })}
            >
              <Plus size={13} />
            </button>
          </div>
        </div>

        <div className="pdf-header-right">
          <button
            type="button"
            className={`doc-ctrl-btn pdf-area-btn${areaMode ? " is-active" : ""}`}
            title={
              areaMode
                ? tr("Exit area highlight mode (Esc)", "退出框选标注模式（Esc）")
                : tr("Drag a box on any page to create an area annotation", "在页面上拖出矩形区域进行框选批注")
            }
            aria-pressed={areaMode}
            onClick={() => {
              setSelectionDraft(null);
              setActivePopover(null);
              setAreaMode((v) => !v);
            }}
          >
            <BoxSelect size={14} />
            <span className="pdf-area-label">{tr("Area", "框选")}</span>
          </button>

          {/* Split-pane sibling Document selector */}
          <div ref={docPickerRef} className="pdf-split-picker">
            <button
              type="button"
              className={`doc-ctrl-btn pdf-split-trigger${activeSplitDoc ? " is-active" : ""}`}
              aria-expanded={docPickerOpen}
              title={tr("Open a sibling document from this board side-by-side", "分栏开启同级画布中的笔记文档")}
              onClick={() => setDocPickerOpen((v) => !v)}
            >
              <Columns2 size={14} />
              <span className="pdf-split-trigger-label">
                {activeSplitDoc
                  ? activeSplitDoc.title || tr("Untitled document", "未命名笔记")
                  : tr("Split Document", "分栏笔记")}
              </span>
              <ChevronDown size={13} />
            </button>

            {docPickerOpen && (
              <div className="pdf-doc-dropdown" role="menu" aria-label={tr("Choose a sibling document", "选择同级画布的笔记")}>
                <div className="pdf-doc-dropdown-head">
                  <span>{tr("Documents on this board", "当前画布上的笔记")}</span>
                  <small>{siblingDocs.length}</small>
                </div>

                {siblingDocs.length === 0 ? (
                  <div className="pdf-doc-dropdown-empty">
                    {tr("No documents on this board level yet.", "当前画布还没有笔记卡片，可直接新建一篇。")}
                  </div>
                ) : (
                  <div className="pdf-doc-dropdown-list">
                    {siblingDocs.map((item) => {
                      const active = item.card.id === openDocId;
                      return (
                        <button
                          key={item.card.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          className={`pdf-doc-option${active ? " is-active" : ""}`}
                          onClick={() => {
                            st().setSplitDoc(item.card.id);
                            setDocPickerOpen(false);
                          }}
                        >
                          <FileText size={14} className="pdf-doc-option-icon" />
                          <span className="pdf-doc-option-info">
                            <span className="pdf-doc-option-title">
                              {item.card.title || tr("Untitled document", "未命名笔记")}
                            </span>
                            {item.columnTitle && (
                              <span className="pdf-doc-option-col">{item.columnTitle}</span>
                            )}
                          </span>
                          {active && <Check size={14} className="pdf-doc-option-check" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="pdf-doc-dropdown-foot">
                  <button
                    type="button"
                    className="pdf-doc-action primary"
                    onClick={() => {
                      st().createSplitDoc();
                      setDocPickerOpen(false);
                    }}
                  >
                    <FilePlus2 size={14} />
                    <span>{tr("New document on this board", "在当前画布新建笔记")}</span>
                  </button>
                  {activeSplitDoc && (
                    <button
                      type="button"
                      className="pdf-doc-action"
                      onClick={() => {
                        st().setSplitDoc(null);
                        setDocPickerOpen(false);
                      }}
                    >
                      <X size={14} />
                      <span>{tr("Close split document", "关闭右侧笔记分栏")}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {splitMode && onClosePane && (
            <button
              type="button"
              className="doc-ctrl-btn icon-only"
              title={tr("Close PDF pane", "关闭 PDF 面板")}
              aria-label={tr("Close PDF pane", "关闭 PDF 面板")}
              onClick={onClosePane}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Main body: optional left sidebar + scrollable PDF viewport */}
      <div className="pdf-workspace">
        {prefs.sidebarOpen && (
          <aside className="pdf-sidebar" aria-label={tr("PDF annotations and outline", "PDF 批注与目录")}>
            <div className="pdf-sidebar-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "annotations"}
                className={`pdf-sidebar-tab${sidebarTab === "annotations" ? " is-active" : ""}`}
                onClick={() => setSidebarTab("annotations")}
              >
                <MessageSquareText size={13} />
                <span>{tr("Annotations", "批注")}</span>
                <small>{card.annotations.length}</small>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "outline"}
                className={`pdf-sidebar-tab${sidebarTab === "outline" ? " is-active" : ""}`}
                onClick={() => setSidebarTab("outline")}
              >
                <ListTree size={13} />
                <span>{tr("Outline", "目录")}</span>
                {outline.length > 0 && <small>{outline.length}</small>}
              </button>
            </div>

            {sidebarTab === "annotations" ? (
              <div className="pdf-ann-panel">
                <div className="pdf-ann-filters">
                  <div className="pdf-ann-search-wrap">
                    <Search size={13} />
                    <input
                      type="text"
                      className="pdf-ann-search"
                      placeholder={tr("Search highlights & notes…", "搜索高亮与批注…")}
                      value={annSearch}
                      onChange={(event) => setAnnSearch(event.target.value)}
                    />
                    {annSearch && (
                      <button type="button" className="pdf-ann-search-clear" onClick={() => setAnnSearch("")}>
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <div className="pdf-color-filter-row" role="group" aria-label={tr("Filter by color", "按颜色筛选")}>
                    <button
                      type="button"
                      className={`pdf-color-filter-all${annColorFilter === "all" ? " is-active" : ""}`}
                      onClick={() => setAnnColorFilter("all")}
                    >
                      {tr("All", "全部")}
                    </button>
                    {PDF_HIGHLIGHT_COLORS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`pdf-color-dot${annColorFilter === opt.id ? " is-active" : ""}`}
                        style={{ ["--dot" as string]: opt.swatch } as CSSProperties}
                        title={opt.label}
                        aria-label={opt.label}
                        onClick={() => setAnnColorFilter((cur) => (cur === opt.id ? "all" : opt.id))}
                      />
                    ))}
                  </div>
                </div>

                <div className="pdf-ann-list">
                  {filteredAnnotations.length === 0 ? (
                    <div className="pdf-ann-empty">
                      <Highlighter size={20} strokeWidth={1.6} />
                      <p>
                        {card.annotations.length === 0
                          ? tr(
                              "Select text on any page to highlight, add notes, and cite into your document.",
                              "在 PDF 页面上选中文字即可高亮、记批注，并一键引用到笔记中。",
                            )
                          : tr("No annotations match the current filter.", "没有符合当前筛选条件的批注。")}
                      </p>
                    </div>
                  ) : (
                    filteredAnnotations.map((ann) => {
                      const opt = pdfColorOption(ann.color);
                      const isActive = activePopover?.annotationId === ann.id || flashedAnnId === ann.id;
                      return (
                        <div
                          key={ann.id}
                          className={`pdf-ann-item${isActive ? " is-active" : ""}`}
                          style={{ ["--ann-accent" as string]: opt.border, ["--ann-tint" as string]: opt.fill } as CSSProperties}
                          onClick={() => scrollToPage(ann.page, ann.id)}
                        >
                          <div className="pdf-ann-item-head">
                            <span className="pdf-ann-page-badge">p. {ann.page}</span>
                            {ann.kind === "area" && (
                              <span className="pdf-ann-kind-badge">{tr("Area", "框选")}</span>
                            )}
                            <div className="pdf-ann-item-actions" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className="pdf-ann-act-btn primary"
                                title={
                                  activeSplitDoc
                                    ? tr("Insert quote & link into split document", "插入摘录与定位引用到右侧笔记")
                                    : tr("Copy quote & link citation", "复制摘录与定位引用")
                                }
                                onClick={() => citeAnnotation(ann, "quote")}
                              >
                                <Send size={11} />
                                <span>{activeSplitDoc ? tr("Cite", "引用") : tr("Copy", "复制引用")}</span>
                              </button>
                              <button
                                type="button"
                                className="pdf-ann-act-btn"
                                title={
                                  activeSplitDoc
                                    ? tr("Insert link only", "仅插入定位链接")
                                    : tr("Copy link only", "仅复制定位链接")
                                }
                                onClick={() => citeAnnotation(ann, "link")}
                              >
                                <Link2 size={11} />
                              </button>
                              <button
                                type="button"
                                className="pdf-ann-act-btn danger"
                                title={tr("Delete annotation", "删除批注")}
                                onClick={() => {
                                  if (activePopover?.annotationId === ann.id) setActivePopover(null);
                                  st().deletePdfAnnotation(card.id, ann.id);
                                }}
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>

                          {ann.quote && <blockquote className="pdf-ann-quote">{ann.quote}</blockquote>}

                          <textarea
                            className="pdf-ann-note-input"
                            rows={ann.note ? Math.min(4, Math.max(1, ann.note.split("\n").length)) : 1}
                            placeholder={tr("Add a note…", "添加批注想法…")}
                            value={ann.note}
                            onClick={(e) => e.stopPropagation()}
                            onFocus={() => st().beginEdit()}
                            onBlur={() => st().endEdit()}
                            onChange={(event) =>
                              st().updatePdfAnnotation(card.id, ann.id, { note: event.target.value }, true)
                            }
                          />
                        </div>
                      );
                    })
                  )}
                </div>

                {card.annotations.length > 0 && (
                  <div className="pdf-ann-panel-foot">
                    <button
                      type="button"
                      className="pdf-export-all-btn"
                      onClick={exportAllAnnotations}
                    >
                      <BookMarked size={13} />
                      <span>
                        {activeSplitDoc
                          ? tr("Cite all annotations into document", "将全部批注引用到右侧笔记")
                          : tr("Copy all annotations as Markdown", "复制全部批注为 Markdown")}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="pdf-outline-panel">
                {outline.length === 0 ? (
                  <div className="pdf-ann-empty">
                    <ListTree size={20} strokeWidth={1.6} />
                    <p>{tr("This PDF has no embedded table of contents.", "此 PDF 没有内嵌目录结构。")}</p>
                  </div>
                ) : (
                  <nav className="pdf-outline-list">
                    {outline.map((entry, index) => (
                      <button
                        key={`${entry.title}-${index}`}
                        type="button"
                        className={`pdf-outline-item is-lv${entry.level}`}
                        disabled={entry.page === null}
                        title={entry.title}
                        onClick={() => {
                          if (entry.page) scrollToPage(entry.page);
                        }}
                      >
                        <span className="pdf-outline-title">{entry.title}</span>
                        {entry.page && <span className="pdf-outline-page">{entry.page}</span>}
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Scrollable PDF canvas viewport */}
        <div
          ref={scrollRef}
          className="pdf-viewport"
          onScroll={handleScroll}
          onMouseUp={handleViewportMouseUp}
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest(".pdf-hl-rect, .pdf-popover")) {
              setActivePopover(null);
            }
          }}
        >
          {loading && (
            <div className="pdf-state-box">
              <RefreshCw size={20} className="spin" />
              <span>{tr("Loading PDF…", "正在加载 PDF…")}</span>
            </div>
          )}

          {!loading && loadError && (
            <div className="pdf-state-box is-error">
              <strong>{tr("Unable to display PDF", "无法显示此 PDF")}</strong>
              <p>{loadError}</p>
              <div className="pdf-state-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void st().choosePdfForCard(card.id, columnId)}
                >
                  {tr("Choose PDF file…", "重新选择 PDF 文件…")}
                </button>
                {card.asset && window.mila?.assets.openExternal && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void window.mila?.assets.openExternal?.(card.asset)}
                  >
                    <ExternalLink size={14} />
                    <span>{tr("Open externally", "用系统程序打开")}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {!loading && !loadError && pdfDoc && (
            <div className="pdf-pages-stack">
              {pageSizes.map((size, idx) => {
                const pageNum = idx + 1;
                return (
                  <PdfPageFrame
                    key={pageNum}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    baseWidth={size.width}
                    baseHeight={size.height}
                    scale={prefs.scale}
                    visible={visiblePages.has(pageNum)}
                    annotations={annotationsByPage.get(pageNum) ?? []}
                    activeAnnId={activePopover?.annotationId ?? null}
                    flashedAnnId={flashedAnnId}
                    areaMode={areaMode}
                    onSelectAnnotation={handleSelectAnnotation}
                    onCreateAreaAnnotation={handleCreateAreaAnnotation}
                    registerFrame={registerFrame}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating text-selection annotation & PDF++ citation toolbar */}
      {selectionDraft && (
        <div
          className="pdf-selection-bar"
          style={{ left: selectionDraft.clientX, top: selectionDraft.clientY }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="pdf-sel-colors" role="group" aria-label={tr("Highlight color", "高亮颜色")}>
            {PDF_HIGHLIGHT_COLORS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`pdf-color-dot${prefs.defaultColor === opt.id ? " is-active" : ""}`}
                style={{ ["--dot" as string]: opt.swatch } as CSSProperties}
                title={isChinese() ? `高亮（${opt.label}）` : `Highlight (${opt.label})`}
                onClick={() => commitTextSelection(opt.id, "none")}
              />
            ))}
          </div>
          <span className="pdf-sel-sep" />
          <button
            type="button"
            className="pdf-sel-btn"
            title={tr("Highlight and add a note", "高亮并添加批注")}
            onClick={() => commitTextSelection(prefs.defaultColor, "note")}
          >
            <MessageSquarePlus size={13} />
            <span>{tr("Note", "批注")}</span>
          </button>
          <button
            type="button"
            className="pdf-sel-btn primary"
            title={
              activeSplitDoc
                ? tr("Highlight and insert PDF++ citation into split document", "高亮并直接引用到右侧笔记")
                : tr("Highlight and copy PDF++ citation", "高亮并复制 PDF 引用")
            }
            onClick={() => commitTextSelection(prefs.defaultColor, "cite-quote")}
          >
            <Quote size={13} />
            <span>{activeSplitDoc ? tr("Cite to Doc", "引用到笔记") : tr("Cite", "复制引用")}</span>
          </button>
          <button
            type="button"
            className="pdf-sel-btn icon-only"
            title={tr("Highlight and insert link only", "高亮并仅插入定位链接")}
            onClick={() => commitTextSelection(prefs.defaultColor, "cite-link")}
          >
            <Link2 size={13} />
          </button>
          <button
            type="button"
            className="pdf-sel-btn icon-only"
            title={tr("Copy selected text", "复制选中文本")}
            onClick={() => {
              void navigator.clipboard.writeText(selectionDraft.quote);
              st().showToast(tr("Text copied", "已复制文本"));
              setSelectionDraft(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <Copy size={13} />
          </button>
        </div>
      )}

      {/* Existing annotation inspector popover */}
      {activePopover && activeAnn && (
        <div
          className="pdf-popover"
          style={{ left: activePopover.clientX, top: activePopover.clientY }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="pdf-popover-head">
            <div className="pdf-sel-colors">
              {PDF_HIGHLIGHT_COLORS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`pdf-color-dot${activeAnn.color === opt.id ? " is-active" : ""}`}
                  style={{ ["--dot" as string]: opt.swatch } as CSSProperties}
                  title={opt.label}
                  onClick={() => st().updatePdfAnnotation(card.id, activeAnn.id, { color: opt.id })}
                />
              ))}
            </div>
            <span className="pdf-ann-page-badge">p. {activeAnn.page}</span>
            <button
              type="button"
              className="pdf-popover-close"
              aria-label={tr("Close", "关闭")}
              onClick={() => setActivePopover(null)}
            >
              <X size={13} />
            </button>
          </div>

          {activeAnn.quote && <div className="pdf-popover-quote">{activeAnn.quote}</div>}

          <textarea
            className="pdf-popover-note"
            rows={2}
            placeholder={tr("Write a note about this highlight…", "写下关于这处批注的想法…")}
            value={activeAnn.note}
            onFocus={() => st().beginEdit()}
            onBlur={() => st().endEdit()}
            onChange={(event) =>
              st().updatePdfAnnotation(card.id, activeAnn.id, { note: event.target.value }, true)
            }
          />

          <div className="pdf-popover-actions">
            <button
              type="button"
              className="pdf-pop-btn primary"
              onClick={() => citeAnnotation(activeAnn, "quote")}
            >
              <Quote size={13} />
              <span>{activeSplitDoc ? tr("Cite to Doc", "引用到笔记") : tr("Copy Citation", "复制引用")}</span>
            </button>
            <button
              type="button"
              className="pdf-pop-btn"
              title={activeSplitDoc ? tr("Insert link only", "仅插入定位链接") : tr("Copy link only", "仅复制定位链接")}
              onClick={() => citeAnnotation(activeAnn, "link")}
            >
              <Link2 size={13} />
              <span>{tr("Link", "链接")}</span>
            </button>
            <button
              type="button"
              className="pdf-pop-btn danger icon-only"
              title={tr("Delete annotation", "删除批注")}
              onClick={() => {
                st().deletePdfAnnotation(card.id, activeAnn.id);
                setActivePopover(null);
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
