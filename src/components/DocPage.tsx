import { tr, isChinese } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  Code2,
  Columns2,
  Copy,
  Eye,
  FileCode2,
  FilePlus2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  KeyboardOff,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Minus,
  MoveHorizontal,
  Pencil,
  Pilcrow,
  Plus,
  Quote,
  Sigma,
  Strikethrough,
  Table2,
  X,
} from "lucide-react";
import { Crepe, CrepeFeature } from "@milkdown/crepe";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { insert } from "@milkdown/kit/utils";
import {
  addBlockTypeCommand,
  codeBlockSchema,
  headingSchema,
  hrSchema,
  paragraphSchema,
  setBlockTypeCommand,
  toggleBlockquoteCommand,
  toggleBulletListCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleOrderedListCommand,
  toggleStrongCommand,
} from "@milkdown/kit/preset/commonmark";
import { createTable, toggleStrikethroughCommand, toggleTaskListCommand } from "@milkdown/kit/preset/gfm";
import { imageBlockSchema } from "@milkdown/kit/component/image-block";
import { toggleLinkCommand } from "@milkdown/kit/component/link-tooltip";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { AssetPickResult, DocCard } from "../types";
import { clamp, findCardInBoard } from "../lib/model";
import {
  assetMarkdown,
  assetNameFromSrc,
  docAssetPlaceholder,
  extractDocHeadings,
} from "../lib/markdown";
import { fileFormatLabel, fileFormatOf, listSiblingDocs, listSiblingPdfs, parsePdfCitationUrl } from "../lib/pdf";
import { selectCurrentBoard, useWorkspace } from "../store/useWorkspace";
import { ImageLightbox, type LightboxImage } from "./ImageLightbox";
import { ContextMenu } from "./Overlays";

function isTouchPwaEnvironment(): boolean {
  if (typeof window === "undefined") return false;
  const isWeb = window.mila?.platform === "web";
  const isNarrow = window.matchMedia?.("(max-width: 768px)").matches ?? false;
  const hasTouch = (navigator.maxTouchPoints ?? 0) > 0 || (window.matchMedia?.("(pointer: coarse)").matches ?? false);
  return isWeb && (isNarrow || hasTouch);
}

/** Resolved data URLs for workspace images shown inside the note editor, shared across openings. */
const docAssetCache = new Map<string, string | null>();
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const DOC_PREFS_KEY = "mila:docPrefs:v1";

interface DocPrefs {
  wide: boolean;
  fontSize: number;
  outlineOpen: boolean;
}

function loadDocPrefs(): DocPrefs {
  try {
    const raw = window.localStorage.getItem(DOC_PREFS_KEY);
    if (!raw) return { wide: false, fontSize: 16, outlineOpen: false };
    const parsed = JSON.parse(raw) as Partial<DocPrefs>;
    return {
      wide: Boolean(parsed.wide),
      fontSize: clamp(Number(parsed.fontSize) || 16, 14, 20),
      outlineOpen: Boolean(parsed.outlineOpen),
    };
  } catch {
    return { wide: false, fontSize: 16, outlineOpen: false };
  }
}

