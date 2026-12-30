import { tr, isChinese } from "./lib/i18n";
import { useEffect } from "react";
import { useWorkspace } from "./store/useWorkspace";
import { TitleBar } from "./components/TitleBar";
import { BoardView } from "./components/BoardView";

function BrandGlyph({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <g transform="rotate(45 14 14)">
        <rect x="4.6" y="9.8" width="18.8" height="8.4" rx="4.2" stroke="currentColor" strokeWidth="2.1" opacity="0.62" />
        <rect x="9.8" y="4.6" width="8.4" height="18.8" rx="4.2" stroke="currentColor" strokeWidth="2.2" />
      </g>
      <circle cx="14" cy="14" r="2.2" fill="#e0a458" />
    </svg>
  );
}

export default function App() {
  // Re-render the whole interface on language changes without disturbing board history.
  useWorkspace((s) => s.language);
  const ready = useWorkspace((s) => s.ready);
  const bootError = useWorkspace((s) => s.bootError);
  const toast = useWorkspace((s) => s.toast);

  useEffect(() => {
    void useWorkspace.getState().init();
    const onBeforeUnload = (): void => {
      void useWorkspace.getState().flushSave();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Native close (title bar button, Alt+F4, taskbar): flush the pending autosave before the window goes away.
    // Never let the window navigate to a file dropped outside the canvas (title bar, home view, toolbar…).
    const guardFileDrop = (event: DragEvent): void => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", guardFileDrop);
    window.addEventListener("drop", guardFileDrop);
    const offBeforeClose = window.mila?.window.onBeforeClose(() => {
      void useWorkspace
        .getState()
        .flushSave()
        .catch(() => undefined)
        .finally(() => {
          void window.mila?.window.closeNow();
        });
    });
    const offZoom = window.mila?.window.onZoomChange?.((factor) => {
      const pct = Math.round(factor * 100);
      useWorkspace.getState().showToast(pct === 100 ? tr("Interface zoom reset to 100%", "界面缩放已恢复 100%") : (isChinese() ? `界面缩放 ${pct}% · Ctrl+0 恢复默认` : `Interface zoom ${pct}% · Ctrl+0 to reset`));
      window.requestAnimationFrame(() => window.dispatchEvent(new Event("mila:layout")));
    });
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") {
        void useWorkspace.getState().syncNow(true);
      } else {
        void useWorkspace.getState().flushSave();
      }
    };
    const onOnline = (): void => {
      void useWorkspace.getState().syncNow(true);
    };
    const syncPollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) {
        void useWorkspace.getState().syncNow(true);
      }
    }, 30_000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(syncPollTimer);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("dragover", guardFileDrop);
      window.removeEventListener("drop", guardFileDrop);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      offBeforeClose?.();
      offZoom?.();
    };
  }, []);

  if (!ready) {
    return (
      <div className="splash">
        <div className="splash-mark">
          <BrandGlyph size={28} />
        </div>
        <div className="splash-word">SuperNote</div>
        <div className="splash-sub">{tr("Opening your workspace…", "正在打开你的工作空间…")}</div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="splash">
        <div className="splash-mark">
          <BrandGlyph size={28} />
        </div>
        <div className="splash-word">SuperNote</div>
        <div className="splash-error">
          <strong>{tr("Could not open the workspace", "无法打开工作空间")}</strong>
          <span>{bootError}</span>
        </div>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          {tr("Retry", "重试")}
        </button>
      </div>
    );
  }

  return (
    <div className="app">
      <TitleBar />
      <div className="app-body"><BoardView /></div>
      {toast && (
        <div key={toast.id} className="toast" role="status">
          {toast.message}
        </div>
      )}
    </div>
  );
}
