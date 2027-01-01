import { tr, isChinese } from "../lib/i18n";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check, ExternalLink, FileText, Image as ImageIcon, ImagePlus, Link2, MessageSquareText, Plus, X } from "lucide-react";
import type { Card, ConnectorSide, DocCard, FolderCard, ImageCard, LinkCard, NoteCard, PdfCard, TodoCard } from "../types";
import { noteText, normalizeUrl, uid, urlDomain, FOLDER_SIZE } from "../lib/model";
import { docExcerpt } from "../lib/markdown";
import { applyNoteIndent, noteTextToHtml, serializeNoteElement } from "../lib/noteFormat";
import { fileFormatLabel, fileFormatOf } from "../lib/pdf";
import { selectFocusRequest, useWorkspace } from "../store/useWorkspace";
import { CalendarCardView } from "./CalendarCard";
import { Editable, placeCaretAtEnd } from "./Editable";
import { FolderIconView, folderIconLabel } from "./FolderIcon";

const assetCache = new Map<string, string>();

export interface CardViewProps {
  card: Card;
  columnId?: string;
  free: boolean;
}

export const CONNECT_SIDES: Array<{ side: ConnectorSide; label: string }> = [
  { side: "top", get label() { return tr("Drag from the top to connect", "从顶部拖出连线"); } },
  { side: "right", get label() { return tr("Drag from the right to connect", "从右侧拖出连线"); } },
  { side: "bottom", get label() { return tr("Drag from the bottom to connect", "从底部拖出连线"); } },
  { side: "left", get label() { return tr("Drag from the left to connect", "从左侧拖出连线"); } },
];

const FOLDER_TITLE_MAX = 32;

function FolderCardView({ card, columnId }: { card: FolderCard; columnId?: string }) {
  const custom = Boolean(!card.iconAsset && card.icon && card.icon !== "folder");
  const displayTitle = card.title || tr("Board", "新建文件夹");
  // Click the name once to rename it right in place (no dialog): the label turns into a small text
  // field with the current name selected. Enter / clicking elsewhere saves, Esc throws the change away.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(displayTitle);
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);
  // Pressing on the name can still start dragging the folder; remember where the press began so the
  // click that follows a drag (the card follows the pointer) does not accidentally open rename mode.
  const pressPosRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [editing]);

  const startRename = (): void => {
    setDraft(displayTitle);
    settledRef.current = false;
    setEditing(true);
  };

  const commit = (): void => {
    if (settledRef.current) return;
    settledRef.current = true;
    const next = draft.replace(/\s*\n+\s*/g, " ").trim().slice(0, FOLDER_TITLE_MAX);
    setEditing(false);
    // An empty / unchanged name simply keeps the old one (same rule as the rename dialog).
    if (!next || next === displayTitle) return;
    useWorkspace.getState().updateCard(card.id, columnId, (c) => {
      if (c.type === "folder") {
        c.title = next;
        c.board.title = next;
      }
    });
  };

  const cancel = (): void => {
    settledRef.current = true;
    setDraft(displayTitle);
    setEditing(false);
  };

  return (
    <div
      className="folder-main"
      role="button"
      title={(isChinese() ? `${displayTitle} · ${folderIconLabel(card.icon, Boolean(card.iconAsset))} · 点击名字重命名，双击图标进入` : `${displayTitle} · ${folderIconLabel(card.icon, Boolean(card.iconAsset))} · Click the name to rename or double-click the icon to open`)}
    >
      {/* On the free canvas this is a black icon tile with the title underneath;
          inside a column the same markup lays out as a compact horizontal row. */}
      <span className={`folder-tile${card.iconAsset ? " has-image" : ""}`}>
        <span className={`folder-icon${custom ? " has-symbol" : ""}${card.iconAsset ? " is-image" : ""}`}>
          <FolderIconView icon={card.icon} asset={card.iconAsset} />
        </span>
      </span>
      <span className={`folder-text${editing ? " is-editing" : ""}`}>
        {editing ? (
          <input
            ref={inputRef}
            className="folder-rename-input"
            type="text"
            value={draft}
            maxLength={FOLDER_TITLE_MAX}
            spellCheck={false}
            aria-label={tr("Rename board", "重命名文件夹")}
            title={tr("Enter or click away to save. Esc to cancel.", "回车或点击别处保存，Esc 取消")}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel();
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                commit();
              }
            }}
          />
        ) : (
          <span
            className="folder-label"
            title={tr("Click to rename", "点击重命名")}
            onPointerDown={(event) => {
              if (event.button === 0) pressPosRef.current = { x: event.clientX, y: event.clientY };
            }}
            onClick={(event) => {
              event.stopPropagation();
              const press = pressPosRef.current;
              pressPosRef.current = null;
              if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
              startRename();
            }}
          >
            {displayTitle}
          </span>
        )}
        {/* No card-count / placeholder line is shown under the name — just the folder icon and its name. */}
      </span>
    </div>
  );
}

