import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check, ExternalLink, FileText, Image as ImageIcon, ImagePlus, Link2, Plus, X } from "lucide-react";
import type { Card, ConnectorSide, DocCard, FolderCard, ImageCard, LinkCard, NoteCard, TodoCard } from "../types";
import { normalizeUrl, uid, urlDomain, FOLDER_SIZE } from "../lib/model";
import { docExcerpt } from "../lib/markdown";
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
  { side: "top", label: "从顶部拖出连线" },
  { side: "right", label: "从右侧拖出连线" },
  { side: "bottom", label: "从底部拖出连线" },
  { side: "left", label: "从左侧拖出连线" },
];

const FOLDER_TITLE_MAX = 32;

function FolderCardView({ card, columnId }: { card: FolderCard; columnId?: string }) {
  const custom = Boolean(!card.iconAsset && card.icon && card.icon !== "folder");
  const displayTitle = card.title || "新建文件夹";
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
      title={`${displayTitle} · ${folderIconLabel(card.icon, Boolean(card.iconAsset))} · 点击名字重命名，双击图标进入`}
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
            aria-label="重命名文件夹"
            title="回车或点击别处保存，Esc 取消"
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
            title="点击重命名"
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
          <span>笔记</span>
        </span>
        <span className="doc-open-hint" aria-hidden="true">双击打开</span>
      </div>
      <Editable
        ref={titleRef}
        className="card-title doc-title"
        value={card.title}
        placeholder="未命名笔记"
        singleLine
        ariaLabel="笔记标题"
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
          title={`${label}：拖到另一张卡片上松开`}
          aria-label={label}
        >
          <span className="connect-handle-dot" />
        </button>
      ))}
    </>
  );
}

function NoteCardView({ card, columnId }: { card: NoteCard; columnId?: string }) {
  const titleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusRequest = useWorkspace(selectFocusRequest);

  useEffect(() => {
    if (!focusRequest || focusRequest.cardId !== card.id) return;
    if (focusRequest.field === "title" && titleRef.current) {
      titleRef.current.focus();
      placeCaretAtEnd(titleRef.current);
      useWorkspace.getState().clearFocus();
    } else if (focusRequest.field === "body" && bodyRef.current) {
      bodyRef.current.focus();
      placeCaretAtEnd(bodyRef.current);
      useWorkspace.getState().clearFocus();
    }
  }, [focusRequest, card.id]);

  const st = useWorkspace.getState;
  return (
    <>
      <Editable
        ref={titleRef}
        className="card-title note-title"
        value={card.title}
        placeholder="便签标题"
        singleLine
        ariaLabel="便签标题"
        onFocus={() => st().beginEdit()}
        onBlur={() => st().endEdit()}
        onCommit={(value) =>
          st().updateCard(card.id, columnId, (c) => {
            if (c.type === "note") c.title = value;
          }, true)
        }
        onEnter={() => {
          const body = bodyRef.current;
          if (body) {
            body.focus();
            placeCaretAtEnd(body);
          }
        }}
      />
      <Editable
        ref={bodyRef}
        className="card-body note-body"
        value={card.body}
        placeholder="写点什么…"
        ariaLabel="便签正文"
        onFocus={() => st().beginEdit()}
        onBlur={() => st().endEdit()}
        onCommit={(value) =>
          st().updateCard(card.id, columnId, (c) => {
            if (c.type === "note") c.body = value;
          }, true)
        }
      />
    </>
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
        placeholder="待办清单"
        singleLine
        ariaLabel="待办清单标题"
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
              title={item.done ? "标记为未完成" : "标记为已完成"}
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
              placeholder="待办事项"
              singleLine
              ariaLabel="待办事项"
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
              title="删除这一项"
              aria-label="删除这一项"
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
          <span>添加一项</span>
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
      st().showToast("先粘贴一个有效的链接，再打开");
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
            ? "点击选择一张自定义图片（也可直接拖入图片）"
            : failed
              ? "图片找不到，点击重新选择"
              : normalizedUrl
                ? "点击直接打开链接 · 按住拖动卡片"
                : "粘贴下方网址后，点击图片即可直达链接"
        }
      >
        {src && !failed ? (
          <>
            <img src={src} alt={card.description || "链接封面"} draggable={false} onError={() => setFailed(true)} />
            <button
              type="button"
              className="link-cover-change"
              title="更换图片"
              aria-label="更换图片"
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
                <span>打开</span>
              </span>
            )}
          </>
        ) : (
          <div className="link-cover-empty">
            <ImagePlus size={20} strokeWidth={1.65} />
            <span>{failed ? "图片找不到，点击重新选择" : "点击或拖入图片"}</span>
          </div>
        )}
      </div>

      <div className={`link-row${invalid ? " is-invalid" : ""}${normalizedUrl ? " has-url" : ""}`}>
        <Link2 size={13} className="link-row-icon" />
        <input
          ref={inputRef}
          className="link-input"
          type="text"
          placeholder="粘贴网址，回车确认"
          spellCheck={false}
          autoComplete="off"
          aria-label="链接地址"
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
          title="打开链接"
          aria-label="打开链接"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={openLink}
        >
          <ExternalLink size={14} />
        </button>
      </div>

      <Editable
        className="card-body link-desc"
        value={card.description}
        placeholder="配一句说明…"
        ariaLabel="链接说明"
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
        title={card.asset ? card.caption || "图片 · 按住即可拖动卡片 · 右键可添加说明" : "点击选择图片"}
      >
        {src && !failed ? (
          <img src={src} alt={card.caption || "图片"} draggable={false} onError={() => setFailed(true)} />
        ) : (
          <div className="image-empty">
            <span className="image-empty-icon">
              <ImageIcon size={26} strokeWidth={1.6} />
            </span>
            <span>{failed ? "图片找不到，点击重新选择" : "点击选择一张图片"}</span>
          </div>
        )}
      </div>
      {showCaption && (
        <Editable
          ref={captionRef}
          className="card-body image-caption"
          value={card.caption}
          placeholder="写一句图片说明…"
          ariaLabel="图片说明"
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
    if (card.type !== "folder") return;
    // Double-clicking the name is for selecting text while renaming, not for entering the folder.
    if (target?.closest(".folder-label, .folder-rename-input, .folder-text")) return;
    event.preventDefault();
    event.stopPropagation();
    useWorkspace.getState().enterFolder(card.id);
  };

  return (
    <article
      className={`card card-${card.type} bg-${card.color}${card.type === "folder" ? " folder-card" : ""}`}
      data-card-id={card.id}
      data-card-type={card.type}
      onDoubleClick={handleDoubleClick}
    >
      <ConnectHandles />
      {card.type === "note" && <NoteCardView card={card} columnId={columnId} />}
      {card.type === "calendar" && <CalendarCardView card={card} columnId={columnId} />}
      {card.type === "todo" && <TodoCardView card={card} columnId={columnId} />}
      {card.type === "link" && <LinkCardView card={card} columnId={columnId} />}
      {card.type === "image" && <ImageCardView card={card} columnId={columnId} />}
      {card.type === "folder" && <FolderCardView card={card} columnId={columnId} />}
      {card.type === "doc" && <DocCardView card={card} columnId={columnId} />}
    </article>
  );
}

export { FOLDER_SIZE, uid };
