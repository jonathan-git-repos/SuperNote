import { tr, isChinese } from "../lib/i18n";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowLeftRight,
  BookOpen,
  Columns2,
  Copy,
  ExternalLink,
  FileText,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Rows2,
  Shapes,
  Trash2,
  X,
} from "lucide-react";
import {
  CARD_COLORS,
  COLUMN_TONES,
  CONNECTOR_COLOR_OPTIONS,
  type Card,
  type CardColor,
  type Column,
  type ColumnTone,
  type Connector,
  type FolderIconId,
} from "../types";
import { clamp, findCardInBoard, findItemLocation, normalizeUrl } from "../lib/model";
import { fileFormatOf, listSiblingDocs } from "../lib/pdf";
import { selectCurrentBoard, useWorkspace } from "../store/useWorkspace";
import { Canvas, type ToolSnap } from "./Canvas";
import { DocPage } from "./DocPage";
import { PdfPage } from "./PdfPage";
import { EpubPage } from "./EpubPage";
import { ConnectorStyleControls, ContextMenu, FolderIconDialog, RenameDialog, type MenuItemDef } from "./Overlays";
import { Toolbar } from "./Toolbar";
import { folderIconLabel } from "./FolderIcon";

const SPLIT_RATIO_KEY = "supernote:splitRatio:v1";

function loadSplitRatio(): number {
  try {
    const raw = Number(window.localStorage.getItem(SPLIT_RATIO_KEY));
    return Number.isFinite(raw) ? clamp(raw, 26, 74) : 52;
  } catch {
    return 52;
  }
}

type MenuState =
  | { kind: "card"; x: number; y: number; cardId: string; columnId?: string }
  | { kind: "multi"; x: number; y: number }
  | { kind: "column"; x: number; y: number; columnId: string }
  | { kind: "connector"; x: number; y: number; connectorId: string };