/** 笔记：long-form Markdown document card. Double-click (or the 打开 button) opens its own page. */
function DocCardView({ card, columnId }: { card: DocCard; columnId?: string }) {
  const titleRef = useRef<HTMLDivElement>(null);
  const focusRequest = useWorkspace(selectFocusRequest);

  useEffect(() => {
    if (!focusRequest || focusRequest.cardId !== card.id) return;
    if (focusRequest.field === "title" && titleRef.current) {
      titleRef.current.focus();
      placeCaretAtEnd(titleRef.current);
      useWorkspace.getState().clearFocus();
    }
  }, [focusRequest, card.id]);

  const st = useWorkspace.getState;
  const excerpt = docExcerpt(card.markdown);

  return (
    <>
      <div className="doc-card-head">
        <span className="doc-badge">
          <FileText size={12} />
          <span>{tr("Document", "笔记")}</span>
        </span>
        <span className="doc-open-hint" aria-hidden="true">{tr("Double-click to open", "双击打开")}</span>
      </div>
      <Editable
        ref={titleRef}
        className="card-title doc-title"
        value={card.title}
        placeholder={tr("Untitled document", "未命名笔记")}
        singleLine
        ariaLabel={tr("Document title", "笔记标题")}
        onFocus={() => st().beginEdit()}
        onBlur={() => st().endEdit()}
        onCommit={(value) =>
          st().updateCard(card.id, columnId, (c) => {
            if (c.type === "doc") c.title = value;
          }, true)
        }
      />
      {/* Only real content is shown: no 「打开」 button and no placeholder line under the title.
          Double-click the card (or right-click → 打开笔记页面 / select + Enter) to open its page. */}
      {excerpt && <div className="doc-excerpt">{excerpt}</div>}
    </>
  );
}

const PDF_TITLE_MAX = 60;

