import { tr, isChinese } from "../lib/i18n";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  ArrowLeftRight,
  Columns2,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  Pencil,
  Rows2,
  Shapes,
  Trash2,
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
import { findCardInBoard, findItemLocation, normalizeUrl } from "../lib/model";
import { selectCurrentBoard, useWorkspace } from "../store/useWorkspace";
import { Canvas, type ToolSnap } from "./Canvas";
import { DocPage } from "./DocPage";
import { ConnectorStyleControls, ContextMenu, FolderIconDialog, RenameDialog, type MenuItemDef } from "./Overlays";
import { Toolbar } from "./Toolbar";
import { folderIconLabel } from "./FolderIcon";

type MenuState =
  | { kind: "card"; x: number; y: number; cardId: string; columnId?: string }
  | { kind: "multi"; x: number; y: number }
  | { kind: "column"; x: number; y: number; columnId: string }
  | { kind: "connector"; x: number; y: number; connectorId: string };

export function BoardView() {
  const toolSnap = useRef<ToolSnap | null>(null);
  const board = useWorkspace(selectCurrentBoard);
  const openDocId = useWorkspace((s) => s.openDocId);
  const selectedCardIds = useWorkspace((s) => s.selectedCardIds);
  const selectedColumnIds = useWorkspace((s) => s.selectedColumnIds);
  const multiCount = selectedCardIds.length + selectedColumnIds.length;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renameFolder, setRenameFolder] = useState<{ cardId: string; columnId?: string; initial: string } | null>(null);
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

  useEffect(() => {
    if (openDocId) setMenu(null);
  }, [openDocId]);

  const renderCardMenu = (card: Card, columnId?: string) => {
    const isFolder = card.type === "folder";
    const items: MenuItemDef[] = [];
    if (card.type === "doc") {
      items.push({
        label: tr("Open note", "打开笔记页面"),
        icon: <FileText size={15} />,
        onClick: () => st().openDoc(card.id),
      });
    }
    if (card.type === "folder") {
      items.push({
        label: tr("Open sub-board", "打开文件夹画板"),
        icon: <FolderOpen size={15} />,
        onClick: () => st().enterFolder(card.id),
      });
      items.push({
        label: tr("Rename folder…", "重命名文件夹…"),
        icon: <Pencil size={15} />,
        onClick: () => setRenameFolder({ cardId: card.id, columnId, initial: card.title }),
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
      label: isFolder ? tr("Duplicate folder", "复制文件夹") : tr("Duplicate card", "复制卡片"),
      icon: <Copy size={15} />,
      onClick: () => st().duplicateCard(card.id, columnId),
    });
    items.push({
      label: isFolder ? tr("Delete folder", "删除文件夹") : tr("Delete card", "删除卡片"),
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
          title: isFolder ? tr("Folder color", "文件夹颜色") : tr("Card color", "卡片颜色"),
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
    <div className="board-view">
      <Toolbar toolSnap={toolSnap} />
      <Canvas toolSnap={toolSnap} onCardMenu={openCardMenu} onColumnMenu={openColumnMenu} onConnectorMenu={openConnectorMenu} />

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
              label: tr("Delete connector", "删除连线"),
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
            title: tr("Group color", "分组色调"),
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
              label: menuColumn.collapsed ? tr("Expand group", "展开分组") : tr("Collapse group", "折叠分组"),
              icon: <Pencil size={15} />,
              onClick: () => st().toggleColumnCollapsed(menuColumn.id),
            },
            {
              label: tr("Delete group", "删除分组"),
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
            st().showToast(tr("Folder icon updated", "已把这张图片设为文件夹图标"));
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
          title={tr("Rename folder", "重命名文件夹画板")}
          description={tr("Only the folder name changes. Double-click its icon to open the board inside.", "只会修改文件夹图标旁边的名字，里面的内容不受影响。之后也可以双击进入它。")}
          initial={renameFolder.initial}
          placeholder={tr("Folder name", "文件夹名称")}
          confirmLabel={tr("Save name", "保存名称")}
          maxLength={32}
          onClose={() => setRenameFolder(null)}
          onConfirm={(value) => {
            st().updateCard(renameFolder.cardId, renameFolder.columnId, (c) => {
              if (c.type === "folder") {
                c.title = value;
                c.board.title = value;
              }
            });
            st().showToast((isChinese() ? `已重命名为「${value}」` : `Renamed to “${value}”`));
          }}
        />
      )}

      {openDocCard && openDocCard.type === "doc" && (
        <DocPage key={openDocCard.id} card={openDocCard} columnId={openDocColumnId} />
      )}
    </div>
  );
}
