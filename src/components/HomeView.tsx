import { tr, isChinese } from "../lib/i18n";
import { useMemo, useState, type MouseEvent } from "react";
import { FolderOpen, FolderSync, LayoutGrid, Pencil, Plus, Trash2 } from "lucide-react";
import type { BoardSummary } from "../types";
import { formatRelativeTime, formatSummary } from "../lib/model";
import { useWorkspace } from "../store/useWorkspace";
import { ConfirmDialog, ContextMenu, RenameDialog } from "./Overlays";
import { Editable } from "./Editable";

export function HomeView() {
  const index = useWorkspace((s) => s.index);
  const info = useWorkspace((s) => s.info);
  const [renameTarget, setRenameTarget] = useState<BoardSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BoardSummary | null>(null);
  const [tileMenu, setTileMenu] = useState<{ x: number; y: number; board: BoardSummary } | null>(null);
  const [creating, setCreating] = useState(false);

  const boards = useMemo(() => {
    if (!index) return [];
    return index.boardOrder
      .map((id) => index.summaries[id])
      .filter((s): s is BoardSummary => Boolean(s))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [index]);

  const st = useWorkspace.getState;

  const createBlankBoard = async (): Promise<void> => {
    if (creating) return;
    setCreating(true);
    try {
      await st().createBlankBoard();
    } finally {
      setCreating(false);
    }
  };

  /** Right-click a board tile to rename or delete it — no on-card buttons. */
  const openTileMenu = (event: MouseEvent, board: BoardSummary): void => {
    event.preventDefault();
    event.stopPropagation();
    setTileMenu({ x: event.clientX || window.innerWidth / 2, y: event.clientY || window.innerHeight / 2, board });
  };

  return (
    <main className="home-view">
      <div className="home-container">
        <header className="home-header">
          <div className="home-header-text">
            <div className="eyebrow">{tr("LOCAL WORKSPACE", "本地工作区")}</div>
            <h1>
              <Editable
                className="home-workspace-name"
                value={index?.name ?? tr("My workspace", "我的工作空间")}
                placeholder={tr("Workspace name", "工作空间名称")}
                singleLine
                ariaLabel={tr("Workspace name", "工作空间名称")}
                onCommit={(value) => void st().renameWorkspace(value)}
              />
            </h1>
          </div>
          <button type="button" className="btn primary large" disabled={creating} onClick={() => void createBlankBoard()}>
            <Plus size={17} />
            <span>{tr("New blank board", "新建空白画板")}</span>
          </button>
        </header>

        <div className="workspace-bar" title={tr("All boards, images and attachments are stored in this local folder", "工作区里的所有画板、图片和附件都保存在这个本地文件夹中")}>
          <span className="workspace-bar-label">
            <FolderOpen size={14} />
            {tr("Local folder", "本地文件夹")}
          </span>
          <code className="workspace-path">{info?.workspaceDir ?? "…"}</code>
          <span className="workspace-bar-actions">
            <button type="button" className="workspace-link" onClick={() => void window.mila?.workspace.reveal()}>
              {tr("Open folder", "打开文件夹")}
            </button>
            <button
              type="button"
              className="workspace-link"
              onClick={() => {
                void window.mila?.workspace.choose().then((res) => {
                  if (res?.dir) window.location.reload();
                });
              }}
            >
              <FolderSync size={13} />
              {tr("Switch folder…", "切换文件夹…")}
            </button>
          </span>
        </div>

        <section className="home-section">
          <div className="section-head">
            <h2>{tr("Boards", "画板")}</h2>
            {boards.length > 0 && <span className="section-count">{boards.length}</span>}
            <span className="section-hint">{tr("Open a board and drag tools from the left to start creating.", "点开一块画板，就是一块自由画布；从左侧工具栏选择想创作的内容。")}</span>
          </div>

          {boards.length === 0 ? (
            <div className="home-empty">
              <div className="home-empty-icon">
                <LayoutGrid size={26} strokeWidth={1.6} />
              </div>
              <div className="home-empty-title">{tr("No boards yet", "这里还没有画板")}</div>
              <div className="home-empty-desc">{tr("Create a board to get started. Changes are saved to the folder above.", "新建一块空白画板，所有内容都会自动保存在上面的本地文件夹里。")}</div>
              <button type="button" className="btn primary" disabled={creating} onClick={() => void createBlankBoard()}>
                <Plus size={16} />
                {tr("New blank board", "新建空白画板")}
              </button>
            </div>
          ) : (
            <div className="home-board-grid">
              {boards.map((board) => (
                <article
                  key={board.id}
                  className={`home-board-tile bg-${board.color}${creating ? " busy" : ""}`}
                  role="button"
                  tabIndex={0}
                  title={(isChinese() ? `打开画板：${board.title}` : `Open board: ${board.title}`)}
                  onClick={() => void st().openBoard(board.id)}
                  onContextMenu={(event) => openTileMenu(event, board)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      void st().openBoard(board.id);
                    }
                    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                      event.preventDefault();
                      const rect = event.currentTarget.getBoundingClientRect();
                      setTileMenu({ x: rect.left + 48, y: rect.top + 48, board });
                    }
                  }}
                >
                  <span className="tile-aura" aria-hidden="true" />
                  <span className="tile-icon">
                    <LayoutGrid size={38} strokeWidth={1.5} />
                  </span>
                  <span className="tile-title">{board.title}</span>
                  <span className="tile-meta">
                    {formatSummary(board)} · {formatRelativeTime(board.updatedAt)}
                  </span>
                </article>
              ))}
              <button
                type="button"
                className="home-board-tile add-tile"
                disabled={creating}
                onClick={() => void createBlankBoard()}
              >
                <span className="add-tile-icon">
                  <Plus size={22} strokeWidth={2} />
                </span>
                <span className="add-tile-label">{tr("New board", "新建画板")}</span>
                <span className="add-tile-sub">{tr("Start with a blank canvas", "开始一块自由画布")}</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {tileMenu && (
        <ContextMenu
          x={tileMenu.x}
          y={tileMenu.y}
          onClose={() => setTileMenu(null)}
          items={[
            {
              label: tr("Open board", "打开画板"),
              icon: <FolderOpen size={15} />,
              onClick: () => void st().openBoard(tileMenu.board.id),
            },
            {
              label: tr("Rename board…", "重命名画板…"),
              icon: <Pencil size={15} />,
              onClick: () => setRenameTarget(tileMenu.board),
            },
            {
              label: tr("Delete board…", "删除画板…"),
              icon: <Trash2 size={15} />,
              danger: true,
              onClick: () => setDeleteTarget(tileMenu.board),
            },
          ]}
        />
      )}

      {renameTarget && (
        <RenameDialog
          title={tr("Rename board", "重命名画板")}
          initial={renameTarget.title}
          placeholder={tr("Board name", "画板名称")}
          maxLength={48}
          onClose={() => setRenameTarget(null)}
          onConfirm={(value) => void st().renameBoard(renameTarget.id, value)}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={tr("Delete this board?", "删除这块画板？")}
          message={(isChinese() ? `「${deleteTarget.title}」会被移到工作区文件夹的 trash 目录；需要时可以从那里手动找回。` : `“${deleteTarget.title}” will move to the trash folder in your workspace. You can recover it manually.`)}
          confirmLabel={tr("Delete board", "删除画板")}
          danger
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void st().deleteBoard(deleteTarget.id)}
        />
      )}
    </main>
  );
}