function PdfGlyph() {
  return (
    <svg className="pdf-glyph-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M12 6.5h15.5L37 16v25.5a2.5 2.5 0 0 1-2.5 2.5h-22A2.5 2.5 0 0 1 10 41.5V9a2.5 2.5 0 0 1 2-2.5Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M27.5 6.5V16H37"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16 25h16M16 31.5h11"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function EpubGlyph() {
  return (
    <svg className="pdf-glyph-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M9 11.5c4.5-1.4 10.5-1.1 15 1.7 4.5-2.8 10.5-3.1 15-1.7v24.8c-4.5-1.4-10.5-1.1-15 1.7-4.5-2.8-10.5-3.1-15-1.7V11.5Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path d="M24 13.2V38" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M14 19.5h5.5M14 25.5h5.5M28.5 19.5H34M28.5 25.5H34" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** File object (PDF / EPUB): shares the Board icon-tile silhouette on the canvas and a compact row inside columns. */
function PdfCardView({ card, columnId, free }: { card: PdfCard; columnId?: string; free: boolean }) {
  const format = fileFormatOf(card);
  const badgeLabel = fileFormatLabel(format);
  const displayTitle = card.title || (format === "epub" ? tr("Untitled EPUB", "未命名 EPUB") : tr("Untitled file", "未命名文件"));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(displayTitle);
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);
  const pressPosRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [editing]);

  const startRename = (): void => {
    setDraft(displayTitle);
    settledRef.current = false;
    setEditing(true);
  };

  const commit = (): void => {
    if (settledRef.current) return;
    settledRef.current = true;
    const next = draft.replace(/\s*\n+\s*/g, " ").trim().slice(0, PDF_TITLE_MAX);
    setEditing(false);
    if (!next || next === displayTitle) return;
    useWorkspace.getState().updateCard(card.id, columnId, (c) => {
      if (c.type === "pdf") c.title = next;
    });
  };

  const cancel = (): void => {
    settledRef.current = true;
    setDraft(displayTitle);
    setEditing(false);
  };

  const annCount = card.annotations?.length ?? 0;
  const metaParts: string[] = [];
  if (card.pageCount) {
    metaParts.push(
      format === "epub"
        ? (isChinese() ? `${card.pageCount} 章` : `${card.pageCount} ch`)
        : (isChinese() ? `${card.pageCount} 页` : `${card.pageCount}p`),
    );
  }
  if (annCount > 0) metaParts.push(isChinese() ? `${annCount} 条批注` : `${annCount} ${annCount === 1 ? "note" : "notes"}`);
  const metaText = metaParts.join(" · ");

  return (
    <div
      className="folder-main pdf-main"
      role="button"
      title={
        isChinese()
          ? `${displayTitle} · ${badgeLabel} 文件${metaText ? `（${metaText}）` : ""} · 点击名字重命名，双击图标阅读与批注`
          : `${displayTitle} · ${badgeLabel}${metaText ? ` (${metaText})` : ""} · Click the name to rename or double-click to read and annotate`
      }
    >
      <span className={`folder-tile pdf-tile${format === "epub" ? " is-epub" : ""}`}>
        <span className="folder-icon pdf-icon">
          {format === "epub" ? <EpubGlyph /> : <PdfGlyph />}
        </span>
        <span className="pdf-tile-tag" aria-hidden="true">{badgeLabel}</span>
        {annCount > 0 && free && (
          <span
            className="pdf-tile-count"
            title={isChinese() ? `${annCount} 条批注` : `${annCount} annotations`}
          >
            <MessageSquareText size={9} strokeWidth={2.5} />
            <span>{annCount}</span>
          </span>
        )}
      </span>
      <span className={`folder-text${editing ? " is-editing" : ""}`}>
        {editing ? (
          <input
            ref={inputRef}
            className="folder-rename-input"
            type="text"
            value={draft}
            maxLength={PDF_TITLE_MAX}
            spellCheck={false}
            aria-label={tr("Rename file", "重命名文件")}
            title={tr("Enter or click away to save. Esc to cancel.", "回车或点击别处保存，Esc 取消")}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel();
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                commit();
              }
            }}
          />
        ) : (
          <span
            className="folder-label"
            title={tr("Click to rename", "点击重命名")}
            onPointerDown={(event) => {
              if (event.button === 0) pressPosRef.current = { x: event.clientX, y: event.clientY };
            }}
            onClick={(event) => {
              event.stopPropagation();
              const press = pressPosRef.current;
              pressPosRef.current = null;
              if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
              startRename();
            }}
          >
            {displayTitle}
          </span>
        )}
        {!free && metaText && <span className="folder-meta pdf-meta">{metaText}</span>}
      </span>
    </div>
  );
}

/** Four little connection points on the card or column edges; drag one onto another object to link them. */
export function ConnectHandles() {
  return (
    <>
      {CONNECT_SIDES.map(({ side, label }) => (
        <button
          key={side}
          type="button"
          className={`connect-handle is-${side}`}
          data-side={side}
          title={(isChinese() ? `${label}：拖到另一张卡片上松开` : `${label}: Drop on another card`)}
          aria-label={label}
        >
          <span className="connect-handle-dot" />
        </button>
      ))}
    </>
  );
}

