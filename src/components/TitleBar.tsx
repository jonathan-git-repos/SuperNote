import { tr } from "../lib/i18n";
import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Cloud,
  CloudOff,
  Home,
  Moon,
  Redo2,
  RefreshCw,
  Sun,
  Undo2,
} from "lucide-react";
import { currentBoard, resolveChain } from "../lib/model";
import { selectCurrentBoard, useWorkspace } from "../store/useWorkspace";
import { Editable } from "./Editable";

function BrandMark() {
  return (
    <span className="logo-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 28 28" fill="none">
        <g transform="rotate(45 14 14)">
          <rect x="4.6" y="9.8" width="18.8" height="8.4" rx="4.2" stroke="currentColor" strokeWidth="2.1" opacity="0.62" />
          <rect x="9.8" y="4.6" width="8.4" height="18.8" rx="4.2" stroke="currentColor" strokeWidth="2.2" />
        </g>
        <circle cx="14" cy="14" r="2.2" fill="#e0a458" />
      </svg>
    </span>
  );
}

function WinMinIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M1 5.5h8" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
    </svg>
  );
}

function WinMaxIcon({ maximized }: { maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <rect x="1.5" y="3" width="5.5" height="5.5" rx="0.8" stroke="currentColor" strokeWidth="1.1" />
        <path d="M3.2 3V2.2a.7.7 0 0 1 .7-.7h3.9a.7.7 0 0 1 .7.7v3.9a.7.7 0 0 1-.7.7H7" stroke="currentColor" strokeWidth="1.1" />
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="7" height="7" rx="0.9" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

function WinCloseIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M1.8 1.8l6.4 6.4M8.2 1.8L1.8 8.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function TitleBar() {
  const doc = useWorkspace((s) => s.doc);
  const index = useWorkspace((s) => s.index);
  const pathIds = useWorkspace((s) => s.pathIds);
  const saveStatus = useWorkspace((s) => s.saveStatus);
  const syncStatus = useWorkspace((s) => s.syncStatus);
  const theme = useWorkspace((s) => s.theme);
  const canUndo = useWorkspace((s) => s.history.past.length > 0);
  const canRedo = useWorkspace((s) => s.history.future.length > 0);
  const current = useWorkspace(selectCurrentBoard);
  const [maximized, setMaximized] = useState(false);
  const isMac = window.mila?.platform === "darwin";
  const isWeb = window.mila?.platform === "web";

  useEffect(() => {
    const api = window.mila?.window;
    if (!api) return;
    let mounted = true;
    void api.isMaximized().then((value) => {
      if (mounted) setMaximized(value);
    });
    const off = api.onMaximizedChange((value) => setMaximized(value));
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const chain = doc ? resolveChain(doc.root, pathIds) : [];
  const chainIds = chain.map((b) => b.id);
  const parentCrumbs = chain.slice(0, -1);
  const boardId = chain[chain.length - 1]?.id ?? "none";
  const st = useWorkspace.getState;

  const navigate = (ids: string[]): void => {
    st().navigateToPath(ids);
  };

  return (
    <header className={`topbar${isMac ? " is-mac" : ""}${isWeb ? " is-web" : ""}`} onDoubleClick={(event) => {
      if (isWeb || (event.target as HTMLElement).closest("button, input, [contenteditable], .dialog-overlay")) return;
      void window.mila?.window.toggleMaximize();
    }}>
      <div className="topbar-left">
        <button
          type="button"
          className="brand-button"
          title={tr("Back to top level", "回到最外层画布")}
          onClick={() => st().goToRoot()}
        >
          <BrandMark />
          <span className="logo-word">SuperNote</span>
        </button>
        {doc && (
          <>
            {parentCrumbs.length > 0 && (
              <button
                type="button"
                className="topbar-icon-btn topbar-mobile-back"
                title={tr("Back to parent board", "返回上一级画板")}
                aria-label={tr("Back to parent board", "返回上一级画板")}
                onClick={() => navigate(chainIds.slice(0, -1))}
              >
                <ChevronLeft size={18} />
              </button>
            )}
            <span className="topbar-divider" />
            <button
              type="button"
              className="topbar-icon-btn topbar-home-btn"
              title={tr("Back to top level", "回到最外层画布")}
              aria-label={tr("Back to top level", "回到最外层画布")}
              onClick={() => st().goToRoot()}
            >
              <Home size={16} />
            </button>
            <nav className="breadcrumbs" aria-label={tr("Board hierarchy", "画板层级")}>
              {parentCrumbs.length === 0 && (
                <span className="crumb-static">{index?.name ?? tr("My workspace", "我的工作空间")}</span>
              )}
              {parentCrumbs.map((crumb, i) => (
                <span key={crumb.id} className="crumb-item">
                  <button
                    type="button"
                    className="crumb-btn"
                    title={tr("Go to this level", "回到这一层")}
                    onClick={() => navigate(chainIds.slice(0, i + 1))}
                  >
                    {crumb.title || tr("Untitled board", "未命名画板")}
                  </button>
                  <ChevronRight size={13} className="crumb-chevron" />
                </span>
              ))}
            </nav>
          </>
        )}
      </div>

      <div className="topbar-center">
        {doc && current ? (
          <Editable
            key={`${doc.id}:${boardId}`}
            className="topbar-title"
            value={currentBoard(doc.root, pathIds).title || tr("Untitled board", "未命名画板")}
            placeholder={tr("Untitled board", "未命名画板")}
            singleLine
            ariaLabel={tr("Current board name", "当前画板名称")}
            onFocus={() => st().beginEdit()}
            onBlur={() => st().endEdit()}
            onCommit={(value) => st().renameCurrentBoard(value)}
          />
        ) : (
          <span className="topbar-home-title">SuperNote</span>
        )}
      </div>

      <div className="topbar-right">
        {doc && (
          <>
            <span className={`save-state ${saveStatus}`} title={tr("Boards are saved locally", "画板会自动保存到本地工作区")}>
              {saveStatus === "saved" && <span className="save-dot" aria-hidden="true" />}
              {saveStatus === "saving" && <RefreshCw size={12} className="spin" />}
              {saveStatus === "error" && <CircleAlert size={13} />}
              <span className="save-state-label">
                {saveStatus === "saved" ? tr("Saved", "已保存") : saveStatus === "saving" ? tr("Saving", "保存中") : tr("Save failed", "保存失败")}
              </span>
            </span>
            {(syncStatus.state !== "disabled" || isWeb) && (
              <button
                type="button"
                className={`sync-pill is-${syncStatus.state}`}
                title={
                  syncStatus.state === "disabled"
                    ? tr("Cloud sync is off — click to configure", "云端同步未开启 — 点击配置")
                    : syncStatus.state === "syncing"
                      ? tr("Syncing with Cloudflare…", "正在与云端同步…")
                      : syncStatus.state === "error"
                        ? `${tr("Sync failed — click to retry", "同步失败，点击重试")}${syncStatus.lastError ? `: ${syncStatus.lastError}` : ""}`
                        : syncStatus.state === "offline"
                          ? tr("Offline — changes queued", "离线中，修改已暂存")
                          : tr("Click to sync now", "点击立即云端同步")
                }
                disabled={syncStatus.state === "syncing"}
                onClick={() => {
                  if (syncStatus.state === "disabled") {
                    window.dispatchEvent(new Event("supernote:open-settings"));
                  } else {
                    void st().syncNow(false);
                  }
                }}
              >
                {syncStatus.state === "syncing" ? (
                  <RefreshCw size={12} className="spin" />
                ) : syncStatus.state === "disabled" || syncStatus.state === "offline" ? (
                  <CloudOff size={13} />
                ) : syncStatus.state === "error" ? (
                  <CircleAlert size={13} />
                ) : (
                  <Cloud size={13} />
                )}
                <span className="sync-pill-label">
                  {syncStatus.state === "disabled"
                    ? tr("Sync off", "未同步")
                    : syncStatus.state === "syncing"
                      ? tr("Syncing", "同步中")
                      : syncStatus.state === "offline"
                        ? tr("Offline", "离线")
                        : syncStatus.state === "error"
                          ? tr("Retry sync", "同步异常")
                          : tr("Sync", "云同步")}
                </span>
              </button>
            )}
            <span className="topbar-divider" />
            <button
              type="button"
              className="topbar-icon-btn"
              title={isMac ? tr("Undo (⌘Z)", "撤销 (⌘Z)") : tr("Undo (Ctrl+Z)", "撤销 (Ctrl+Z)")}
              aria-label={tr("Undo", "撤销")}
              disabled={!canUndo}
              onClick={() => st().undo()}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              className="topbar-icon-btn"
              title={isMac ? tr("Redo (⌘⇧Z)", "重做 (⌘⇧Z)") : tr("Redo (Ctrl+Shift+Z)", "重做 (Ctrl+Shift+Z)")}
              aria-label={tr("Redo", "重做")}
              disabled={!canRedo}
              onClick={() => st().redo()}
            >
              <Redo2 size={16} />
            </button>
          </>
        )}
        <span className="topbar-divider" />
        <button
          type="button"
          className="topbar-icon-btn"
          title={theme === "dark" ? tr("Switch to light mode", "切换到亮色模式") : tr("Switch to dark mode", "切换到暗色模式")}
          aria-label={theme === "dark" ? tr("Switch to light mode", "切换到亮色模式") : tr("Switch to dark mode", "切换到暗色模式")}
          onClick={() => st().toggleTheme()}
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        {!isMac && !isWeb && (
          <>
            <span className="topbar-divider" />
            <div className="window-controls">
              <button type="button" className="window-btn" title={tr("Minimize", "最小化")} aria-label={tr("Minimize", "最小化")} onClick={() => void window.mila?.window.minimize()}>
                <WinMinIcon />
              </button>
              <button
                type="button"
                className="window-btn"
                title={maximized ? tr("Restore", "还原") : tr("Maximize", "最大化")}
                aria-label={maximized ? tr("Restore", "还原") : tr("Maximize", "最大化")}
                onClick={() => void window.mila?.window.toggleMaximize()}
              >
                <WinMaxIcon maximized={maximized} />
              </button>
              <button type="button" className="window-btn close" title={tr("Close", "关闭")} aria-label={tr("Close", "关闭")} onClick={() => void window.mila?.window.close()}>
                <WinCloseIcon />
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