function saveDocPrefs(prefs: DocPrefs): void {
  try {
    window.localStorage.setItem(DOC_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage quota errors */
  }
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT_RE.test(file.name);
}

/** Compare two markdown strings ignoring insignificant trailing whitespace / CRLF differences. */
function sameDoc(a: string, b: string): boolean {
  return a.replace(/\r\n/g, "\n").trimEnd() === b.replace(/\r\n/g, "\n").trimEnd();
}

/** Resolve `asset:img_xxx.png` (or a bare `img_xxx.png`) to a data URL; external URLs pass through. */
function resolvePreviewUrl(rawUrl: string): string | Promise<string> {
  const name = assetNameFromSrc(rawUrl);
  if (!name) return rawUrl;
  if (docAssetCache.has(name)) {
    const cached = docAssetCache.get(name);
    return typeof cached === "string" ? cached : docAssetPlaceholder((isChinese() ? `图片找不到：${name}` : `Image not found: ${name}`));
  }
  return (async () => {
    let url: string | null = null;
    try {
      url = (await window.mila?.assets.read(name)) ?? null;
    } catch {
      url = null;
    }
    docAssetCache.set(name, url);
    return url ?? docAssetPlaceholder((isChinese() ? `图片找不到：${name}` : `Image not found: ${name}`));
  })();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Import an image File chosen/pasted/dropped inside the note editor into the workspace `assets/`
 * folder and return the Markdown image URL (`asset:img_xxx.png`) stored in the document.
 */
async function uploadNoteImage(file: File): Promise<string> {
  const api = window.mila;
  if (!api) throw new Error("Mila bridge unavailable");
  let result: AssetPickResult | null = null;
  let filePath = "";
  try {
    filePath = api.files.getPath(file) || "";
  } catch {
    filePath = "";
  }
  if (filePath) result = await api.assets.importImage(filePath);
  if (!result) {
    const dataUrl = await readFileAsDataUrl(file);
    result = await api.assets.importImageData(dataUrl, file.name || "image.png");
  }
  if (!result) {
    useWorkspace.getState().showToast(tr("Use a PNG, JPG, GIF, WebP, SVG, BMP or AVIF image up to 80 MB.", "图片插入失败：仅支持 png / jpg / gif / webp / svg / bmp / avif，单张不超过 80MB"));
    throw new Error("unsupported image");
  }
  docAssetCache.set(result.asset, result.dataUrl ?? null);
  return `asset:${result.asset}`;
}

/** Chinese interface strings for the editor (Milkdown Crepe). */
const DOC_LOCALE = {
  "common.confirm": "确定",
  "placeholder.text": "开始写点什么… 输入 / 快速插入标题、列表、代码块、表格、公式，或直接拖入/粘贴图片",
  "format.bold": "加粗",
  "format.italic": "斜体",
  "format.strikethrough": "删除线",
  "format.inlineCode": "行内代码",
  "format.inlineMath": "行内公式",
  "format.link": "链接",
  "format.footnote": "脚注",
  "block.paragraph": "正文",
  "block.heading1": "标题 1",
  "block.heading2": "标题 2",
  "block.heading3": "标题 3",
  "block.heading4": "标题 4",
  "block.heading5": "标题 5",
  "block.heading6": "标题 6",
  "block.quote": "引用",
  "block.divider": "分割线",
  "block.bulletList": "无序列表",
  "block.orderedList": "有序列表",
  "block.taskList": "任务清单",
  "block.image": "图片",
  "block.table": "表格",
  "block.codeBlock": "代码块",
  "block.mathBlock": "数学公式",
  "block.frontmatter": "属性",
  "slashMenu.textGroup": "文本",
  "slashMenu.listGroup": "列表",
  "slashMenu.advancedGroup": "插入",
  "slashMenu.componentGroup": "组件",
  "slashMenu.text": "正文",
  "slashMenu.bulletList": "无序列表",
  "slashMenu.orderedList": "有序列表",
  "slashMenu.taskList": "任务清单",
  "slashMenu.codeBlock": "代码块",
  "slashMenu.math": "数学公式",
  "blockHandle.add": "添加内容",
  "link.placeholder": "粘贴链接…",
  "link.copy": "复制链接",
  "link.edit": "编辑链接",
  "link.remove": "移除链接",
  "image.upload": "选择图片",
  "image.uploadFile": "选择图片",
  "image.pasteLink": "或粘贴图片链接",
  "image.caption": "写图片说明…",
  "code.searchLanguage": "搜索语言",
  "code.noResult": "没有匹配的语言",
  "code.noLanguage": "纯文本",
  "code.copy": "复制",
  "code.edit": "编辑",
  "code.hide": "收起",
  "code.preview": "预览",
  "code.previewLoading": "加载中…",
  "table.addRow": "添加行",
  "table.addColumn": "添加列",
  "table.deleteRow": "删除行",
  "table.deleteColumn": "删除列",
  "table.alignLeft": "左对齐",
  "table.alignCenter": "居中",
  "table.alignRight": "右对齐",
};

type BlockAction =
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "quote"
  | "ul"
  | "ol"
  | "task"
  | "code"
  | "hr"
  | "table"
  | "image"
  | "math"
  | "bold"
  | "italic"
  | "strike"
  | "inlineCode"
  | "link";

interface MenuEntry {
  action: BlockAction;
  label: string;
  icon: ReactNode;
}

export function DocPage({
  card,
  columnId,
  splitMode = false,
  onClosePane,
}: {
  card: DocCard;
  columnId?: string;
  splitMode?: boolean;
  onClosePane?: () => void;
}) {
  void columnId;
  const st = useWorkspace.getState;
  const board = useWorkspace(selectCurrentBoard);
  const saveStatus = useWorkspace((s) => s.saveStatus);
  const pendingDocInsert = useWorkspace((s) => s.pendingDocInsert);
  const pageRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const toolbarDockRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const crepeRef = useRef<Crepe | null>(null);
  const disposedRef = useRef(false);
  const hasInteractedRef = useRef(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  const [ready, setReady] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [mode, setMode] = useState<"wysiwyg" | "source">("wysiwyg");
  const [prefs, setPrefs] = useState<DocPrefs>(() => loadDocPrefs());
  const [showCompactTitle, setShowCompactTitle] = useState(false);
  const [activeHeadingIdx, setActiveHeadingIdx] = useState<number>(0);
  const [copied, setCopied] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [isTouchPwa] = useState<boolean>(() => isTouchPwaEnvironment());
  const [readOnly, setReadOnly] = useState<boolean>(() => isTouchPwaEnvironment() && card.markdown.trim().length > 0);
  const [editorFocused, setEditorFocused] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);

  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const dismissKeyboard = useCallback(() => {
    try {
      const active = document.activeElement as HTMLElement | null;
      if (active && typeof active.blur === "function") active.blur();
      const pm = rootRef.current?.querySelector<HTMLElement>(".ProseMirror");
      if (pm && typeof pm.blur === "function") pm.blur();
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
    setEditorFocused(false);
  }, []);

  // Reset mobile read-only default and close lightbox when switching documents.
  useEffect(() => {
    setLightbox(null);
    setReadOnly(isTouchPwa && card.markdown.trim().length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, isTouchPwa]);

  // Keep Milkdown Crepe readonly state synchronized.
  useEffect(() => {
    if (!ready || !crepeRef.current) return;
    try {
      crepeRef.current.setReadonly(readOnly);
    } catch {
      /* ignore */
    }
  }, [ready, readOnly]);

  // Track editor focus and virtual keyboard viewport inset so mobile PWA users can always dismiss the keyboard.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let blurTimer: number | null = null;
    const isEditableTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      return Boolean(el.closest(".ProseMirror, .doc-cover-title, .doc-source-textarea"));
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isEditableTarget(event.target)) {
        setEditorFocused(true);
      }
    };
    const onFocusOut = (): void => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        if (!isEditableTarget(document.activeElement)) {
          setEditorFocused(false);
        }
      }, 80);
    };
    page.addEventListener("focusin", onFocusIn);
    page.addEventListener("focusout", onFocusOut);

    const vv = window.visualViewport;
    const updateKbInset = (): void => {
      if (!vv) return;
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardInset(inset);
    };
    updateKbInset();
    vv?.addEventListener("resize", updateKbInset);
    vv?.addEventListener("scroll", updateKbInset);

    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      page.removeEventListener("focusin", onFocusIn);
      page.removeEventListener("focusout", onFocusOut);
      vv?.removeEventListener("resize", updateKbInset);
      vv?.removeEventListener("scroll", updateKbInset);
    };
  }, []);

  const siblingDocs = useMemo(() => (board ? listSiblingDocs(board) : []), [board]);
  const siblingPdfs = useMemo(() => (board ? listSiblingPdfs(board) : []), [board]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (event: PointerEvent): void => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setSwitcherOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  const modeRef = useRef(mode);
  modeRef.current = mode;

  const updatePrefs = useCallback((patch: Partial<DocPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveDocPrefs(next);
      return next;
    });
  }, []);

  const headings = useMemo(() => extractDocHeadings(card.markdown), [card.markdown]);

  // Create the WYSIWYG editor once per opened note.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    disposedRef.current = false;
    const store = useWorkspace.getState();
    store.beginEdit();
    const board = selectCurrentBoard(store);
    const latest = board ? findCardInBoard(board, card.id) : null;
    const initialMarkdown = latest && latest.type === "doc" ? latest.markdown : card.markdown;

    const crepe = new Crepe({
      root,
      defaultValue: initialMarkdown,
      locale: isChinese() ? DOC_LOCALE : undefined,
      features: {
        [CrepeFeature.TopBar]: true,
        [CrepeFeature.Frontmatter]: false,
        [CrepeFeature.AI]: false,
        [CrepeFeature.Mdx]: false,
      },
      featureConfigs: {
        [CrepeFeature.TopBar]: {
          headingOptions: [
            { label: tr("Paragraph", "正文"), level: null },
            { label: tr("Heading 1", "标题 1"), level: 1 },
            { label: tr("Heading 2", "标题 2"), level: 2 },
            { label: tr("Heading 3", "标题 3"), level: 3 },
          ],
        },
        [CrepeFeature.ImageBlock]: {
          onUpload: uploadNoteImage,
          proxyDomURL: resolvePreviewUrl,
          blockUploadButton: tr("Choose image", "选择图片"),
          blockUploadPlaceholderText: tr("Paste an image URL or choose a local file on the left", "粘贴图片链接，或点左侧按钮选择电脑里的图片"),
          blockCaptionPlaceholderText: tr("Add a caption…", "写图片说明…"),
          blockConfirmButton: tr("OK", "确定"),
          inlineUploadButton: tr("Choose image", "选择图片"),
          inlineUploadPlaceholderText: tr("Paste image URL…", "粘贴图片链接…"),
          inlineConfirmButton: tr("OK", "确定"),
          maxWidth: 860,
        },
        [CrepeFeature.Latex]: {
          inlineEditConfirmLabel: tr("Done", "完成"),
          katexOptions: { throwOnError: false, strict: "ignore" },
        },
      },
    });
    crepeRef.current = crepe;

    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => {
        if (disposedRef.current || modeRef.current === "source") return;
        const state = useWorkspace.getState();
        const currentBoard = selectCurrentBoard(state);
        const currentCard = currentBoard ? findCardInBoard(currentBoard, card.id) : null;
        const current = currentCard && currentCard.type === "doc" ? currentCard.markdown : "";
        if (sameDoc(markdown, current)) return;
        state.updateDoc(card.id, { markdown });
      });
    });

    let created = false;
    let dockedBar: HTMLElement | null = null;
    let dockedOrigParent: HTMLElement | null = null;
    let dockedOrigNext: ChildNode | null = null;
    void crepe
      .create()
      .then(() => {
        created = true;
        if (disposedRef.current) {
          void Promise.resolve(crepe.destroy()).catch(() => undefined);
          return;
        }
        const bar = root.querySelector<HTMLElement>(".milkdown-top-bar");
        const dock = toolbarDockRef.current;
        if (bar && dock) {
          dockedBar = bar;
          dockedOrigParent = bar.parentElement;
          dockedOrigNext = bar.nextSibling;
          dock.appendChild(bar);
        }
        try {
          crepe.setReadonly(readOnlyRef.current);
        } catch {
          /* ignore */
        }
        setReady(true);
      })
      .catch((error) => {
        console.error(tr("[SuperNote] Editor failed to open", "[Mila] 打开笔记编辑器失败"), error);
        useWorkspace.getState().showToast(tr("Could not open the editor. Please try again.", "打开笔记编辑器失败，请重试"));
      });

    return () => {
      disposedRef.current = true;
      setReady(false);
      if (dockedBar && dockedOrigParent && dockedBar.parentElement === toolbarDockRef.current) {
        try {
          dockedOrigParent.insertBefore(dockedBar, dockedOrigNext);
        } catch {
          /* ignore */
        }
      }
      if (created && modeRef.current === "wysiwyg") {
        try {
          const markdown = crepe.getMarkdown();
          const state = useWorkspace.getState();
          const currentBoard = selectCurrentBoard(state);
          const currentCard = currentBoard ? findCardInBoard(currentBoard, card.id) : null;
          const current = currentCard && currentCard.type === "doc" ? currentCard.markdown : "";
          if (!sameDoc(markdown, current)) state.updateDoc(card.id, { markdown });
        } catch {
          /* editor already tearing down */
        }
      }
      if (created) {
        try {
          void Promise.resolve(crepe.destroy()).catch(() => undefined);
        } catch {
          /* ignore */
        }
      }
      if (crepeRef.current === crepe) crepeRef.current = null;
      useWorkspace.getState().endEdit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id]);

  // External changes (Undo/Redo or returning from Source mode) are pushed back into Crepe.
  useEffect(() => {
    if (!ready || mode !== "wysiwyg") return;
    const crepe = crepeRef.current;
    if (!crepe) return;
    let current = "";
    try {
      current = crepe.getMarkdown();
    } catch {
      return;
    }
    if (sameDoc(card.markdown, current)) return;
    try {
      crepe.setMarkdown(card.markdown);
    } catch {
      /* ignore */
    }
  }, [card.markdown, ready, mode]);

  // Insert PDF++ citations requested from the PDF reader into this Document at cursor or end.
  useEffect(() => {
    if (!pendingDocInsert || pendingDocInsert.docId !== card.id) return;
    const { markdown: snippet, inline } = pendingDocInsert;
    st().clearPendingDocInsert();

    if (modeRef.current === "source") {
      const el = sourceRef.current;
      const current = card.markdown;
      if (el) {
        const start = el.selectionStart ?? current.length;
        const end = el.selectionEnd ?? current.length;
        const sepBefore = !inline && start > 0 && !current.slice(0, start).endsWith("\n\n") ? "\n\n" : "";
        const sepAfter = !inline ? "\n\n" : " ";
        const text = `${sepBefore}${snippet}${sepAfter}`;
        const next = current.slice(0, start) + text + current.slice(end);
        st().updateDoc(card.id, { markdown: next });
        window.requestAnimationFrame(() => {
          el.focus();
          const caret = start + text.length;
          el.setSelectionRange(caret, caret);
        });
      } else {
        const prefix = current.trimEnd() ? `${current.trimEnd()}\n\n` : "";
        st().updateDoc(card.id, { markdown: `${prefix}${snippet}\n` });
      }
      return;
    }

    const crepe = crepeRef.current;
    if (!ready || !crepe) {
      const prefix = card.markdown.trimEnd() ? `${card.markdown.trimEnd()}\n\n` : "";
      st().updateDoc(card.id, { markdown: `${prefix}${snippet}\n` });
      return;
    }

    try {
      crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const { state } = view;
        // If the user hasn't placed a cursor in this document yet, append cleanly at the end.
        if (!hasInteractedRef.current) {
          const endPos = state.doc.content.size;
          const sel = TextSelection.near(state.doc.resolve(endPos), -1);
          view.dispatch(state.tr.setSelection(sel));
        } else if (!state.selection.empty) {
          // Never overwrite highlighted text when inserting a PDF citation — collapse to the end.
          const sel = TextSelection.near(state.doc.resolve(state.selection.to), 1);
          view.dispatch(state.tr.setSelection(sel));
        }
        insert(inline ? `${snippet} ` : `\n\n${snippet}\n\n`, Boolean(inline))(ctx);
        try {
          const updated = crepe.getMarkdown();
          if (!sameDoc(updated, card.markdown)) st().updateDoc(card.id, { markdown: updated });
        } catch {
          /* ignore */
        }
        view.dispatch(view.state.tr.scrollIntoView());
      });
    } catch (error) {
      console.error("[SuperNote] Failed to insert PDF citation into Crepe:", error);
      const prefix = card.markdown.trimEnd() ? `${card.markdown.trimEnd()}\n\n` : "";
      st().updateDoc(card.id, { markdown: `${prefix}${snippet}\n` });
    }
  }, [pendingDocInsert, card.id, card.markdown, ready]);

  // Intercept clicks on PDF/EPUB citation links (#pdf=... or #file=...) and Markdown images (lightbox zoom).
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let downPos: { x: number; y: number } | null = null;
    const isPreviewableDocImage = (el: HTMLElement | null): HTMLImageElement | null => {
      if (!el || el.tagName !== "IMG") return null;
      const img = el as HTMLImageElement;
      if (!img.closest(".ProseMirror")) return null;
      if (img.closest("button, .operation, .milkdown-top-bar, .image-resize-handle")) return null;
      const src = img.currentSrc || img.getAttribute("src") || "";
      if (!src) return null;
      if (img.naturalWidth > 0 && img.naturalWidth < 24 && img.naturalHeight < 24) return null;
      return img;
    };
    const readImageCaption = (img: HTMLImageElement): string => {
      const alt = img.alt?.trim();
      if (alt) return alt;
      const block = img.closest(".milkdown-image-block");
      const capInput = block?.querySelector<HTMLInputElement>(".caption-input");
      return capInput?.value?.trim() || "";
    };
    const onPointerDown = (event: PointerEvent): void => {
      downPos = { x: event.clientX, y: event.clientY };
      const target = event.target as HTMLElement | null;
      if (target?.closest(".ProseMirror") && !isPreviewableDocImage(target)) {
        hasInteractedRef.current = true;
      }
      const anchor = target?.closest<HTMLAnchorElement>('a[href*="#pdf="], a[href*="#file="]');
      if (!anchor) return;
      const parsed = parsePdfCitationUrl(anchor.getAttribute("href"));
      if (!parsed) return;
      // Stop Milkdown's link tooltip from intercepting the click when jumping to a file citation.
      event.preventDefault();
      event.stopPropagation();
      st().jumpToPdfCitation(parsed.pdfId, parsed.page, parsed.annotationId);
    };
    const onClick = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href*="#pdf="], a[href*="#file="]');
      if (anchor) {
        const parsed = parsePdfCitationUrl(anchor.getAttribute("href"));
        if (parsed) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      const img = isPreviewableDocImage(target);
      if (!img) return;
      if (downPos && Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) > 12) return;

      event.preventDefault();
      event.stopPropagation();
      dismissKeyboard();

      const allImgs = Array.from(rootRef.current?.querySelectorAll<HTMLImageElement>(".ProseMirror img") ?? []).filter(
        (node) => Boolean(isPreviewableDocImage(node)),
      );
      const list: LightboxImage[] = allImgs.map((node) => ({
        src: node.currentSrc || node.getAttribute("src") || "",
        alt: readImageCaption(node),
      }));
      const clickedIdx = Math.max(0, allImgs.indexOf(img));
      if (list.length > 0) {
        setLightbox({ images: list, index: clickedIdx });
      }
    };
    page.addEventListener("pointerdown", onPointerDown, true);
    page.addEventListener("click", onClick, true);
    return () => {
      page.removeEventListener("pointerdown", onPointerDown, true);
      page.removeEventListener("click", onClick, true);
    };
  }, [dismissKeyboard]);

  // Switch seamlessly between WYSIWYG and Markdown source mode.
  const toggleMode = useCallback(() => {
    if (modeRef.current === "wysiwyg") {
      const crepe = crepeRef.current;
      if (crepe) {
        try {
          const latest = crepe.getMarkdown();
          if (!sameDoc(latest, card.markdown)) st().updateDoc(card.id, { markdown: latest });
        } catch {
          /* ignore */
        }
      }
      setReadOnly(false);
      setMode("source");
      window.requestAnimationFrame(() => sourceRef.current?.focus());
    } else {
      setMode("wysiwyg");
    }
  }, [card.id, card.markdown]);

  // Auto-resize the Markdown source textarea so it scrolls smoothly with the page.
  useEffect(() => {
    if (mode !== "source") return;
    const el = sourceRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(460, el.scrollHeight + 48)}px`;
  }, [mode, card.markdown, prefs.fontSize, prefs.wide]);

  // Track compact title visibility and active outline heading (ScrollSpy).
  const handleScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    setShowCompactTitle(scroller.scrollTop > 88);

    if (modeRef.current === "wysiwyg" && rootRef.current) {
      const nodes = rootRef.current.querySelectorAll<HTMLElement>(".ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4");
      if (nodes.length > 0) {
        const containerTop = scroller.getBoundingClientRect().top;
        let currentIdx = 0;
        for (let i = 0; i < nodes.length; i += 1) {
          if (nodes[i].getBoundingClientRect().top - containerTop <= 130) currentIdx = i;
          else break;
        }
        setActiveHeadingIdx(currentIdx);
      }
    }
  }, []);

  // Editor keyboard shortcuts: Ctrl+S save, Ctrl+\ outline, Ctrl+/ source mode.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        event.stopPropagation();
        if (modeRef.current === "wysiwyg" && crepeRef.current) {
          try {
            const latest = crepeRef.current.getMarkdown();
            if (!sameDoc(latest, card.markdown)) st().updateDoc(card.id, { markdown: latest });
          } catch {
            /* ignore */
          }
        }
        void st().flushSave().then(() => st().showToast(tr("Document saved", "笔记已保存")));
      } else if (key === "\\") {
        event.preventDefault();
        updatePrefs({ outlineOpen: !prefs.outlineOpen });
      } else if (key === "/") {
        event.preventDefault();
        toggleMode();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [card.id, card.markdown, prefs.outlineOpen, toggleMode, updatePrefs]);

  const runEditorAction = (action: (ctx: Ctx) => void): void => {
    const crepe = crepeRef.current;
    if (!crepe) return;
    try {
      crepe.editor.action((ctx) => {
        action(ctx);
        try {
          ctx.get(editorViewCtx).focus();
        } catch {
          /* focus is best-effort */
        }
      });
    } catch (error) {
      console.error(tr("[SuperNote] Formatting failed", "[Mila] 笔记格式命令失败"), error);
    }
  };

  const focusEditorAt = (position: "start" | "end"): void => {
    if (modeRef.current === "source") {
      const el = sourceRef.current;
      if (!el) return;
      el.focus();
      const idx = position === "end" ? el.value.length : 0;
      el.setSelectionRange(idx, idx);
      return;
    }
    runEditorAction((ctx) => {
      const view = ctx.get(editorViewCtx);
      const pos = position === "end" ? view.state.doc.content.size : 0;
      const sel = TextSelection.near(view.state.doc.resolve(pos), position === "end" ? -1 : 1);
      view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
      view.focus();
    });
  };

  const applyAction = (action: BlockAction): void => {
    runEditorAction((ctx) => {
      const commands = ctx.get(commandsCtx);
      switch (action) {
        case "paragraph":
          commands.call(setBlockTypeCommand.key, { nodeType: paragraphSchema.type(ctx) });
          break;
        case "h1":
        case "h2":
        case "h3": {
          const level = action === "h1" ? 1 : action === "h2" ? 2 : 3;
          commands.call(setBlockTypeCommand.key, { nodeType: headingSchema.type(ctx), attrs: { level } });
          break;
        }
        case "quote":
          commands.call(toggleBlockquoteCommand.key);
          break;
        case "ul":
          commands.call(toggleBulletListCommand.key);
          break;
        case "ol":
          commands.call(toggleOrderedListCommand.key);
          break;
        case "task":
          commands.call(toggleTaskListCommand.key);
          break;
        case "code":
          commands.call(setBlockTypeCommand.key, { nodeType: codeBlockSchema.type(ctx) });
          break;
        case "hr":
          commands.call(addBlockTypeCommand.key, { nodeType: hrSchema.type(ctx) });
          break;
        case "table":
          commands.call(addBlockTypeCommand.key, { nodeType: createTable(ctx, 3, 3) });
          break;
        case "image":
          commands.call(addBlockTypeCommand.key, { nodeType: imageBlockSchema.type(ctx) });
          break;
        case "math":
          commands.call(addBlockTypeCommand.key, { nodeType: codeBlockSchema.type(ctx), attrs: { language: "LaTeX" } });
          break;
        case "bold":
          commands.call(toggleStrongCommand.key);
          break;
        case "italic":
          commands.call(toggleEmphasisCommand.key);
          break;
        case "strike":
          commands.call(toggleStrikethroughCommand.key);
          break;
        case "inlineCode":
          commands.call(toggleInlineCodeCommand.key);
          break;
        case "link":
          commands.call(toggleLinkCommand.key);
          break;
      }
    });
  };

  const insertImageAssetIntoEditor = useCallback(
    (asset: string, alt: string, at: { x: number; y: number } | null, useDropCoords: boolean): void => {
      if (modeRef.current === "source") {
        const el = sourceRef.current;
        const snippet = `\n${assetMarkdown(asset, alt)}\n`;
        const current = card.markdown;
        if (el) {
          const start = el.selectionStart ?? current.length;
          const end = el.selectionEnd ?? current.length;
          const next = current.slice(0, start) + snippet + current.slice(end);
          st().updateDoc(card.id, { markdown: next });
          window.requestAnimationFrame(() => {
            el.focus();
            const caret = start + snippet.length;
            el.setSelectionRange(caret, caret);
          });
        } else {
          st().updateDoc(card.id, { markdown: `${current}${snippet}` });
        }
        return;
      }
      const crepe = crepeRef.current;
      if (!crepe) return;
      const src = `asset:${asset}`;
      crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const imageType = view.state.schema.nodes["image-block"];
        if (!imageType) return;
        const node = imageType.create({ src, alt: alt || null, caption: "", ratio: 1 });
        const state = view.state;
        let pos = state.selection.from;
        if (at && useDropCoords) {
          const hit = view.posAtCoords({ left: at.x, top: at.y });
          if (hit) pos = hit.pos;
        }
        const safePos = Math.max(0, Math.min(state.doc.content.size, pos));
        const selection = TextSelection.near(state.doc.resolve(safePos));
        let tr = state.tr.setSelection(selection).replaceSelectionWith(node);
        const anchor = Math.max(0, Math.min(tr.doc.content.size, tr.selection.to));
        const afterNode = anchor < tr.doc.content.size ? tr.doc.resolve(anchor).nodeAfter : null;
        if (!afterNode || !afterNode.isTextblock) {
          tr = tr.insert(anchor, state.schema.nodes.paragraph.create());
        }
        const caretPos = Math.min(anchor + 1, tr.doc.content.size);
        tr = tr.setSelection(TextSelection.create(tr.doc, caretPos));
        view.dispatch(tr.scrollIntoView());
        view.focus();
      });
    },
    [card.id, card.markdown],
  );

  const pickAndInsertImage = async (): Promise<void> => {
    if (readOnlyRef.current) setReadOnly(false);
    try {
      const picked = await window.mila?.assets.pickImage();
      if (!picked) return;
      docAssetCache.set(picked.asset, picked.dataUrl ?? null);
      insertImageAssetIntoEditor(picked.asset, picked.name, null, false);
    } catch (error) {
      console.error(tr("[SuperNote] Image selection failed", "[Mila] 选择图片失败"), error);
      st().showToast(tr("Could not insert the image. Please try again.", "插入图片失败，请重试"));
    }
  };

  const insertImageFiles = useCallback(
    async (files: File[], at: { x: number; y: number } | null): Promise<void> => {
      let added = 0;
      for (const file of files) {
        try {
          const src = await uploadNoteImage(file);
          const asset = assetNameFromSrc(src);
          if (asset) insertImageAssetIntoEditor(asset, file.name || "", at, added === 0);
          added += 1;
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "unsupported image") {
            console.error(tr("[SuperNote] Image insertion failed", "[Mila] 插入图片失败"), error);
            useWorkspace.getState().showToast(tr("Could not insert the image. Please try again.", "插入图片失败，请重试"));
          }
        }
      }
    },
    [insertImageAssetIntoEditor],
  );

  // OS image drag & drop and screenshot / image-file paste over the note page.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let depth = 0;
    const hasFiles = (event: DragEvent): boolean =>
      Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files"));
    const onDragEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth += 1;
      setDragOver(true);
    };
    const onDragOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      setDragOver(false);
      const files = Array.from(event.dataTransfer?.files || []).filter(isImageFile);
      if (files.length === 0) {
        useWorkspace.getState().showToast(tr("Only PNG, JPG, GIF, WebP, SVG, BMP and AVIF images can be dropped into documents.", "只能把图片文件（png / jpg / gif / webp / svg / bmp / avif）拖进笔记"));
        return;
      }
      void insertImageFiles(files, { x: event.clientX, y: event.clientY });
    };
    const onPaste = (event: ClipboardEvent): void => {
      const data = event.clipboardData;
      if (!data) return;
      const files = Array.from(data.files || []).filter(isImageFile);
      if (files.length === 0) return;
      if (data.getData("text/html") || data.getData("text/plain").trim()) return;
      event.preventDefault();
      event.stopPropagation();
      void insertImageFiles(files, null);
    };
    page.addEventListener("dragenter", onDragEnter, true);
    page.addEventListener("dragover", onDragOver, true);
    page.addEventListener("dragleave", onDragLeave, true);
    page.addEventListener("drop", onDrop, true);
    page.addEventListener("paste", onPaste, true);
    return () => {
      page.removeEventListener("dragenter", onDragEnter, true);
      page.removeEventListener("dragover", onDragOver, true);
      page.removeEventListener("dragleave", onDragLeave, true);
      page.removeEventListener("drop", onDrop, true);
      page.removeEventListener("paste", onPaste, true);
    };
  }, [insertImageFiles]);

  const jumpToHeading = (index: number, text: string): void => {
    setActiveHeadingIdx(index);
    if (modeRef.current === "source") {
      const el = sourceRef.current;
      if (!el) return;
      const needle = text.trim();
      const at = el.value.indexOf(needle);
      if (at >= 0) {
        el.focus();
        el.setSelectionRange(at, at + needle.length);
      }
      return;
    }
    const nodes = rootRef.current?.querySelectorAll<HTMLElement>(
      ".ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4",
    );
    const target = nodes?.[index];
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.classList.remove("is-heading-flash");
    void target.offsetWidth;
    target.classList.add("is-heading-flash");
    if (window.innerWidth <= 768) {
      updatePrefs({ outlineOpen: false });
    }
  };

  const copyMarkdown = async (): Promise<void> => {
    const mdText =
      modeRef.current === "wysiwyg" && crepeRef.current
        ? (() => {
            try {
              return crepeRef.current.getMarkdown();
            } catch {
              return card.markdown;
            }
          })()
        : card.markdown;
    const full = card.title.trim() ? `# ${card.title.trim()}\n\n${mdText}` : mdText;
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
      st().showToast(tr("Markdown copied", "已复制 Markdown 全文"));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      st().showToast(tr("Could not copy. Select the text and copy it manually.", "复制失败，请手动全选复制"));
    }
  };

  const onSourceKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    const el = event.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const next = `${val.slice(0, start)}  ${val.slice(end)}`;
    st().updateDoc(card.id, { markdown: next });
    window.requestAnimationFrame(() => {
      el.setSelectionRange(start + 2, start + 2);
    });
  };

  const openContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (modeRef.current === "source") return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".milkdown-top-bar, .doc-cover")) return;
    event.preventDefault();
    event.stopPropagation();
    const x = event.clientX;
    const y = event.clientY;
    runEditorAction((ctx) => {
      const view = ctx.get(editorViewCtx);
      const hit = view.posAtCoords({ left: x, top: y });
      if (!hit) return;
      const $pos = view.state.doc.resolve(hit.pos);
      const selection = TextSelection.near($pos);
      view.dispatch(view.state.tr.setSelection(selection));
    });
    setCtxMenu({ x, y });
  };

  const blockEntries: MenuEntry[] = [
    { action: "paragraph", label: tr("Paragraph", "正文"), icon: <Pilcrow size={15} /> },
    { action: "h1", label: tr("Heading 1", "标题 1"), icon: <Heading1 size={15} /> },
    { action: "h2", label: tr("Heading 2", "标题 2"), icon: <Heading2 size={15} /> },
    { action: "h3", label: tr("Heading 3", "标题 3"), icon: <Heading3 size={15} /> },
    { action: "ul", label: tr("Bulleted list", "无序列表"), icon: <List size={15} /> },
    { action: "ol", label: tr("Numbered list", "有序列表"), icon: <ListOrdered size={15} /> },
    { action: "task", label: tr("Task list", "任务清单"), icon: <ListChecks size={15} /> },
    { action: "quote", label: tr("Quote", "引用"), icon: <Quote size={15} /> },
    { action: "code", label: tr("Code block", "代码块"), icon: <Code2 size={15} /> },
    { action: "hr", label: tr("Divider", "分割线"), icon: <Minus size={15} /> },
  ];
  const insertEntries: MenuEntry[] = [
    { action: "math", label: tr("Equation", "数学公式"), icon: <Sigma size={15} /> },
    { action: "table", label: tr("Table", "表格"), icon: <Table2 size={15} /> },
    { action: "image", label: tr("Image", "图片"), icon: <ImageIcon size={15} /> },
  ];
  const inlineEntries: MenuEntry[] = [
    { action: "bold", label: tr("Bold", "加粗"), icon: <Bold size={15} /> },
    { action: "italic", label: tr("Italic", "斜体"), icon: <Italic size={15} /> },
    { action: "strike", label: tr("Strikethrough", "删除线"), icon: <Strikethrough size={15} /> },
    { action: "inlineCode", label: tr("Inline code", "行内代码"), icon: <Code2 size={15} /> },
    { action: "link", label: tr("Link", "链接"), icon: <Link2 size={15} /> },
  ];

  const renderMenuEntries = (entries: MenuEntry[], grid = false) => (
    <div className={grid ? "doc-ctx-grid" : "doc-ctx-list"}>
      {entries.map((entry) => (
        <button
          key={entry.action}
          type="button"
          className="menu-item doc-ctx-item"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            applyAction(entry.action);
            setCtxMenu(null);
          }}
        >
          <span className="menu-item-icon">{entry.icon}</span>
          <span>{entry.label}</span>
        </button>
      ))}
    </div>
  );

  const editorStyle = {
    ["--doc-font-size" as string]: `${prefs.fontSize}px`,
  } as CSSProperties;

  return (
    <div
      ref={pageRef}
      className={`doc-page${splitMode ? " is-split" : ""}${dragOver ? " is-dragover" : ""}${prefs.wide && !splitMode ? " is-wide" : ""}${prefs.outlineOpen ? " has-outline" : ""}`}
      role="region"
      aria-label={tr("Document: ", "笔记：") + (card.title || tr("Untitled document", "未命名笔记"))}
      style={editorStyle}
    >
      <header className="doc-header">
        <div className="doc-header-left">
          {!splitMode ? (
            <button type="button" className="doc-back-btn" title={tr("Save and return to the board", "保存并返回画板")} onClick={() => st().closeDoc()}>
              <ArrowLeft size={15} />
              <span>{tr("Back to board", "返回画板")}</span>
            </button>
          ) : (
            <div ref={switcherRef} className="pdf-split-picker doc-split-switcher">
              <button
                type="button"
                className="doc-ctrl-btn pdf-split-trigger"
                aria-expanded={switcherOpen}
                title={tr("Switch to another document on this board", "切换当前画布上的其他笔记")}
                onClick={() => setSwitcherOpen((v) => !v)}
              >
                <FileText size={14} />
                <span className="pdf-split-trigger-label">
                  {card.title || tr("Untitled document", "未命名笔记")}
                </span>
                <ChevronDown size={13} />
              </button>
              {switcherOpen && (
                <div className="pdf-doc-dropdown is-left" role="menu">
                  <div className="pdf-doc-dropdown-head">
                    <span>{tr("Documents on this board", "当前画布上的笔记")}</span>
                    <small>{siblingDocs.length}</small>
                  </div>
                  <div className="pdf-doc-dropdown-list">
                    {siblingDocs.map((item) => {
                      const active = item.card.id === card.id;
                      return (
                        <button
                          key={item.card.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          className={`pdf-doc-option${active ? " is-active" : ""}`}
                          onClick={() => {
                            st().setSplitDoc(item.card.id);
                            setSwitcherOpen(false);
                          }}
                        >
                          <FileText size={14} className="pdf-doc-option-icon" />
                          <span className="pdf-doc-option-info">
                            <span className="pdf-doc-option-title">
                              {item.card.title || tr("Untitled document", "未命名笔记")}
                            </span>
                            {item.columnTitle && <span className="pdf-doc-option-col">{item.columnTitle}</span>}
                          </span>
                          {active && <Check size={14} className="pdf-doc-option-check" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pdf-doc-dropdown-foot">
                    <button
                      type="button"
                      className="pdf-doc-action primary"
                      onClick={() => {
                        st().createSplitDoc();
                        setSwitcherOpen(false);
                      }}
                    >
                      <FilePlus2 size={14} />
                      <span>{tr("New document on this board", "在当前画布新建笔记")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {!splitMode && (
            <span className={`doc-compact-title${showCompactTitle ? " is-visible" : ""}`}>
              {card.title || tr("Untitled document", "未命名笔记")}
            </span>
          )}
        </div>

        <div className="doc-header-right">
          {!splitMode && siblingPdfs.length > 0 && (
            <div ref={switcherRef} className="pdf-split-picker">
              <button
                type="button"
                className="doc-ctrl-btn"
                aria-expanded={switcherOpen}
                title={tr("Open a sibling PDF or EPUB from this board side-by-side", "分栏打开同级画布上的 PDF 或 EPUB 文件")}
                onClick={() => setSwitcherOpen((v) => !v)}
              >
                <Columns2 size={14} />
                <span>{tr("Split File", "分栏文件")}</span>
                <ChevronDown size={13} />
              </button>
              {switcherOpen && (
                <div className="pdf-doc-dropdown" role="menu">
                  <div className="pdf-doc-dropdown-head">
                    <span>{tr("Files on this board", "当前画布上的文件")}</span>
                    <small>{siblingPdfs.length}</small>
                  </div>
                  <div className="pdf-doc-dropdown-list">
                    {siblingPdfs.map((item) => {
                      const fmt = fileFormatOf(item.card);
                      return (
                        <button
                          key={item.card.id}
                          type="button"
                          className="pdf-doc-option"
                          onClick={() => {
                            st().openPdf(item.card.id, { docId: card.id });
                            setSwitcherOpen(false);
                          }}
                        >
                          <BookOpen size={14} className="pdf-doc-option-icon" />
                          <span className="pdf-doc-option-info">
                            <span className="pdf-doc-option-title">
                              {item.card.title || tr("Untitled file", "未命名文件")}
                            </span>
                            <span className="pdf-doc-option-col">
                              {fileFormatLabel(fmt)}{item.columnTitle ? ` · ${item.columnTitle}` : ""}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <span className={`doc-status-pill is-${saveStatus}`} title={tr("Saved locally. Press Ctrl+S to save now.", "自动保存到本地 · Ctrl+S 立即保存")}>
            <span className="doc-status-dot" aria-hidden="true" />
            <span>{saveStatus === "saved" ? tr("Saved", "已保存") : saveStatus === "saving" ? tr("Saving", "保存中") : tr("Save failed", "保存失败")}</span>
          </span>

          <span className="doc-header-sep" />

          <button
            type="button"
            className={`doc-ctrl-btn doc-mode-toggle-btn${readOnly ? " is-reading" : " is-editing"}`}
            title={
              readOnly
                ? tr("Switch to edit mode", "切换到编辑模式")
                : tr("Done editing (dismiss keyboard & lock read mode)", "完成编辑（收起键盘并进入防误触阅读模式）")
            }
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              if (readOnly) {
                setReadOnly(false);
              } else {
                dismissKeyboard();
                if (modeRef.current === "source") setMode("wysiwyg");
                setReadOnly(true);
              }
            }}
          >
            {readOnly ? <Pencil size={14} /> : <Check size={14} />}
            <span className="doc-keep-label">{readOnly ? tr("Edit", "编辑") : tr("Done", "完成")}</span>
          </button>

          <button
            type="button"
            className={`doc-ctrl-btn${prefs.outlineOpen ? " is-active" : ""}`}
            title={tr("Outline (Ctrl+\\)", "目录大纲（Ctrl+\\）")}
            aria-pressed={prefs.outlineOpen}
            onClick={() => updatePrefs({ outlineOpen: !prefs.outlineOpen })}
          >
            <ListTree size={15} />
            {!splitMode && <span>{tr("Outline", "目录")}</span>}
            {headings.length > 0 && <small className="doc-ctrl-badge">{headings.length}</small>}
          </button>

          <button
            type="button"
            className="doc-ctrl-btn"
            title={tr("Insert a local image, drop a file or paste a screenshot", "插入本地图片（也可直接拖入或粘贴截图）")}
            onClick={() => void pickAndInsertImage()}
          >
            <ImagePlus size={15} />
            {!splitMode && <span>{tr("Image", "插图")}</span>}
          </button>

          <button
            type="button"
            className={`doc-ctrl-btn${mode === "source" ? " is-active" : ""}`}
            title={mode === "source" ? tr("Switch to visual editing (Ctrl+/)", "切换回所见即所得（Ctrl+/）") : tr("Edit Markdown source (Ctrl+/)", "切换到 Markdown 源码直编（Ctrl+/）")}
            aria-pressed={mode === "source"}
            onClick={toggleMode}
          >
            {mode === "source" ? <Eye size={15} /> : <FileCode2 size={15} />}
            {!splitMode && <span>{mode === "source" ? tr("Visual", "阅读编排") : tr("Source", "源码")}</span>}
          </button>

          {!splitMode && (
            <>
              <span className="doc-header-sep" />
              <button
                type="button"
                className={`doc-ctrl-btn icon-only${prefs.wide ? " is-active" : ""}`}
                title={prefs.wide ? tr("Switch to reading width", "切换到舒适阅读宽度") : tr("Switch to wide view", "切换到宽幅页面")}
                aria-label={prefs.wide ? tr("Reading width", "舒适宽度") : tr("Wide view", "宽幅页面")}
                aria-pressed={prefs.wide}
                onClick={() => updatePrefs({ wide: !prefs.wide })}
              >
                <MoveHorizontal size={15} />
              </button>
            </>
          )}

          <div className="doc-fontsize-group" role="group" aria-label={tr("Text size", "正文字号")}>
            <button
              type="button"
              className="doc-fs-btn"
              disabled={prefs.fontSize <= 14}
              title={tr("Decrease text size", "缩小字号")}
              aria-label={tr("Decrease text size", "缩小字号")}
              onClick={() => updatePrefs({ fontSize: clamp(prefs.fontSize - 1, 14, 20) })}
            >
              <Minus size={12} />
            </button>
            <span className="doc-fs-val" title={tr("Text size", "正文字号")}>{prefs.fontSize}</span>
            <button
              type="button"
              className="doc-fs-btn"
              disabled={prefs.fontSize >= 20}
              title={tr("Increase text size", "放大字号")}
              aria-label={tr("Increase text size", "放大字号")}
              onClick={() => updatePrefs({ fontSize: clamp(prefs.fontSize + 1, 14, 20) })}
            >
              <Plus size={12} />
            </button>
          </div>

          <button
            type="button"
            className="doc-ctrl-btn icon-only"
            title={tr("Copy the entire document as Markdown", "复制整篇笔记的 Markdown")}
            aria-label={tr("Copy Markdown", "复制 Markdown")}
            onClick={() => void copyMarkdown()}
          >
            {copied ? <Check size={15} /> : <Copy size={14} />}
          </button>

          {splitMode && onClosePane && (
            <button
              type="button"
              className="doc-ctrl-btn icon-only"
              title={tr("Close document pane", "关闭笔记分栏")}
              aria-label={tr("Close document pane", "关闭笔记分栏")}
              onClick={onClosePane}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </header>

      <div
        ref={toolbarDockRef}
        className="doc-toolbar-dock milkdown"
        style={{ display: mode === "source" || readOnly ? "none" : undefined }}
      />

      <div className="doc-workspace">
        {prefs.outlineOpen && (
          <aside className="doc-outline" aria-label={tr("Document outline", "文档目录")}>
            <div className="doc-outline-head">
              <span>{tr("Outline", "目录大纲")}</span>
              {headings.length > 0 && <small>{headings.length}</small>}
            </div>
            {headings.length === 0 ? (
              <div className="doc-outline-empty">
                {tr("Type ", "输入")} <code>{tr("# Heading", "# 标题")}</code> {tr(" or choose a heading level in the toolbar to build the outline.", "或在工具栏选择标题层级，目录会自动生成。")}
              </div>
            ) : (
              <nav className="doc-outline-list">
                {headings.map((h) => (
                  <button
                    key={`${h.index}-${h.text}`}
                    type="button"
                    className={`doc-outline-item is-lv${h.level}${activeHeadingIdx === h.index ? " is-active" : ""}`}
                    title={h.text}
                    onClick={() => jumpToHeading(h.index, h.text)}
                  >
                    <span>{h.text}</span>
                  </button>
                ))}
              </nav>
            )}
          </aside>
        )}

        <div
          ref={scrollRef}
          className="doc-editor-scroll"
          onScroll={handleScroll}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            if (readOnly) return;
            if (isTouchPwa && editorFocused) {
              dismissKeyboard();
              return;
            }
            if (!isTouchPwa) focusEditorAt("end");
          }}
        >
          <div
            className="doc-editor"
            onContextMenu={openContextMenu}
            onClick={(event) => {
              if (event.target !== event.currentTarget) return;
              if (readOnly) return;
              if (isTouchPwa && editorFocused) {
                dismissKeyboard();
                return;
              }
              if (!isTouchPwa) focusEditorAt("end");
            }}
          >
            <div className="doc-cover">
              <input
                className="doc-cover-title"
                type="text"
                value={card.title}
                readOnly={readOnly}
                placeholder={tr("Untitled document", "无标题笔记")}
                aria-label={tr("Document title", "笔记标题")}
                spellCheck={false}
                maxLength={80}
                onChange={(event) => st().updateDoc(card.id, { title: event.target.value })}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    focusEditorAt("start");
                  }
                }}
              />
            </div>

            <div className="doc-crepe-wrap" style={{ display: mode === "source" ? "none" : undefined }}>
              <div ref={rootRef} className="doc-crepe-root" />
              {!ready && <div className="doc-editor-loading">{tr("Opening editor…", "正在打开编辑器…")}</div>}
            </div>

            {mode === "source" && (
              <div className="doc-source-wrap">
                <textarea
                  ref={sourceRef}
                  className="doc-source-textarea"
                  value={card.markdown}
                  placeholder={tr("Write Markdown here… Use $inline math$, $$display math$$, tables and code blocks. Drag or paste images.", "直接编写 Markdown 源码… 支持 $行内公式$、$$独立公式$$、表格、代码块，直接拖入或粘贴图片")}
                  spellCheck={false}
                  aria-label={tr("Markdown source", "Markdown 源码")}
                  onChange={(event) => st().updateDoc(card.id, { markdown: event.target.value })}
                  onKeyDown={onSourceKeyDown}
                />
              </div>
            )}

            <div
              className="doc-bottom-pad"
              aria-hidden="true"
              onClick={() => {
                if (readOnly) return;
                if (isTouchPwa) {
                  dismissKeyboard();
                } else {
                  focusEditorAt("end");
                }
              }}
            />
          </div>
        </div>
      </div>

      {editorFocused && !readOnly && (isTouchPwa || keyboardInset > 80) && (
        <button
          type="button"
          className="doc-kb-dismiss-fab"
          style={{ bottom: `${Math.max(14, keyboardInset + 12)}px` }}
          aria-label={tr("Hide keyboard", "收起键盘")}
          onPointerDown={(e) => e.preventDefault()}
          onClick={dismissKeyboard}
        >
          <KeyboardOff size={16} />
          <span>{tr("Hide keyboard", "收起键盘")}</span>
        </button>
      )}

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}

      {dragOver && (
        <div className="doc-drop-mask" aria-hidden="true">
          <div className="doc-drop-card">
            <ImageIcon size={22} />
            <span>{tr("Drop to insert images. You can also paste screenshots.", "松开鼠标，把图片插入这篇笔记（也可以直接粘贴截图）")}</span>
          </div>
        </div>
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          className="doc-ctx-menu"
          onClose={() => setCtxMenu(null)}
          items={[]}
          extra={
            <div className="doc-ctx-sections" onMouseDown={(event) => event.preventDefault()}>
              <div className="menu-section">
                <div className="menu-label">{tr("Change paragraph to", "把当前段落变成")}</div>
                {renderMenuEntries(blockEntries, true)}
              </div>
              <div className="menu-section">
                <div className="menu-label">{tr("Insert", "插入")}</div>
                {renderMenuEntries(insertEntries)}
              </div>
              <div className="menu-section">
                <div className="menu-label">{tr("Format selection", "文字样式（先选中文字）")}</div>
                {renderMenuEntries(inlineEntries, true)}
              </div>
            </div>
          }
        />
      )}
    </div>
  );
}