function insertNotePlainText(el: HTMLElement, text: string): void {
  const inserted =
    typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
  if (inserted) return;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !el.contains(selection.anchorNode)) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function NoteCardView({ card, columnId }: { card: NoteCard; columnId?: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const focusRequest = useWorkspace(selectFocusRequest);
  const value = noteText(card);

  useEffect(() => {
    if (focusRequest?.cardId === card.id) useWorkspace.getState().clearFocus();
  }, [focusRequest, card.id]);

  // Keep DOM HTML synchronized with stored note text whenever the editor is not focused.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || document.activeElement === el) return;
    const html = noteTextToHtml(value);
    if (el.innerHTML !== html) el.innerHTML = html;
  }, [value]);

  useEffect(() => {
    if (!editing || !bodyRef.current) return;
    bodyRef.current.focus();
    placeCaretAtEnd(bodyRef.current);
  }, [editing]);

  const st = useWorkspace.getState;
  return (
    <div
      ref={bodyRef}
      className="editable card-body note-body is-rich-editable"
      contentEditable={editing}
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-multiline="true"
      aria-label={tr("Note text", "便签正文")}
      data-placeholder={tr("Write something…", "写点什么…")}
      onDoubleClick={() => setEditing(true)}
      onFocus={() => st().beginEdit()}
      onPaste={(event) => {
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        if (!text) return;
        insertNotePlainText(event.currentTarget, text.replace(/\r\n?/g, "\n"));
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.innerHTML = noteTextToHtml(value);
          event.currentTarget.blur();
          return;
        }
        if (event.key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          applyNoteIndent(event.currentTarget, event.shiftKey ? "outdent" : "tab");
          return;
        }
        const mod = event.ctrlKey || event.metaKey;
        if (mod && !event.altKey && event.key.toLowerCase() === "b") {
          event.preventDefault();
          event.stopPropagation();
          if (typeof document.execCommand === "function") {
            document.execCommand("bold");
          }
        }
      }}
      onBlur={(event) => {
        const el = event.currentTarget;
        const finalValue = serializeNoteElement(el);
        if (finalValue !== value) {
          st().updateCard(card.id, columnId, (c) => {
            if (c.type !== "note") return;
            c.title = "";
            c.body = finalValue;
          }, true);
        }
        // Render canonical HTML immediately (converts typed `**bold**` and keeps empty notes `:empty`).
        el.innerHTML = noteTextToHtml(finalValue);
        st().endEdit();
        setEditing(false);
      }}
    />
  );
}

