import { tr, isChinese } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowLeft,
  BookMarked,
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
import type { ParsedEpub, PdfAnnotation, PdfCard, PdfHighlightColor } from "../types";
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

const EPUB_PREFS_KEY = "supernote:epubPrefs:v1";

interface EpubPrefs {
  fontScale: number;
  sidebarOpen: boolean;
  defaultColor: PdfHighlightColor;
}

function loadEpubPrefs(): EpubPrefs {
  const defaultSidebar = typeof window !== "undefined" ? window.innerWidth > 768 : true;
  try {
    const raw = window.localStorage.getItem(EPUB_PREFS_KEY);
    if (!raw) return { fontScale: 1, sidebarOpen: defaultSidebar, defaultColor: "yellow" };
    const parsed = JSON.parse(raw) as Partial<EpubPrefs>;
    return {
      fontScale: clamp(Number(parsed.fontScale) || 1, 0.7, 1.8),
      sidebarOpen: typeof window !== "undefined" && window.innerWidth <= 768 ? false : parsed.sidebarOpen !== false,
      defaultColor: parsed.defaultColor ?? "yellow",
    };
  } catch {
    return { fontScale: 1, sidebarOpen: defaultSidebar, defaultColor: "yellow" };
  }
}

function saveEpubPrefs(prefs: EpubPrefs): void {
  try {
    window.localStorage.setItem(EPUB_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

interface SelectionDraft {
  chapterIndex: number;
  startOffset: number;
  endOffset: number;
  quote: string;
  clientX: number;
  clientY: number;
}

interface ActiveAnnotationPopover {
  annotationId: string;
  clientX: number;
  clientY: number;
}

/* ------------------------------------------------------------------ */
/* DOM Text-Offset Highlighting Engine for EPUB Chapters               */
/* ------------------------------------------------------------------ */

interface TextRun {
  node: Text;
  start: number;
  end: number;
}

function collectTextRuns(root: HTMLElement): { runs: TextRun[]; fullText: string } {
  const runs: TextRun[] = [];
  const parts: string[] = [];
  let offset = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    const len = text.data.length;
    if (len > 0) {
      runs.push({ node: text, start: offset, end: offset + len });
      parts.push(text.data);
      offset += len;
    }
    node = walker.nextNode();
  }
  return { runs, fullText: parts.join("") };
}

function getSelectionOffsets(root: HTMLElement, range: Range): { startOffset: number; endOffset: number } | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  try {
    const preStart = document.createRange();
    preStart.selectNodeContents(root);
    preStart.setEnd(range.startContainer, range.startOffset);
    const startOffset = preStart.toString().length;

    const preEnd = document.createRange();
    preEnd.selectNodeContents(root);
    preEnd.setEnd(range.endContainer, range.endOffset);
    const endOffset = preEnd.toString().length;

    if (endOffset <= startOffset) return null;
    return { startOffset, endOffset };
  } catch {
    return null;
  }
}

function applyEpubHighlights(
  container: HTMLElement,
  annotations: PdfAnnotation[],
  activeAnnId: string | null,
  flashedAnnId: string | null,
): void {
  if (annotations.length === 0) return;
  const { runs, fullText } = collectTextRuns(container);
  if (runs.length === 0) return;

  // Resolve [start, end] spans for each annotation on this chapter.
  const spans: Array<{ ann: PdfAnnotation; start: number; end: number }> = [];
  for (const ann of annotations) {
    let start = typeof ann.startOffset === "number" ? ann.startOffset : -1;
    let end = typeof ann.endOffset === "number" ? ann.endOffset : -1;
    if (start < 0 || end <= start || end > fullText.length) {
      const needle = ann.quote.trim();
      if (!needle) continue;
      const found = fullText.indexOf(needle);
      if (found < 0) continue;
      start = found;
      end = found + needle.length;
    }
    spans.push({ ann, start, end });
  }

  // Sort from end to start so wrapping text slices never invalidates earlier character offsets.
  spans.sort((a, b) => b.start - a.start);

  for (const { ann, start, end } of spans) {
    const colorOpt = pdfColorOption(ann.color);
    const isActive = activeAnnId === ann.id;
    const isFlashed = flashedAnnId === ann.id;
    const { runs: currentRuns } = collectTextRuns(container);
    // Process overlapping runs from last to first.
    const hitting = currentRuns.filter((r) => r.end > start && r.start < end).reverse();
    for (const run of hitting) {
      const sliceStart = Math.max(0, start - run.start);
      const sliceEnd = Math.min(run.node.data.length, end - run.start);
      if (sliceEnd <= sliceStart) continue;
      try {
        let targetNode = run.node;
        if (sliceEnd < targetNode.data.length) {
          targetNode.splitText(sliceEnd);
        }
        if (sliceStart > 0) {
          targetNode = targetNode.splitText(sliceStart);
        }
        const mark = document.createElement("mark");
        mark.className = `epub-hl is-${ann.color}${isActive ? " is-active" : ""}${isFlashed ? " is-flash" : ""}`;
        mark.dataset.annId = ann.id;
        mark.style.setProperty("--hl-fill", colorOpt.fill);
        mark.style.setProperty("--hl-border", colorOpt.border);
        if (ann.note.trim()) mark.title = ann.note;
        targetNode.parentNode?.insertBefore(mark, targetNode);
        mark.appendChild(targetNode);
      } catch {
        /* ignore if node was already modified by an overlapping highlight */
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Main EPUB Reader & Annotator View                                   */
/* ------------------------------------------------------------------ */

export interface EpubPageProps {
  card: PdfCard;
  columnId?: string;
  splitMode?: boolean;
  onClosePane?: () => void;
}

export function EpubPage({ card, columnId, splitMode = false, onClosePane }: EpubPageProps) {
  const st = useWorkspace.getState;
  const board = useWorkspace(selectCurrentBoard);
  const openDocId = useWorkspace((s) => s.openDocId);
  const pdfJumpTarget = useWorkspace((s) => s.pdfJumpTarget);

  const [prefs, setPrefs] = useState<EpubPrefs>(() => loadEpubPrefs());
  const [book, setBook] = useState<ParsedEpub | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState<number>(Math.max(0, card.lastChapter ?? 0));
  const [sidebarTab, setSidebarTab] = useState<"annotations" | "outline">("outline");
  const [annSearch, setAnnSearch] = useState("");
  const [annColorFilter, setAnnColorFilter] = useState<PdfHighlightColor | "all">("all");

  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(null);
  const [activePopover, setActivePopover] = useState<ActiveAnnotationPopover | null>(null);
  const [flashedAnnId, setFlashedAnnId] = useState<string | null>(null);
  const [docPickerOpen, setDocPickerOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const docPickerRef = useRef<HTMLDivElement>(null);
  const flashTimerRef = useRef<number | null>(null);
  const pendingFragmentRef = useRef<string | null>(null);
  const pendingAnnScrollRef = useRef<string | null>(null);
  const fontScaleRef = useRef<number>(prefs.fontScale);
  fontScaleRef.current = prefs.fontScale;

  const updatePrefs = useCallback((patch: Partial<EpubPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveEpubPrefs(next);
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

  // Parse EPUB via Electron main-process offline parser.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setBook(null);
    setSelectionDraft(null);
    setActivePopover(null);

    if (!card.asset) {
      setLoading(false);
      setLoadError(tr("No EPUB file attached to this card yet.", "此对象尚未关联 EPUB 文件。"));
      return;
    }

    void (async () => {
      try {
        const parsed = await window.mila?.assets.parseEpub?.(card.asset);
        if (cancelled) return;
        if (!parsed || !parsed.chapters || parsed.chapters.length === 0) {
          setLoadError(tr("Could not read chapters from this EPUB file.", "无法从此 EPUB 文件中读取章节内容。"));
          setLoading(false);
          return;
        }
        setBook(parsed);
        const initialCh = clamp(card.lastChapter ?? 0, 0, parsed.chapters.length - 1);
        setChapterIndex(initialCh);
        if (card.annotations.length > 0) setSidebarTab("annotations");
        if (card.pageCount !== parsed.chapters.length) {
          st().updatePdfMeta(card.id, { pageCount: parsed.chapters.length }, true);
        }
        setLoading(false);
      } catch (error) {
        if (!cancelled) {
          console.error("[SuperNote] Failed to parse EPUB:", error);
          setLoadError(
            error instanceof Error
              ? error.message
              : tr("Could not read this EPUB file.", "无法解析此 EPUB 文件。"),
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, card.asset]);

  const currentChapter = book?.chapters[chapterIndex] ?? null;

  const chapterAnnotations = useMemo(
    () =>
      (card.annotations ?? []).filter((ann) =>
        typeof ann.chapterIndex === "number" ? ann.chapterIndex === chapterIndex : ann.page === chapterIndex + 1,
      ),
    [card.annotations, chapterIndex],
  );

  // Render sanitized chapter HTML + deterministically re-apply all highlights for this chapter.
  useLayoutEffect(() => {
    const container = contentRef.current;
    if (!container || !currentChapter) return;
    container.innerHTML = currentChapter.html || `<p class="epub-empty-chapter">${tr("(Empty section)", "（空白章节）")}</p>`;
    applyEpubHighlights(container, chapterAnnotations, activePopover?.annotationId ?? null, flashedAnnId);

    const annToScroll = pendingAnnScrollRef.current;
    if (annToScroll) {
      pendingAnnScrollRef.current = null;
      const mark = container.querySelector<HTMLElement>(`mark[data-ann-id="${annToScroll}"]`);
      if (mark) {
        mark.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }

    const frag = pendingFragmentRef.current;
    if (frag) {
      pendingFragmentRef.current = null;
      const target =
        container.querySelector<HTMLElement>(`[id="${CSS.escape(frag)}"]`) ||
        container.querySelector<HTMLElement>(`[name="${CSS.escape(frag)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, [currentChapter, chapterAnnotations, activePopover?.annotationId, flashedAnnId]);

  const goToChapter = useCallback(
    (nextIndex: number, options?: { fragment?: string; annotationId?: string }) => {
      if (!book) return;
      const clamped = clamp(Math.floor(nextIndex), 0, book.chapters.length - 1);
      setSelectionDraft(null);
      setActivePopover(null);
      pendingFragmentRef.current = options?.fragment ?? null;
      pendingAnnScrollRef.current = options?.annotationId ?? null;

      if (clamped !== chapterIndex) {
        setChapterIndex(clamped);
        st().updatePdfMeta(card.id, { lastChapter: clamped }, true);
        if (!options?.fragment && !options?.annotationId) {
          scrollRef.current?.scrollTo({ top: 0 });
        }
      } else {
        // Already on this chapter: scroll immediately to highlight or fragment.
        const container = contentRef.current;
        if (options?.annotationId && container) {
          const mark = container.querySelector<HTMLElement>(`mark[data-ann-id="${options.annotationId}"]`);
          if (mark) mark.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (options?.fragment && container) {
          const el =
            container.querySelector<HTMLElement>(`[id="${CSS.escape(options.fragment)}"]`) ||
            container.querySelector<HTMLElement>(`[name="${CSS.escape(options.fragment)}"]`);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }

      if (options?.annotationId) {
        if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
        setFlashedAnnId(null);
        window.requestAnimationFrame(() => {
          setFlashedAnnId(options.annotationId!);
          flashTimerRef.current = window.setTimeout(() => {
            setFlashedAnnId(null);
            flashTimerRef.current = null;
          }, 2200);
        });
      }
    },
    [book, chapterIndex, card.id],
  );

  // Execute external citation jumps (from DocPage).
  useEffect(() => {
    if (!pdfJumpTarget || pdfJumpTarget.pdfId !== card.id || !book) return;
    const { page, annotationId } = pdfJumpTarget;
    st().clearPdfJumpTarget();
    const targetAnn = annotationId ? card.annotations.find((a) => a.id === annotationId) : null;
    const chIdx =
      targetAnn && typeof targetAnn.chapterIndex === "number"
        ? targetAnn.chapterIndex
        : Math.max(0, page - 1);
    window.requestAnimationFrame(() => {
      goToChapter(chIdx, { annotationId });
    });
  }, [pdfJumpTarget, card.id, card.annotations, book, goToChapter]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Ctrl/Cmd + mouse wheel smoothly adjusts EPUB reading font scale.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const prev = fontScaleRef.current;
      const factor = Math.exp(-event.deltaY * 0.0014);
      const next = clamp(Math.round(prev * factor * 100) / 100, 0.7, 1.8);
      if (Math.abs(next - prev) < 0.005) return;
      setSelectionDraft(null);
      setActivePopover(null);
      updatePrefs({ fontScale: next });
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [updatePrefs]);

  // Escape closes popovers.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.target as HTMLElement | null)?.closest(".doc-page")) return;
      if (event.key === "Escape") {
        if (selectionDraft) {
          setSelectionDraft(null);
          window.getSelection()?.removeAllRanges();
        } else if (activePopover) {
          setActivePopover(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionDraft, activePopover]);

  // Capture text selection inside the EPUB chapter.
  const handleContentMouseUp = useCallback(() => {
    const container = contentRef.current;
    if (!container) return;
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
    const offsets = getSelectionOffsets(container, range);
    if (!offsets) {
      setSelectionDraft(null);
      return;
    }
    const bounding = range.getBoundingClientRect();
    setActivePopover(null);
    setSelectionDraft({
      chapterIndex,
      startOffset: offsets.startOffset,
      endOffset: offsets.endOffset,
      quote: text,
      clientX: clamp(bounding.left + bounding.width / 2, 160, window.innerWidth - 160),
      clientY: Math.max(88, bounding.top - 10),
    });
  }, [chapterIndex]);

  // Cite an annotation into the open split Document (or copy citation Markdown if standalone).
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
              "已复制引用 · 开启分栏笔记可直接一键插入，或粘贴到任意笔记中",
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

  const commitSelection = useCallback(
    (color: PdfHighlightColor, after: "none" | "note" | "cite-quote" | "cite-link" = "none") => {
      if (!selectionDraft) return;
      updatePrefs({ defaultColor: color });
      const created = st().addPdfAnnotation(card.id, {
        page: selectionDraft.chapterIndex + 1,
        kind: "text",
        color,
        rects: [],
        chapterIndex: selectionDraft.chapterIndex,
        chapterTitle: currentChapter?.title,
        startOffset: selectionDraft.startOffset,
        endOffset: selectionDraft.endOffset,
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
    [selectionDraft, card.id, currentChapter?.title, updatePrefs, citeAnnotation],
  );

  const filteredAnnotations = useMemo(() => {
    const sorted = sortPdfAnnotations(card.annotations ?? []);
    const q = annSearch.trim().toLowerCase();
    return sorted.filter((ann) => {
      if (annColorFilter !== "all" && ann.color !== annColorFilter) return false;
      if (!q) return true;
      return (
        ann.quote.toLowerCase().includes(q) ||
        ann.note.toLowerCase().includes(q) ||
        (ann.chapterTitle || "").toLowerCase().includes(q)
      );
    });
  }, [card.annotations, annSearch, annColorFilter]);

  const activeAnn = useMemo(
    () => (activePopover ? card.annotations.find((a) => a.id === activePopover.annotationId) ?? null : null),
    [activePopover, card.annotations],
  );

  const totalChapters = book?.chapters.length ?? 0;

  return (
    <div
      className={`pdf-page epub-page${splitMode ? " is-split" : ""}${prefs.sidebarOpen ? " has-sidebar" : ""}`}
      role="region"
      aria-label={tr("EPUB: ", "电子书：") + (card.title || tr("Untitled EPUB", "未命名 EPUB"))}
    >
      {/* Top reader toolbar (shares responsive @container styles with PdfPage) */}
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
            title={tr("Toggle contents & annotations sidebar", "展开/收起目录与批注栏")}
            aria-pressed={prefs.sidebarOpen}
            onClick={() => updatePrefs({ sidebarOpen: !prefs.sidebarOpen })}
          >
            <PanelLeft size={15} />
          </button>

          <span className="pdf-header-title" title={card.title || book?.title}>
            {card.title || book?.title || tr("Untitled EPUB", "未命名 EPUB")}
          </span>
        </div>

        <div className="pdf-header-center">
          {totalChapters > 0 && (
            <div className="pdf-pager" role="group" aria-label={tr("Chapter navigation", "章节导航")}>
              <button
                type="button"
                className="pdf-tool-btn"
                disabled={chapterIndex <= 0}
                title={tr("Previous chapter", "上一章")}
                onClick={() => goToChapter(chapterIndex - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <span className="epub-ch-indicator">
                {chapterIndex + 1}
                <span className="pdf-page-total"> / {totalChapters}</span>
              </span>
              <button
                type="button"
                className="pdf-tool-btn"
                disabled={chapterIndex >= totalChapters - 1}
                title={tr("Next chapter", "下一章")}
                onClick={() => goToChapter(chapterIndex + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <span className="doc-header-sep pdf-header-sep" />

          <div className="pdf-zoom-group" role="group" aria-label={tr("Reading text size (Ctrl + scroll)", "阅读字号（Ctrl + 滚轮）")}>
            <button
              type="button"
              className="pdf-tool-btn"
              disabled={prefs.fontScale <= 0.72}
              title={tr("Decrease text size (Ctrl + scroll)", "缩小字号（Ctrl + 滚轮）")}
              onClick={() => updatePrefs({ fontScale: clamp(Math.round((prefs.fontScale - 0.1) * 100) / 100, 0.7, 1.8) })}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              className="pdf-zoom-val"
              title={tr("Reset reading text size to 100%", "恢复 100% 字号")}
              onClick={() => updatePrefs({ fontScale: 1 })}
            >
              {Math.round(prefs.fontScale * 100)}%
            </button>
            <button
              type="button"
              className="pdf-tool-btn"
              disabled={prefs.fontScale >= 1.78}
              title={tr("Increase text size (Ctrl + scroll)", "放大字号（Ctrl + 滚轮）")}
              onClick={() => updatePrefs({ fontScale: clamp(Math.round((prefs.fontScale + 0.1) * 100) / 100, 0.7, 1.8) })}
            >
              <Plus size={13} />
            </button>
          </div>
        </div>

        <div className="pdf-header-right">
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
              title={tr("Close reader pane", "关闭阅读器面板")}
              aria-label={tr("Close reader pane", "关闭阅读器面板")}
              onClick={onClosePane}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Main workspace: sidebar + scrollable book reading canvas */}
      <div className="pdf-workspace">
        {prefs.sidebarOpen && (
          <aside className="pdf-sidebar" aria-label={tr("Book contents and annotations", "电子书目录与批注")}>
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
                <span>{tr("Contents", "目录")}</span>
                {book && <small>{book.toc.length > 0 ? book.toc.length : book.chapters.length}</small>}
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
                              "Select any passage while reading to highlight, add notes, and cite into your document.",
                              "阅读时选中任意文字即可高亮、记批注，并一键引用到笔记中。",
                            )
                          : tr("No annotations match the current filter.", "没有符合当前筛选条件的批注。")}
                      </p>
                    </div>
                  ) : (
                    filteredAnnotations.map((ann) => {
                      const opt = pdfColorOption(ann.color);
                      const chIdx = typeof ann.chapterIndex === "number" ? ann.chapterIndex : Math.max(0, ann.page - 1);
                      const isActive = activePopover?.annotationId === ann.id || flashedAnnId === ann.id;
                      return (
                        <div
                          key={ann.id}
                          className={`pdf-ann-item${isActive ? " is-active" : ""}`}
                          style={{ ["--ann-accent" as string]: opt.border, ["--ann-tint" as string]: opt.fill } as CSSProperties}
                          onClick={() => goToChapter(chIdx, { annotationId: ann.id })}
                        >
                          <div className="pdf-ann-item-head">
                            <span className="pdf-ann-page-badge">
                              {isChinese() ? `第 ${chIdx + 1} 章` : `Ch. ${chIdx + 1}`}
                            </span>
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
                    <button type="button" className="pdf-export-all-btn" onClick={exportAllAnnotations}>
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
                {!book ? null : book.toc.length > 0 ? (
                  <nav className="pdf-outline-list">
                    {book.toc.map((entry) => {
                      const active = entry.chapterIndex === chapterIndex;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          className={`pdf-outline-item is-lv${entry.level}${active ? " is-active" : ""}`}
                          disabled={entry.chapterIndex === null}
                          title={entry.title}
                          onClick={() => {
                            if (entry.chapterIndex !== null) {
                              goToChapter(entry.chapterIndex, { fragment: entry.fragment });
                            }
                          }}
                        >
                          <span className="pdf-outline-title">{entry.title}</span>
                          {entry.chapterIndex !== null && (
                            <span className="pdf-outline-page">{entry.chapterIndex + 1}</span>
                          )}
                        </button>
                      );
                    })}
                  </nav>
                ) : (
                  <nav className="pdf-outline-list">
                    {book.chapters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        className={`pdf-outline-item is-lv0${ch.index === chapterIndex ? " is-active" : ""}`}
                        title={ch.title}
                        onClick={() => goToChapter(ch.index)}
                      >
                        <span className="pdf-outline-title">{ch.title}</span>
                        <span className="pdf-outline-page">{ch.index + 1}</span>
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Scrollable book reading viewport */}
        <div
          ref={scrollRef}
          className="epub-viewport"
          style={{ ["--epub-font-scale" as string]: prefs.fontScale } as CSSProperties}
          onClick={(event) => {
            const target = event.target as HTMLElement | null;
            const mark = target?.closest<HTMLElement>("mark.epub-hl[data-ann-id]");
            if (mark?.dataset.annId) {
              const sel = window.getSelection();
              if (!sel || sel.isCollapsed) {
                event.stopPropagation();
                setSelectionDraft(null);
                setActivePopover({
                  annotationId: mark.dataset.annId,
                  clientX: clamp(event.clientX, 180, window.innerWidth - 180),
                  clientY: clamp(event.clientY + 12, 96, window.innerHeight - 240),
                });
                return;
              }
            }
            const internalLink = target?.closest<HTMLAnchorElement>("a[data-epub-chapter], a[data-epub-fragment]");
            if (internalLink) {
              event.preventDefault();
              event.stopPropagation();
              const chRaw = internalLink.dataset.epubChapter;
              const frag = internalLink.dataset.epubFragment;
              const targetCh = chRaw !== undefined ? Number(chRaw) : chapterIndex;
              if (Number.isFinite(targetCh)) goToChapter(targetCh, { fragment: frag });
              return;
            }
            if (!target?.closest(".pdf-popover")) {
              setActivePopover(null);
            }
          }}
        >
          {loading && (
            <div className="pdf-state-box">
              <RefreshCw size={20} className="spin" />
              <span>{tr("Opening EPUB book…", "正在打开 EPUB 电子书…")}</span>
            </div>
          )}

          {!loading && loadError && (
            <div className="pdf-state-box is-error">
              <strong>{tr("Unable to display EPUB", "无法显示此 EPUB")}</strong>
              <p>{loadError}</p>
              <div className="pdf-state-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void st().choosePdfForCard(card.id, columnId)}
                >
                  {tr("Choose file…", "重新选择文件…")}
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

          {!loading && !loadError && book && currentChapter && (
            <article className="epub-sheet">
              {chapterIndex === 0 && (book.title || book.author) && (
                <div className="epub-book-banner">
                  <div className="epub-book-title">{book.title || card.title}</div>
                  {book.author && <div className="epub-book-author">{book.author}</div>}
                </div>
              )}

              <div
                ref={contentRef}
                className="epub-chapter-content"
                onMouseUp={handleContentMouseUp}
              />

              <footer className="epub-chapter-footer">
                <button
                  type="button"
                  className="btn"
                  disabled={chapterIndex <= 0}
                  onClick={() => goToChapter(chapterIndex - 1)}
                >
                  <ChevronLeft size={14} />
                  <span>{tr("Previous chapter", "上一章")}</span>
                </button>
                <span className="epub-footer-progress">
                  {chapterIndex + 1} / {totalChapters}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={chapterIndex >= totalChapters - 1}
                  onClick={() => goToChapter(chapterIndex + 1)}
                >
                  <span>{tr("Next chapter", "下一章")}</span>
                  <ChevronRight size={14} />
                </button>
              </footer>
            </article>
          )}
        </div>
      </div>

      {/* Floating text-selection annotation & citation toolbar */}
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
                onClick={() => commitSelection(opt.id, "none")}
              />
            ))}
          </div>
          <span className="pdf-sel-sep" />
          <button
            type="button"
            className="pdf-sel-btn"
            title={tr("Highlight and add a note", "高亮并添加批注")}
            onClick={() => commitSelection(prefs.defaultColor, "note")}
          >
            <MessageSquarePlus size={13} />
            <span>{tr("Note", "批注")}</span>
          </button>
          <button
            type="button"
            className="pdf-sel-btn primary"
            title={
              activeSplitDoc
                ? tr("Highlight and insert citation into split document", "高亮并直接引用到右侧笔记")
                : tr("Highlight and copy citation", "高亮并复制引用")
            }
            onClick={() => commitSelection(prefs.defaultColor, "cite-quote")}
          >
            <Quote size={13} />
            <span>{activeSplitDoc ? tr("Cite to Doc", "引用到笔记") : tr("Cite", "复制引用")}</span>
          </button>
          <button
            type="button"
            className="pdf-sel-btn icon-only"
            title={tr("Highlight and insert link only", "高亮并仅插入定位链接")}
            onClick={() => commitSelection(prefs.defaultColor, "cite-link")}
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
            <span className="pdf-ann-page-badge">
              {isChinese() ? `第 ${(activeAnn.chapterIndex ?? Math.max(0, activeAnn.page - 1)) + 1} 章` : `Ch. ${(activeAnn.chapterIndex ?? Math.max(0, activeAnn.page - 1)) + 1}`}
            </span>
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