export function BoardView() {
  const toolSnap = useRef<ToolSnap | null>(null);
  const splitShellRef = useRef<HTMLDivElement>(null);
  const board = useWorkspace(selectCurrentBoard);
  const openDocId = useWorkspace((s) => s.openDocId);
  const openPdfId = useWorkspace((s) => s.openPdfId);
  const selection = useWorkspace((s) => s.selection);
  const selectedCardIds = useWorkspace((s) => s.selectedCardIds);
  const selectedColumnIds = useWorkspace((s) => s.selectedColumnIds);
  const selectedConnectorIds = useWorkspace((s) => s.selectedConnectorIds);
  const multiCount = selectedCardIds.length + selectedColumnIds.length;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renameFolder, setRenameFolder] = useState<{ cardId: string; columnId?: string; initial: string; kind: "folder" | "pdf" } | null>(null);
  const [splitRatio, setSplitRatio] = useState<number>(() => loadSplitRatio());
  const [resizingSplit, setResizingSplit] = useState(false);
  const [iconFolder, setIconFolder] = useState<{
    cardId: string;
    columnId?: string;
    initial?: FolderIconId;
    initialAsset?: string;
  } | null>(null);
  const st = useWorkspace.getState;

  const openCardMenu = (event: ReactMouseEvent, card: Card, columnId?: string): void => {
    event.preventDefault();
    event.stopPropagation();
    const curState = st();
    const total = curState.selectedCardIds.length + curState.selectedColumnIds.length;
    if (!columnId && total > 1 && curState.selectedCardIds.includes(card.id)) {
      setMenu({
        kind: "multi",
        x: event.clientX || window.innerWidth / 2,
        y: event.clientY || window.innerHeight / 2,
      });
      return;
    }
    st().select({ kind: "card", id: card.id, ...(columnId ? { columnId } : {}) });
    setMenu({
      kind: "card",
      x: event.clientX || window.innerWidth / 2,
      y: event.clientY || window.innerHeight / 2,
      cardId: card.id,
      columnId,
    });
  };

  const openColumnMenu = (event: ReactMouseEvent, column: Column): void => {
    event.preventDefault();
    event.stopPropagation();
    const curState = st();
    const total = curState.selectedCardIds.length + curState.selectedColumnIds.length;
    if (total > 1 && curState.selectedColumnIds.includes(column.id)) {
      setMenu({
        kind: "multi",
        x: event.clientX || window.innerWidth / 2,
        y: event.clientY || window.innerHeight / 2,
      });
      return;
    }
    st().select({ kind: "column", id: column.id });
    setMenu({
      kind: "column",
      x: event.clientX || window.innerWidth / 2,
      y: event.clientY || window.innerHeight / 2,
      columnId: column.id,
    });
  };

  const openConnectorMenu = (event: ReactMouseEvent, connector: Connector): void => {
    event.preventDefault();
    event.stopPropagation();
    st().select({ kind: "connector", id: connector.id });
    setMenu({
      kind: "connector",
      x: event.clientX || window.innerWidth / 2,
      y: event.clientY || window.innerHeight / 2,
      connectorId: connector.id,
    });
  };

  const menuCard =
    menu?.kind === "card" && board ? findCardInBoard(board, menu.cardId) : null;
  const menuColumn =
    menu?.kind === "column" && board ? board.columns.find((c) => c.id === menu.columnId) ?? null : null;
  const menuConnector =
    menu?.kind === "connector" && board
      ? (board.connectors ?? []).find((c) => c.id === menu.connectorId) ?? null
      : null;

  const openDocLoc = board && openDocId ? findItemLocation(board, openDocId) : null;
  const openDocCard = openDocLoc && openDocLoc.card.type === "doc" ? openDocLoc.card : null;
  const openDocColumnId = openDocLoc?.column?.id;

  const openPdfLoc = board && openPdfId ? findItemLocation(board, openPdfId) : null;
  const openPdfCard = openPdfLoc && openPdfLoc.card.type === "pdf" ? openPdfLoc.card : null;
  const openPdfColumnId = openPdfLoc?.column?.id;

  const selectedCard =
    selection?.kind === "card" && board ? findCardInBoard(board, selection.id) : null;
  const selectedColumn =
    selection?.kind === "column" && board ? board.columns.find((c) => c.id === selection.id) ?? null : null;
  const selectedConnector =
    selection?.kind === "connector" && board
      ? (board.connectors ?? []).find((c) => c.id === selection.id) ?? null
      : null;
  const hasMobileSelection =
    !openDocCard &&
    !openPdfCard &&
    !menu &&
    Boolean(selectedCard || selectedColumn || selectedConnector || multiCount > 1 || selectedConnectorIds.length > 0);

  const openSelectedContextMenu = (): void => {
    const cx = Math.round(window.innerWidth / 2);
    const cy = Math.round(window.innerHeight / 2);
    if (multiCount > 1) {
      setMenu({ kind: "multi", x: cx, y: cy });
    } else if (selection?.kind === "card" && selectedCard) {
      setMenu({ kind: "card", x: cx, y: cy, cardId: selectedCard.id, columnId: selection.columnId });
    } else if (selection?.kind === "column" && selectedColumn) {
      setMenu({ kind: "column", x: cx, y: cy, columnId: selectedColumn.id });
    } else if (selection?.kind === "connector" && selectedConnector) {
      setMenu({ kind: "connector", x: cx, y: cy, connectorId: selectedConnector.id });
    }
  };

  const openSelectedPrimary = (): void => {
    if (!selectedCard) return;
    if (selectedCard.type === "doc") {
      st().openDoc(selectedCard.id);
    } else if (selectedCard.type === "pdf") {
      st().openPdf(selectedCard.id);
    } else if (selectedCard.type === "folder") {
      st().enterFolder(selectedCard.id);
    } else if (selectedCard.type === "link") {
      const normalized = normalizeUrl(selectedCard.url);
      if (normalized) void window.mila?.shell.openExternal(normalized);
      else st().showToast(tr("Add a valid URL first", "这张卡片还没有有效的链接"));
    }
  };

  useEffect(() => {
    if (openDocId || openPdfId) setMenu(null);
  }, [openDocId, openPdfId]);

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const shell = splitShellRef.current;
    if (!shell) return;
    event.preventDefault();
    const box = shell.getBoundingClientRect();
    setResizingSplit(true);
    let latest = splitRatio;

    const onMove = (ev: PointerEvent): void => {
      const pct = clamp(((ev.clientX - box.left) / Math.max(1, box.width)) * 100, 26, 74);
      latest = Math.round(pct * 10) / 10;
      setSplitRatio(latest);
    };
    const onUp = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizingSplit(false);
      try {
        window.localStorage.setItem(SPLIT_RATIO_KEY, String(latest));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const renderCardMenu = (card: Card, columnId?: string) => {
    const isFolder = card.type === "folder";
    const isPdf = card.type === "pdf";
    const items: MenuItemDef[] = [];
    if (card.type === "doc") {
      items.push({
        label: tr("Open document", "打开笔记页面"),
        icon: <FileText size={15} />,
        onClick: () => st().openDoc(card.id),
      });
    }
    if (card.type === "pdf") {
      items.push({
        label: tr("Open file", "打开文件"),
        icon: <BookOpen size={15} />,
        onClick: () => st().openPdf(card.id),
      });
      items.push({
        label: tr("Open with split document", "分栏打开与笔记"),
        icon: <Columns2 size={15} />,
        onClick: () => {
          const siblingDocs = board ? listSiblingDocs(board) : [];
          if (siblingDocs.length > 0) {
            st().openPdf(card.id, { docId: siblingDocs[0].card.id });
          } else {
            st().openPdf(card.id);
            st().createSplitDoc();
          }
        },
      });
      items.push({
        label: tr("Rename file…", "重命名文件…"),
        icon: <Pencil size={15} />,
        onClick: () => setRenameFolder({ cardId: card.id, columnId, initial: card.title, kind: "pdf" }),
      });
      items.push({
        label: tr("Replace file…", "替换文件…"),
        icon: <FileUp size={15} />,
        onClick: () => void st().choosePdfForCard(card.id, columnId),
      });
      if (card.asset && window.mila?.assets.openExternal) {
        items.push({
          label: tr("Open in system viewer", "用系统默认程序打开"),
          icon: <ExternalLink size={15} />,
          onClick: () => void window.mila?.assets.openExternal?.(card.asset),
        });
      }
    }
    if (card.type === "folder") {
      items.push({
        label: tr("Open board", "打开文件夹画板"),
        icon: <FolderOpen size={15} />,
        onClick: () => st().enterFolder(card.id),
      });
      items.push({
        label: tr("Rename board…", "重命名文件夹…"),
        icon: <Pencil size={15} />,
        onClick: () => setRenameFolder({ cardId: card.id, columnId, initial: card.title, kind: "folder" }),
      });
      items.push({
        label: tr("Change icon…", "更换图标…"),
        icon: <Shapes size={15} />,
        onClick: () => setIconFolder({ cardId: card.id, columnId, initial: card.icon, initialAsset: card.iconAsset }),
      });
    }
    if (card.type === "link") {
      items.push({
        label: tr("Open link", "打开链接"),
        icon: <ExternalLink size={15} />,
        onClick: () => {
          const normalized = normalizeUrl(card.url);
          if (normalized) void window.mila?.shell.openExternal(normalized);
          else st().showToast(tr("Add a valid URL first", "这张卡片还没有有效的链接"));
        },
      });
      items.push({
        label: card.asset ? tr("Replace image…", "更换图片…") : tr("Add image…", "添加图片…"),
        icon: <ImageIcon size={15} />,
        onClick: () => void st().chooseImageForCard(card.id, columnId),
      });
      if (card.asset) {
        items.push({
          label: tr("Remove image", "移除图片"),
          icon: <Trash2 size={15} />,
          onClick: () =>
            st().updateCard(card.id, columnId, (c) => {
              if (c.type === "link") delete c.asset;
            }),
        });
      }
    }
    if (card.type === "image") {
      const hasCaption = Boolean(card.caption.trim());
      items.push({
        label: hasCaption ? tr("Edit caption", "编辑说明 (Caption)") : tr("Add caption", "添加说明 (Caption)"),
        icon: <Pencil size={15} />,
        onClick: () => st().requestFocus(card.id, "caption"),
      });
      if (hasCaption) {
        items.push({
          label: tr("Remove caption", "移除说明"),
          icon: <Trash2 size={15} />,
          onClick: () =>
            st().updateCard(card.id, columnId, (c) => {
              if (c.type === "image") c.caption = "";
            }),
        });
      }
      items.push({
        label: tr("Replace image…", "更换图片…"),
        icon: <ImageIcon size={15} />,
        onClick: () => void st().chooseImageForCard(card.id, columnId),
      });
    }
    items.push({
      label: isFolder ? tr("Duplicate board", "复制文件夹") : isPdf ? tr("Duplicate file", "复制文件") : tr("Duplicate card", "复制卡片"),
      icon: <Copy size={15} />,
      onClick: () => st().duplicateCard(card.id, columnId),
    });
    items.push({
      label: isFolder ? tr("Delete board", "删除文件夹") : isPdf ? tr("Delete file", "删除文件") : tr("Delete card", "删除卡片"),
      icon: <Trash2 size={15} />,
      danger: true,
      onClick: () => {
        st().select({ kind: "card", id: card.id, ...(columnId ? { columnId } : {}) });
        st().deleteSelection();
      },
    });
    return (
      <ContextMenu
        x={menu?.x ?? 0}
        y={menu?.y ?? 0}
        colorGroup={{
          title: isFolder ? tr("Board color", "文件夹颜色") : isPdf ? tr("File tile color", "文件图标颜色") : tr("Card color", "卡片颜色"),
          options: CARD_COLORS,
          current: card.color,
          onPick: (id) =>
            st().updateCard(card.id, columnId, (c) => {
              c.color = id as CardColor;
            }),
        }}
        items={items}
        onClose={() => setMenu(null)}
      />
    );
  };

  return (
    <div className={`board-view${hasMobileSelection ? " has-mobile-selection" : ""}`}>
      <Toolbar toolSnap={toolSnap} />
      <Canvas toolSnap={toolSnap} onCardMenu={openCardMenu} onColumnMenu={openColumnMenu} onConnectorMenu={openConnectorMenu} />

      {hasMobileSelection && (
        <div className="mobile-selection-bar" role="toolbar" aria-label={tr("Selected item actions", "选中对象操作")}>
          {selectedCard && (selectedCard.type === "doc" || selectedCard.type === "pdf" || selectedCard.type === "folder" || selectedCard.type === "link") && (
            <button type="button" className="mobile-sel-btn is-primary" onClick={openSelectedPrimary}>
              {selectedCard.type === "folder" ? <FolderOpen size={15} /> : selectedCard.type === "pdf" ? <BookOpen size={15} /> : selectedCard.type === "link" ? <ExternalLink size={15} /> : <FileText size={15} />}
              <span>{tr("Open", "打开")}</span>
            </button>
          )}
          <button type="button" className="mobile-sel-btn" onClick={openSelectedContextMenu}>
            <MoreHorizontal size={15} />
            <span>{tr("Options", "更多")}</span>
          </button>
          {selectedCard && (
            <button type="button" className="mobile-sel-btn" onClick={() => st().duplicateCard(selectedCard.id, selection?.kind === "card" ? selection.columnId : undefined)}>
              <Copy size={15} />
              <span>{tr("Copy", "复制")}</span>
            </button>
          )}
          <button type="button" className="mobile-sel-btn is-danger" onClick={() => st().deleteSelection()}>
            <Trash2 size={15} />
            <span>{tr("Delete", "删除")}</span>
          </button>
          <button
            type="button"
            className="mobile-sel-btn is-close"
            aria-label={tr("Clear selection", "取消选中")}
            onClick={() => st().clearSelection()}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {menu?.kind === "card" && menuCard && renderCardMenu(menuCard, menu.columnId)}

      {menu?.kind === "multi" && multiCount > 1 && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          colorGroup={{
            title: (isChinese() ? `批量配色（${multiCount} 项）` : `Color selection (${multiCount})`),
            options: CARD_COLORS,
            current: "",
            onPick: (id) => st().batchSetColor(id as CardColor),
          }}
          onClose={() => setMenu(null)}
          items={[
            {
              label: tr("Arrange in a row", "并排等距排列（横向）"),
              icon: <Columns2 size={15} />,
              onClick: () => window.dispatchEvent(new CustomEvent("mila:arrange", { detail: "row" })),
            },
            {
              label: tr("Arrange in a column", "并列等距排列（纵向）"),
              icon: <Rows2 size={15} />,
              onClick: () => window.dispatchEvent(new CustomEvent("mila:arrange", { detail: "column" })),
            },
            {
              label: tr("Arrange in a grid", "网格整齐排列"),
              icon: <LayoutGrid size={15} />,
              onClick: () => window.dispatchEvent(new CustomEvent("mila:arrange", { detail: "grid" })),
            },
            {
              label: (isChinese() ? `批量复制 ${multiCount} 项` : `Duplicate selection (${multiCount})`),
              icon: <Copy size={15} />,
              onClick: () => st().batchDuplicate(),
            },
            {
              label: (isChinese() ? `删除选中的 ${multiCount} 项` : `Delete selection (${multiCount})`),
              icon: <Trash2 size={15} />,
              danger: true,
              onClick: () => st().deleteSelection(),
            },
          ]}
        />
      )}

      {menu?.kind === "connector" && menuConnector && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          className="connector-menu"
          colorGroup={{
            title: tr("Line color", "线条颜色"),
            options: CONNECTOR_COLOR_OPTIONS,
            current: menuConnector.color ?? "default",
            keepOpen: true,
            onPick: (id) => st().updateConnector(menuConnector.id, { color: id === "default" ? null : id }),
          }}
          extra={
            <ConnectorStyleControls
              width={menuConnector.width}
              lineStyle={menuConnector.lineStyle}
              onChange={(patch) => st().updateConnector(menuConnector.id, patch)}
            />
          }
          items={[
            {
              label: tr("Reverse direction", "反向连线"),
              icon: <ArrowLeftRight size={15} />,
              onClick: () => st().reverseConnector(menuConnector.id),
            },
            {
              label: tr("Delete line", "删除连线"),
              icon: <Trash2 size={15} />,
              danger: true,
              onClick: () => {
                st().select({ kind: "connector", id: menuConnector.id });
                st().deleteSelection();
              },
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}

      {menu?.kind === "column" && menuColumn && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          colorGroup={{
            title: tr("Column color", "分组色调"),
            options: COLUMN_TONES,
            current: menuColumn.tone,
            onPick: (id) =>
              st().applyChange((current) => {
                const col = current.columns.find((c) => c.id === menuColumn.id);
                if (col) col.tone = id as ColumnTone;
              }),
          }}
          items={[
            {
              label: menuColumn.collapsed ? tr("Expand column", "展开分组") : tr("Collapse column", "折叠分组"),
              icon: <Pencil size={15} />,
              onClick: () => st().toggleColumnCollapsed(menuColumn.id),
            },
            {
              label: tr("Delete column", "删除分组"),
              icon: <Trash2 size={15} />,
              danger: true,
              onClick: () => {
                st().select({ kind: "column", id: menuColumn.id });
                st().deleteSelection();
              },
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}

      {iconFolder && (
        <FolderIconDialog
          initial={iconFolder.initial}
          initialAsset={iconFolder.initialAsset}
          onClose={() => setIconFolder(null)}
          onPick={(icon) => {
            st().updateCard(iconFolder.cardId, iconFolder.columnId, (c) => {
              if (c.type !== "folder") return;
              c.icon = icon;
              delete c.iconAsset; // a built-in icon replaces any custom image
            });
            st().showToast((isChinese() ? `已换成「${folderIconLabel(icon)}」图标` : `Icon changed to ${folderIconLabel(icon)}`));
          }}
          onPickImage={(asset) => {
            st().updateCard(iconFolder.cardId, iconFolder.columnId, (c) => {
              if (c.type === "folder") c.iconAsset = asset; // built-in icon stays as fallback
            });
            st().showToast(tr("Board icon updated", "已把这张图片设为文件夹图标"));
          }}
          onRemoveImage={() => {
            st().updateCard(iconFolder.cardId, iconFolder.columnId, (c) => {
              if (c.type === "folder") delete c.iconAsset;
            });
            st().showToast(tr("Custom icon removed", "已移除自定义图标"));
          }}
        />
      )}

      {renameFolder && (
        <RenameDialog
          title={renameFolder.kind === "pdf" ? tr("Rename file", "重命名文件") : tr("Rename board", "重命名文件夹画板")}
          description={
            renameFolder.kind === "pdf"
              ? tr("Renaming this file updates its display title without affecting the underlying file or annotations.", "只会修改此文件在画布与引用中的显示名称，不会影响原文件和已有批注。")
              : tr("Renaming this board keeps its contents intact.", "只会修改文件夹图标旁边的名字，里面的内容不受影响。之后也可以双击进入它。")
          }
          initial={renameFolder.initial}
          placeholder={renameFolder.kind === "pdf" ? tr("File name", "文件名称") : tr("Board name", "文件夹名称")}
          confirmLabel={tr("Save name", "保存名称")}
          maxLength={renameFolder.kind === "pdf" ? 60 : 32}
          onClose={() => setRenameFolder(null)}
          onConfirm={(value) => {
            st().updateCard(renameFolder.cardId, renameFolder.columnId, (c) => {
              if (c.type === "folder") {
                c.title = value;
                c.board.title = value;
              } else if (c.type === "pdf") {
                c.title = value;
              }
            });
            st().showToast((isChinese() ? `已重命名为「${value}」` : `Renamed to “${value}”`));
          }}
        />
      )}

      {openPdfCard && openDocCard ? (
        <div ref={splitShellRef} className={`reader-split-shell${resizingSplit ? " is-resizing" : ""}`}>
          <div className="reader-split-pane is-left" style={{ flex: `0 0 ${splitRatio}%` }}>
            {fileFormatOf(openPdfCard) === "epub" ? (
              <EpubPage
                key={openPdfCard.id}
                card={openPdfCard}
                columnId={openPdfColumnId}
                splitMode
                onClosePane={() => st().closePdf()}
              />
            ) : (
              <PdfPage
                key={openPdfCard.id}
                card={openPdfCard}
                columnId={openPdfColumnId}
                splitMode
                onClosePane={() => st().closePdf()}
              />
            )}
          </div>
          <div
            className="reader-split-divider"
            role="separator"
            aria-orientation="vertical"
            aria-label={tr("Resize split panes", "拖动调整分栏宽度")}
            title={tr("Drag to resize. Double-click to reset.", "拖动调整左右分栏宽度 · 双击恢复等宽")}
            onPointerDown={startSplitDrag}
            onDoubleClick={() => {
              setSplitRatio(50);
              try {
                window.localStorage.setItem(SPLIT_RATIO_KEY, "50");
              } catch {
                /* ignore */
              }
            }}
          />
          <div className="reader-split-pane is-right">
            <DocPage
              key={openDocCard.id}
              card={openDocCard}
              columnId={openDocColumnId}
              splitMode
              onClosePane={() => st().closeDoc()}
            />
          </div>
        </div>
      ) : openPdfCard ? (
        fileFormatOf(openPdfCard) === "epub" ? (
          <EpubPage key={openPdfCard.id} card={openPdfCard} columnId={openPdfColumnId} />
        ) : (
          <PdfPage key={openPdfCard.id} card={openPdfCard} columnId={openPdfColumnId} />
        )
      ) : openDocCard ? (
        <DocPage key={openDocCard.id} card={openDocCard} columnId={openDocColumnId} />
      ) : null}
    </div>
  );
}