function TodoCardView({ card, columnId }: { card: TodoCard; columnId?: string }) {
  const titleRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const focusRequest = useWorkspace(selectFocusRequest);

  useEffect(() => {
    if (!focusRequest || focusRequest.cardId !== card.id) return;
    if (focusRequest.field === "title" && titleRef.current) {
      titleRef.current.focus();
      placeCaretAtEnd(titleRef.current);
      useWorkspace.getState().clearFocus();
    } else if (focusRequest.field === "item" && focusRequest.itemId) {
      const el = itemRefs.current[focusRequest.itemId];
      if (el) {
        el.focus();
        placeCaretAtEnd(el);
        useWorkspace.getState().clearFocus();
      }
    }
  }, [focusRequest, card.id, card.items]);

  const st = useWorkspace.getState;
  const done = card.items.filter((item) => item.done).length;

  return (
    <>
      <Editable
        ref={titleRef}
        className="card-title todo-title"
        value={card.title}
        placeholder={tr("To-do list", "待办清单")}
        singleLine
        ariaLabel={tr("List title", "待办清单标题")}
        onFocus={() => st().beginEdit()}
        onBlur={() => st().endEdit()}
        onCommit={(value) =>
          st().updateCard(card.id, columnId, (c) => {
            if (c.type === "todo") c.title = value;
          }, true)
        }
        onEnter={() => {
          const first = card.items[0];
          if (first && itemRefs.current[first.id]) {
            itemRefs.current[first.id]?.focus();
            placeCaretAtEnd(itemRefs.current[first.id] as HTMLElement);
          } else {
            st().addTodoItem(card.id, columnId);
          }
        }}
      />
      <div className="todo-list">
        {card.items.map((item, index) => (
          <div key={item.id} className={`todo-row${item.done ? " is-done" : ""}`}>
            <button
              type="button"
              className="todo-check"
              role="checkbox"
              aria-checked={item.done}
              title={item.done ? tr("Mark incomplete", "标记为未完成") : tr("Mark complete", "标记为已完成")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() =>
                st().updateCard(card.id, columnId, (c) => {
                  if (c.type !== "todo") return;
                  const target = c.items.find((it) => it.id === item.id);
                  if (target) target.done = !target.done;
                })
              }
            >
              {item.done && <Check size={12} strokeWidth={3.2} />}
            </button>
            <Editable
              ref={(el) => {
                itemRefs.current[item.id] = el;
              }}
              className="todo-text"
              value={item.text}
              placeholder={tr("To-do item", "待办事项")}
              singleLine
              ariaLabel={tr("To-do item", "待办事项")}
              onFocus={() => st().beginEdit()}
              onBlur={() => st().endEdit()}
              onCommit={(value) =>
                st().updateCard(card.id, columnId, (c) => {
                  if (c.type !== "todo") return;
                  const target = c.items.find((it) => it.id === item.id);
                  if (target) target.text = value;
                }, true)
              }
              onEnter={() => {
                itemRefs.current[item.id]?.blur();
                st().addTodoItem(card.id, columnId, item.id);
              }}
            />
            <button
              type="button"
              className="todo-remove"
              title={tr("Delete item", "删除这一项")}
              aria-label={tr("Delete item", "删除这一项")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() =>
                st().updateCard(card.id, columnId, (c) => {
                  if (c.type !== "todo") return;
                  if (c.items.length <= 1) {
                    c.items = c.items.map((it) => (it.id === item.id ? { ...it, text: "", done: false } : it));
                  } else {
                    c.items = c.items.filter((it) => it.id !== item.id);
                  }
                })
              }
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="todo-footer">
        <button
          type="button"
          className="todo-add"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => st().addTodoItem(card.id, columnId)}
        >
          <Plus size={14} />
          <span>{tr("Add item", "添加一项")}</span>
        </button>
        {card.items.length > 0 && (
          <div className="todo-progress-wrap">
            <span className="todo-progress-track" aria-hidden="true">
              <span
                className="todo-progress-fill"
                style={{ width: `${Math.round((done / card.items.length) * 100)}%` }}
              />
            </span>
            <span className="todo-progress">{done} / {card.items.length}</span>
          </div>
        )}
      </div>
    </>
  );
}

function LinkCardView({ card, columnId }: { card: LinkCard; columnId?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [urlValue, setUrlValue] = useState(card.url);
  const [invalid, setInvalid] = useState(false);
  const [src, setSrc] = useState<string | null>(() => (card.asset ? assetCache.get(card.asset) ?? null : null));
  const [failed, setFailed] = useState(false);
  const pressPosRef = useRef<{ x: number; y: number } | null>(null);
  const focusRequest = useWorkspace(selectFocusRequest);
  const st = useWorkspace.getState;

  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setUrlValue(card.url);
      setInvalid(false);
    }
  }, [card.url]);

  useEffect(() => {
    if (!focusRequest || focusRequest.cardId !== card.id) return;
    if ((focusRequest.field === "url" || focusRequest.field === "title") && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
      useWorkspace.getState().clearFocus();
    }
  }, [focusRequest, card.id]);

  useEffect(() => {
    let cancelled = false;
    if (!card.asset) {
      setSrc(null);
      setFailed(false);
      return;
    }
    const cached = assetCache.get(card.asset);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setSrc(null);
    setFailed(false);
    void window.mila?.assets.read(card.asset).then((url) => {
      if (cancelled) return;
      if (url) {
        assetCache.set(card.asset!, url);
        setSrc(url);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [card.asset]);

  const commitUrl = (): void => {
    const raw = urlValue.trim();
    if (!raw) {
      setInvalid(false);
      st().updateCard(card.id, columnId, (c) => {
        if (c.type === "link") c.url = "";
      }, true);
      return;
    }
    const normalized = normalizeUrl(raw);
    if (!normalized) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setUrlValue(normalized);
    st().updateCard(card.id, columnId, (c) => {
      if (c.type !== "link") return;
      c.url = normalized;
      if (!c.title.trim()) c.title = urlDomain(normalized);
    }, true);
  };

  const normalizedUrl = normalizeUrl(urlValue || card.url);

  const openLink = (): void => {
    if (!normalizedUrl) {
      setInvalid(Boolean((urlValue || card.url).trim()));
      inputRef.current?.focus();
      st().showToast(tr("Paste a valid URL first", "先粘贴一个有效的链接，再打开"));
      return;
    }
    void window.mila?.shell.openExternal(normalizedUrl);
  };

  const chooseCover = (): void => {
    void st().chooseImageForCard(card.id, columnId);
  };

  return (
    <>
      <div
        className={`link-cover${failed ? " is-broken" : ""}${!card.asset ? " is-empty" : ""}${normalizedUrl ? " has-url" : ""}`}
        onPointerDown={(event) => {
          if (!card.asset || failed) {
            event.stopPropagation();
          } else if (event.button === 0) {
            pressPosRef.current = { x: event.clientX, y: event.clientY };
          }
        }}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          if (!card.asset || failed) {
            chooseCover();
            return;
          }
          const press = pressPosRef.current;
          pressPosRef.current = null;
          if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
          if (normalizedUrl) openLink();
          else inputRef.current?.focus();
        }}
        title={
          !card.asset
            ? tr("Click to choose a cover or drop an image here", "点击选择一张自定义图片（也可直接拖入图片）")
            : failed
              ? tr("Image missing. Click to replace it.", "图片找不到，点击重新选择")
              : normalizedUrl
                ? tr("Click to open the link or drag to move the card", "点击直接打开链接 · 按住拖动卡片")
                : tr("Paste a URL below to open it from this image", "粘贴下方网址后，点击图片即可直达链接")
        }
      >
        {src && !failed ? (
          <>
            <img src={src} alt={card.description || tr("Link cover", "链接封面")} draggable={false} onError={() => setFailed(true)} />
            <button
              type="button"
              className="link-cover-change"
              title={tr("Replace image", "更换图片")}
              aria-label={tr("Replace image", "更换图片")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                chooseCover();
              }}
            >
              <ImageIcon size={13} />
            </button>
            {normalizedUrl && (
              <span className="link-cover-open-pill" aria-hidden="true">
                <ExternalLink size={11} />
                <span>{tr("Open", "打开")}</span>
              </span>
            )}
          </>
        ) : (
          <div className="link-cover-empty">
            <ImagePlus size={20} strokeWidth={1.65} />
            <span>{failed ? tr("Image missing. Click to replace it.", "图片找不到，点击重新选择") : tr("Click or drop an image", "点击或拖入图片")}</span>
          </div>
        )}
      </div>

      <div className={`link-row${invalid ? " is-invalid" : ""}${normalizedUrl ? " has-url" : ""}`}>
        <Link2 size={13} className="link-row-icon" />
        <input
          ref={inputRef}
          className="link-input"
          type="text"
          placeholder={tr("Paste a URL and press Enter", "粘贴网址，回车确认")}
          spellCheck={false}
          autoComplete="off"
          aria-label={tr("URL", "链接地址")}
          value={urlValue}
          onPointerDown={(event) => event.stopPropagation()}
          onFocus={() => st().beginEdit()}
          onChange={(event) => {
            setUrlValue(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setUrlValue(card.url);
              setInvalid(false);
              event.currentTarget.blur();
            }
          }}
          onBlur={() => {
            commitUrl();
            st().endEdit();
          }}
        />
        <button
          type="button"
          className="link-open"
          title={tr("Open link", "打开链接")}
          aria-label={tr("Open link", "打开链接")}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={openLink}
        >
          <ExternalLink size={14} />
        </button>
      </div>

      <Editable
        className="card-body link-desc"
        value={card.description}
        placeholder={tr("Add a description…", "配一句说明…")}
        ariaLabel={tr("Link description", "链接说明")}
        onFocus={() => st().beginEdit()}
        onBlur={() => st().endEdit()}
        onCommit={(value) =>
          st().updateCard(card.id, columnId, (c) => {
            if (c.type === "link") c.description = value;
          }, true)
        }
      />
    </>
  );
}

function ImageCardView({ card, columnId }: { card: ImageCard; columnId?: string }) {
  const [src, setSrc] = useState<string | null>(() => (card.asset ? assetCache.get(card.asset) ?? null : null));
  const [failed, setFailed] = useState(false);
  const [captionActive, setCaptionActive] = useState(false);
  const captionRef = useRef<HTMLDivElement>(null);
  const focusRequest = useWorkspace(selectFocusRequest);
  const st = useWorkspace.getState;

  useEffect(() => {
    let cancelled = false;
    if (!card.asset) {
      setSrc(null);
      setFailed(false);
      return;
    }
    const cached = assetCache.get(card.asset);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setSrc(null);
    setFailed(false);
    void window.mila?.assets.read(card.asset).then((url) => {
      if (cancelled) return;
      if (url) {
        assetCache.set(card.asset, url);
        setSrc(url);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [card.asset]);

  useEffect(() => {
    if (!focusRequest || focusRequest.cardId !== card.id || focusRequest.field !== "caption") return;
    if (!captionActive) {
      setCaptionActive(true);
      return;
    }
    if (captionRef.current) {
      captionRef.current.focus();
      placeCaretAtEnd(captionRef.current);
      useWorkspace.getState().clearFocus();
    }
  }, [focusRequest, card.id, captionActive]);

  const choose = (): void => {
    void st().chooseImageForCard(card.id, columnId);
  };

  const hasCaption = Boolean(card.caption.trim());
  const showCaption = hasCaption || captionActive;

  return (
    <>
      <div
        className={`image-wrap${failed ? " is-broken" : ""}${!card.asset ? " is-empty" : ""}${!showCaption ? " no-caption" : ""}`}
        onPointerDown={(event) => {
          // Only the empty/broken placeholder blocks card dragging (so clicking it can pick an image).
          // A real image stays draggable: press and hold anywhere on it to move the card.
          if (!card.asset || failed) event.stopPropagation();
        }}
        onClick={() => {
          if (!card.asset || failed) choose();
        }}
        title={card.asset ? card.caption || tr("Drag to move. Right-click to add a caption.", "图片 · 按住即可拖动卡片 · 右键可添加说明") : tr("Click to choose an image", "点击选择图片")}
      >
        {src && !failed ? (
          <img src={src} alt={card.caption || tr("Image", "图片")} draggable={false} onError={() => setFailed(true)} />
        ) : (
          <div className="image-empty">
            <span className="image-empty-icon">
              <ImageIcon size={26} strokeWidth={1.6} />
            </span>
            <span>{failed ? tr("Image missing. Click to replace it.", "图片找不到，点击重新选择") : tr("Choose an image", "点击选择一张图片")}</span>
          </div>
        )}
      </div>
      {showCaption && (
        <Editable
          ref={captionRef}
          className="card-body image-caption"
          value={card.caption}
          placeholder={tr("Add a caption…", "写一句图片说明…")}
          ariaLabel={tr("Image caption", "图片说明")}
          onFocus={() => st().beginEdit()}
          onBlur={() => {
            st().endEdit();
            const text = (captionRef.current?.textContent ?? "").trim();
            if (!text) setCaptionActive(false);
          }}
          onCommit={(value) => {
            const cleaned = value.trim() ? value : "";
            st().updateCard(card.id, columnId, (c) => {
              if (c.type === "image") c.caption = cleaned;
            }, true);
            if (!cleaned) setCaptionActive(false);
          }}
        />
      )}
    </>
  );
}

export function CardView({ card, columnId, free }: CardViewProps) {
  void free;
  const handleDoubleClick = (event: ReactMouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (card.type === "doc") {
      // There is no 「打开」 button on the card: double-clicking anywhere on it (title or body) opens the
      // note page. A single click on the title still edits the title inline.
      if (target?.closest("input, textarea, button")) return;
      event.preventDefault();
      event.stopPropagation();
      useWorkspace.getState().openDoc(card.id);
      return;
    }
    if (card.type === "pdf") {
      if (target?.closest(".folder-label, .folder-rename-input, .folder-text")) return;
      event.preventDefault();
      event.stopPropagation();
      useWorkspace.getState().openPdf(card.id);
      return;
    }
    if (card.type !== "folder") return;
    // Double-clicking the name is for selecting text while renaming, not for entering the folder.
    if (target?.closest(".folder-label, .folder-rename-input, .folder-text")) return;
    event.preventDefault();
    event.stopPropagation();
    useWorkspace.getState().enterFolder(card.id);
  };

  const isTileCard = card.type === "folder" || card.type === "pdf";
  const isEpub = card.type === "pdf" && fileFormatOf(card) === "epub";

  return (
    <article
      className={`card card-${card.type} bg-${card.color}${isTileCard ? " folder-card" : ""}${card.type === "pdf" ? " pdf-card" : ""}${isEpub ? " is-epub" : ""}`}
      data-card-id={card.id}
      data-card-type={card.type}
      onDoubleClick={handleDoubleClick}
    >

      <div className="card-content">
        {card.type === "note" && <NoteCardView card={card} columnId={columnId} />}
        {card.type === "calendar" && <CalendarCardView card={card} columnId={columnId} />}
        {card.type === "todo" && <TodoCardView card={card} columnId={columnId} />}
        {card.type === "link" && <LinkCardView card={card} columnId={columnId} />}
        {card.type === "image" && <ImageCardView card={card} columnId={columnId} />}
        {card.type === "folder" && <FolderCardView card={card} columnId={columnId} />}
        {card.type === "doc" && <DocCardView card={card} columnId={columnId} />}
        {card.type === "pdf" && <PdfCardView card={card} columnId={columnId} free={free} />}
      </div>
    </article>
  );
}

export { FOLDER_SIZE, uid };
