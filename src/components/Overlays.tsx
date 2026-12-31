import { tr, isChinese } from "../lib/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Cloud, Copy, Folder as FolderIcon, FolderOpen, FolderSync, ImagePlus, Minus, Moon, Plus, RefreshCw, Sun, Trash2, X } from "lucide-react";
import { buildQuickConnectUrl, defaultSyncServerUrl, getSyncMetaSnapshot, testSyncConnection } from "../lib/sync";
import {
  CONNECTOR_STYLE_OPTIONS,
  CONNECTOR_WIDTH_OPTIONS,
  DEFAULT_CONNECTOR_STYLE,
  DEFAULT_CONNECTOR_WIDTH,
  type ColorOption,
  type ConnectorLineStyle,
  type FolderIconId,
  type ThemeMode,
} from "../types";
import { FOLDER_ICON_CATEGORIES, folderCategoryForIcon } from "./FolderIcon";
import { useWorkspace } from "../store/useWorkspace";

/* ------------------------------------------------------------------ */
/* Modal shell                                                         */
/* ------------------------------------------------------------------ */

function DialogShell({
  children,
  onClose,
  className = "",
  width = 480,
}: {
  children: ReactNode;
  onClose: () => void;
  className?: string;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="dialog-overlay"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`dialog ${className}`.trim()} style={{ width }} role="dialog" aria-modal="true">
        <button type="button" className="dialog-close" aria-label={tr("Close", "关闭")} onClick={onClose}>
          <X size={18} />
        </button>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

export function ConfirmDialog({
  title,
  message,
  confirmLabel = tr("OK", "确定"),
  cancelLabel = tr("Cancel", "取消"),
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <DialogShell onClose={onClose} className="confirm-dialog" width={430}>
      <div className="confirm-body">
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? "danger" : "primary"}`}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* Rename dialog                                                       */
/* ------------------------------------------------------------------ */

export function RenameDialog({
  title,
  description,
  initial,
  placeholder = tr("Enter a name…", "输入名称…"),
  confirmLabel = tr("Save name", "保存名称"),
  maxLength = 40,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: string;
  initial: string;
  placeholder?: string;
  confirmLabel?: string;
  maxLength?: number;
  onConfirm: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(t);
  }, []);
  const submit = (): void => {
    const clean = value.trim();
    if (!clean) return;
    onConfirm(clean.slice(0, maxLength));
    onClose();
  };
  return (
    <DialogShell onClose={onClose} className="rename-dialog" width={430}>
      <div className="rename-body">
        <h2>{title}</h2>
        {description && <p className="dialog-desc">{description}</p>}
        <input
          ref={inputRef}
          className="text-input"
          type="text"
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            {tr("Cancel", "取消")}
          </button>
          <button type="button" className="btn primary" disabled={!value.trim()} onClick={submit}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* Folder icon picker                                                  */
/* ------------------------------------------------------------------ */

export function FolderIconDialog({
  initial,
  initialAsset,
  onPick,
  onPickImage,
  onRemoveImage,
  onClose,
}: {
  initial?: FolderIconId;
  /** Existing custom image (asset filename) currently used as the folder icon, if any. */
  initialAsset?: string;
  onPick: (icon: FolderIconId) => void;
  onPickImage: (asset: string) => void;
  onRemoveImage: () => void;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState(() => folderCategoryForIcon(initial));
  const [customBusy, setCustomBusy] = useState(false);
  const [customPreview, setCustomPreview] = useState<string | null>(null);
  const category = FOLDER_ICON_CATEGORIES.find((c) => c.id === categoryId) ?? FOLDER_ICON_CATEGORIES[0];

  useEffect(() => {
    let cancelled = false;
    if (!initialAsset) {
      setCustomPreview(null);
      return;
    }
    void window.mila?.assets.read(initialAsset).then((url) => {
      if (!cancelled) setCustomPreview(url ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [initialAsset]);

  const pickCustomImage = async (): Promise<void> => {
    if (customBusy) return;
    setCustomBusy(true);
    try {
      const picked = await window.mila?.assets.pickImage();
      if (picked) {
        onPickImage(picked.asset);
        onClose();
      }
    } finally {
      setCustomBusy(false);
    }
  };

  return (
    <DialogShell onClose={onClose} className="folder-icon-dialog" width={756}>
      <div className="folder-icon-body">
        <div className="folder-icon-heading">
          <h2>{tr("Change board icon", "给文件夹换个图标")}</h2>
          <p className="dialog-desc">
            {tr("Choose from 160 icons in 10 categories or use an image. Your board name and contents stay the same.", "160 个内置图标分成 10 大类；也可以选一张自己的图片当图标。名字和里面的内容都不会变。")}
          </p>
        </div>
        <div className="folder-icon-layout">
          <nav className="folder-icon-cats" aria-label={tr("Icon categories and custom images", "图标分类与自定义图片")}>
            <div className="folder-icon-cat-list" role="tablist" aria-label={tr("Icon categories", "图标分类")}>
              {FOLDER_ICON_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={cat.id === category.id}
                className={`folder-icon-cat${cat.id === category.id ? " is-active" : ""}`}
                onClick={() => setCategoryId(cat.id)}
              >
                  <span>{cat.label}</span>
                  <small>{cat.icons.length}</small>
                </button>
              ))}
            </div>
            <div className="folder-custom-zone">
              {initialAsset && (
                <div className="folder-custom-preview">
                  {customPreview ? <img src={customPreview} alt={tr("Custom icon preview", "自定义图标预览")} draggable={false} /> : <span>{tr("Custom image", "自定义图片")}</span>}
                </div>
              )}
              <button type="button" className="folder-custom-btn" disabled={customBusy} onClick={() => void pickCustomImage()}>
                <ImagePlus size={15} />
                <span>{customBusy ? tr("Choosing…", "正在选择…") : initialAsset ? tr("Replace image…", "更换图片…") : tr("Use an image…", "用自定义图片…")}</span>
              </button>
              {initialAsset && (
                <button
                  type="button"
                  className="folder-custom-remove"
                  onClick={() => {
                    onRemoveImage();
                    onClose();
                  }}
                >
                  <Trash2 size={13} />
                  <span>{tr("Remove custom image", "移除自定义图片")}</span>
                </button>
              )}
            </div>
          </nav>
          <div className="folder-icon-panel" role="tabpanel" aria-label={category.label}>
            <div className="folder-icon-panel-head">
              <span>{category.label}</span>
              <small>{category.icons.length} {tr("icons", "个图标")}</small>
            </div>
            <div className="folder-icon-grid">
              {category.icons.map((option) => {
                const OptionIcon = option.Icon ?? FolderIcon;
                const active = !initialAsset && (initial ?? "folder") === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={option.label}
                    title={option.label}
                    className={`folder-icon-option${active ? " is-active" : ""}`}
                    onClick={() => {
                      onPick(option.id);
                      onClose();
                    }}
                  >
                    <OptionIcon size={22} strokeWidth={1.8} />
                    <span className="folder-icon-option-label">{option.label}</span>
                    {active && (
                      <span className="folder-icon-check" aria-hidden="true">
                        <Check size={10} strokeWidth={3.4} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* Context menu                                                        */
/* ------------------------------------------------------------------ */

export interface MenuColorGroup {
  title: string;
  options: ColorOption<string>[];
  current: string;
  onPick: (id: string) => void;
  /** Keep the menu open after picking (used when several style controls live in one menu). */
  keepOpen?: boolean;
}

/** Dark or light check mark depending on how bright the swatch is. */
function swatchCheckColor(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return "#ffffff";
  const n = parseInt(match[1], 16);
  const luminance = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luminance > 0.6 ? "#1c1d18" : "#ffffff";
}

/** Thickness + solid/dashed/dotted pickers shown inside a connector's context menu. */
export function ConnectorStyleControls({
  width,
  lineStyle,
  onChange,
}: {
  width?: number;
  lineStyle?: ConnectorLineStyle;
  onChange: (patch: { width?: number; lineStyle?: ConnectorLineStyle }) => void;
}) {
  const currentWidth = width ?? DEFAULT_CONNECTOR_WIDTH;
  const currentStyle = lineStyle ?? DEFAULT_CONNECTOR_STYLE;
  return (
    <>
      <div className="menu-section">
        <div className="menu-label">{tr("Line weight", "线条粗细")}</div>
        <div className="conn-opt-row" role="group" aria-label={tr("Line weight", "线条粗细")}>
          {CONNECTOR_WIDTH_OPTIONS.map((option) => {
            const active = Math.abs(currentWidth - option.value) < 0.01;
            return (
              <button
                key={option.value}
                type="button"
                className={`conn-opt${active ? " is-active" : ""}`}
                title={`${option.label} · ${option.value}px`}
                aria-label={(isChinese() ? `线条粗细：${option.label}` : `Line weight: ${option.label}`)}
                aria-pressed={active}
                onClick={() => onChange({ width: option.value })}
              >
                <span
                  className="conn-width-preview"
                  style={{ height: `${Math.max(2, option.value * 1.4)}px` }}
                />
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="menu-section">
        <div className="menu-label">{tr("Line style", "线条样式")}</div>
        <div className="conn-opt-row" role="group" aria-label={tr("Line style", "线条样式")}>
          {CONNECTOR_STYLE_OPTIONS.map((option) => {
            const active = currentStyle === option.id;
            const dash = option.id === "solid" ? undefined : option.id === "dotted" ? "0.1 4.4" : "5 4";
            return (
              <button
                key={option.id}
                type="button"
                className={`conn-opt${active ? " is-active" : ""}`}
                title={option.label}
                aria-label={(isChinese() ? `线条样式：${option.label}` : `Line style: ${option.label}`)}
                aria-pressed={active}
                onClick={() => onChange({ lineStyle: option.id })}
              >
                <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
                  <line x1="2" y1="5" x2="26" y2="5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={dash} />
                </svg>
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

export interface MenuItemDef {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  onClick: () => void;
}

export function ContextMenu({
  x,
  y,
  colorGroup,
  extra,
  items,
  onClose,
  className = "",
}: {
  x: number;
  y: number;
  colorGroup?: MenuColorGroup;
  /** Optional custom controls rendered between the color row and the action items. */
  extra?: ReactNode;
  items: MenuItemDef[];
  onClose: () => void;
  className?: string;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const ny = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    setPos({ x: nx, y: ny });
  }, [x, y]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      className="context-menu-overlay"
      onPointerDown={onClose}
      onContextMenu={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        className={`context-menu ${className}`.trim()}
        style={{ left: pos.x, top: pos.y }}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {colorGroup && (
          <div className="menu-section">
            <div className="menu-label">{colorGroup.title}</div>
            <div className="swatch-row">
              {colorGroup.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  data-swatch-id={option.id}
                  className={`swatch-btn${colorGroup.current === option.id ? " is-active" : ""}`}
                  title={option.label}
                  aria-label={option.label}
                  style={{ ["--swatch" as string]: option.swatch, color: swatchCheckColor(option.swatch) }}
                  onClick={() => {
                    colorGroup.onPick(option.id);
                    if (!colorGroup.keepOpen) onClose();
                  }}
                >
                  {colorGroup.current === option.id && <Check size={13} strokeWidth={3.2} />}
                </button>
              ))}
            </div>
          </div>
        )}
        {extra}
        {items.length > 0 && (
          <div className="menu-items">
            {items.map((item, index) => (
              <button
                key={`${item.label}-${index}`}
                type="button"
                className={`menu-item${item.danger ? " danger" : ""}`}
                onClick={() => {
                  item.onClick();
                  onClose();
                }}
              >
                {item.icon && <span className="menu-item-icon">{item.icon}</span>}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Settings dialog                                                     */
/* ------------------------------------------------------------------ */

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const info = useWorkspace((s) => s.info);
  const currentDoc = useWorkspace((s) => s.doc);
  const language = useWorkspace((s) => s.language);
  const theme = useWorkspace((s) => s.theme);
  const background = useWorkspace((s) => s.canvasBackground);
  const syncConfig = useWorkspace((s) => s.syncConfig);
  const syncStatus = useWorkspace((s) => s.syncStatus);
  const isWeb = window.mila?.platform === "web";
  const [choosingDir, setChoosingDir] = useState(false);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [syncUrl, setSyncUrl] = useState<string>(() => syncConfig.serverUrl || defaultSyncServerUrl());
  const [syncToken, setSyncToken] = useState<string>(syncConfig.token);
  const [syncEnabled, setSyncEnabled] = useState<boolean>(syncConfig.enabled);
  const [testingSync, setTestingSync] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let mounted = true;
    void window.mila?.window?.getZoom?.().then((val) => {
      if (mounted && typeof val === "number" && Number.isFinite(val)) setZoomFactor(val);
    });
    const off = window.mila?.window?.onZoomChange?.((val) => {
      if (mounted && typeof val === "number" && Number.isFinite(val)) setZoomFactor(val);
    });
    return () => {
      mounted = false;
      off?.();
    };
  }, []);

  const chooseStorageDir = async (): Promise<void> => {
    if (choosingDir) return;
    setChoosingDir(true);
    try {
      await useWorkspace.getState().flushSave();
      const res = await window.mila?.workspace.choose();
      if (res?.dir) {
        window.location.reload();
      }
    } finally {
      setChoosingDir(false);
    }
  };

  const updateZoom = (next: number): void => {
    const clamped = Math.round(Math.max(0.6, Math.min(1.8, next)) * 10) / 10;
    setZoomFactor(clamped);
    void window.mila?.window?.setZoom?.(clamped);
  };

  const pickTheme = (mode: ThemeMode): void => {
    if (theme === mode) return;
    useWorkspace.getState().setTheme(mode, true);
  };

  const zoomPct = Math.round(zoomFactor * 100);

  const effectiveSyncUrl = (): string => syncUrl.trim() || defaultSyncServerUrl();

  const commitSyncSettings = (nextEnabled = syncEnabled): void => {
    const resolvedUrl = effectiveSyncUrl();
    if (!syncUrl.trim() && resolvedUrl) setSyncUrl(resolvedUrl);
    useWorkspace.getState().updateSyncConfig({
      enabled: nextEnabled,
      serverUrl: resolvedUrl,
      token: syncToken.trim(),
    });
  };

  const handleTestConnection = async (): Promise<void> => {
    if (testingSync) return;
    setTestingSync(true);
    setSyncFeedback(null);
    const resolvedUrl = effectiveSyncUrl();
    if (!syncUrl.trim() && resolvedUrl) setSyncUrl(resolvedUrl);
    commitSyncSettings(syncEnabled);
    try {
      const res = await testSyncConnection({ serverUrl: resolvedUrl, token: syncToken });
      if (res.ok) {
        setSyncFeedback({ ok: true, text: tr("Connected to Cloudflare Sync Worker.", "已成功连接到 Cloudflare 同步服务。") });
      } else {
        setSyncFeedback({ ok: false, text: res.error || tr("Connection failed", "连接失败") });
      }
    } finally {
      setTestingSync(false);
    }
  };

  const handleSyncNow = async (): Promise<void> => {
    setSyncFeedback(null);
    const resolvedUrl = effectiveSyncUrl();
    const cleanToken = syncToken.trim().replace(/[\r\n\s]+/g, "");
    if (!resolvedUrl) {
      setSyncFeedback({ ok: false, text: tr("Please enter your Cloudflare Worker URL.", "请填写 Cloudflare Worker 地址。") });
      return;
    }
    if (cleanToken.length < 8) {
      setSyncFeedback({ ok: false, text: tr("Sync token must be at least 8 characters.", "同步密钥长度至少为 8 位，请完整粘贴 SYNC_TOKEN。") });
      return;
    }
    setSyncUrl(resolvedUrl);
    setSyncToken(cleanToken);
    setSyncEnabled(true);
    useWorkspace.getState().updateSyncConfig({ enabled: true, serverUrl: resolvedUrl, token: cleanToken });
    const ok = await useWorkspace.getState().syncNow(false);
    if (ok) {
      setSyncFeedback({ ok: true, text: tr("Workspace synced successfully.", "工作区已同步完成。") });
    } else {
      const err = useWorkspace.getState().syncStatus.lastError || tr("Sync could not complete. Check your network and token.", "同步未能完成，请检查网络连接或密钥是否正确。");
      setSyncFeedback({ ok: false, text: err });
    }
  };

  const lastSyncLabel = syncStatus.lastSyncAt
    ? new Date(syncStatus.lastSyncAt).toLocaleString()
    : tr("Never synced", "尚未同步");
  const currentRev = currentDoc?.id ? getSyncMetaSnapshot().boardRevs[currentDoc.id] : undefined;

  const handleForcePull = async (): Promise<void> => {
    setSyncFeedback(null);
    const resolvedUrl = effectiveSyncUrl();
    const cleanToken = syncToken.trim().replace(/[\r\n\s]+/g, "");
    if (!resolvedUrl || cleanToken.length < 8) {
      setSyncFeedback({ ok: false, text: tr("Enter Worker URL and Sync Token first.", "请先填写 Worker 地址和同步密钥。") });
      return;
    }
    setSyncUrl(resolvedUrl);
    setSyncToken(cleanToken);
    setSyncEnabled(true);
    useWorkspace.getState().updateSyncConfig({ enabled: true, serverUrl: resolvedUrl, token: cleanToken });
    const ok = await useWorkspace.getState().forcePullFromCloud();
    if (ok) {
      setSyncFeedback({ ok: true, text: tr("Forced pull completed — local workspace now matches cloud.", "已从云端强制拉取最新版本。") });
    } else {
      const err = useWorkspace.getState().syncStatus.lastError || tr("Force pull failed.", "强制拉取失败。");
      setSyncFeedback({ ok: false, text: err });
    }
  };

  const handleCopyQuickLink = async (): Promise<void> => {
    const url = buildQuickConnectUrl(effectiveSyncUrl(), syncToken);
    if (!url) {
      setSyncFeedback({ ok: false, text: tr("Enter Worker URL and Sync Token first.", "请先填写 Worker 地址和同步密钥。") });
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setSyncFeedback({
        ok: true,
        text: tr("Quick-connect link copied! Open it on iPhone to auto-fill & sync.", "已复制手机一键同步链接！在 iPhone 打开即可自动填好配置并同步。"),
      });
    } catch {
      setSyncFeedback({ ok: false, text: tr("Could not copy to clipboard.", "复制到剪贴板失败。") });
    }
  };

  return (
    <DialogShell onClose={onClose} className="settings-dialog" width={540}>
      <div className="settings-body">
        <div className="settings-head">
          <h2>{tr("Settings", "设置")}</h2>
          {info?.version && <span className="settings-version">SuperNote v{info.version}</span>}
        </div>

        <section className="settings-section settings-row">
          <div className="settings-label">{tr("Language", "语言")}</div>
          <div className="settings-segmented" role="group" aria-label={tr("Language", "语言")}>
            {(["en", "zh-CN"] as const).map(code => (
              <button key={code} type="button" lang={code} aria-pressed={language === code}
                className={`settings-seg-btn${language === code ? " is-active" : ""}`}
                onClick={() => void useWorkspace.getState().setLanguage(code)}>
                {code === "en" ? "English" : "简体中文"}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-label">
                <Cloud size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
                {tr("Cloud Sync (Cloudflare)", "云端多设备同步（Cloudflare）")}
              </div>
              <div className="settings-desc">
                {tr(
                  "Sync boards, Markdown notes, images, PDFs & EPUBs across Mac, Windows and iPhone PWA.",
                  "通过你自己的 Cloudflare Workers + D1 + R2 在 Mac、Windows 与 iPhone PWA 间同步画板、笔记与附件。",
                )}
              </div>
            </div>
            <div className="settings-segmented" role="group" aria-label={tr("Cloud sync toggle", "云端同步开关")}>
              <button
                type="button"
                className={`settings-seg-btn${!syncEnabled ? " is-active" : ""}`}
                onClick={() => {
                  setSyncEnabled(false);
                  commitSyncSettings(false);
                }}
              >
                {tr("Off", "关闭")}
              </button>
              <button
                type="button"
                className={`settings-seg-btn${syncEnabled ? " is-active" : ""}`}
                onClick={() => {
                  setSyncEnabled(true);
                  commitSyncSettings(true);
                }}
              >
                {tr("On", "开启")}
              </button>
            </div>
          </div>

          <div className="settings-sync-fields">
            <label className="settings-field">
              <span>{tr("Worker URL", "同步服务地址 (Worker URL)")}</span>
              <input
                type="url"
                className="text-input"
                value={syncUrl}
                placeholder="https://supernote-sync.your-name.workers.dev"
                onChange={(e) => setSyncUrl(e.target.value)}
                onBlur={() => commitSyncSettings(syncEnabled)}
              />
            </label>
            <label className="settings-field">
              <span>{tr("Sync Token", "同步密钥 (SYNC_TOKEN)")}</span>
              <input
                type="password"
                className="text-input"
                value={syncToken}
                placeholder={tr("Paste your SYNC_TOKEN secret…", "输入部署时设置的 SYNC_TOKEN…")}
                onChange={(e) => setSyncToken(e.target.value)}
                onBlur={() => commitSyncSettings(syncEnabled)}
              />
            </label>
            <div className="settings-sync-meta">
              <span>{tr("Last sync:", "上次同步：")} {lastSyncLabel}</span>
              {currentDoc?.id && (
                <span> · {tr("Board:", "当前画板：")} <code>{currentDoc.id}</code>{currentRev ? ` (rev #${currentRev})` : ""}</span>
              )}
            </div>
            {isWeb && (
              <div className="settings-sync-meta">
                {tr(
                  "iOS tip: Safari and Home Screen PWA use separate storage. After adding to Home Screen, open from the icon and tap “Save & sync now” once.",
                  "iOS 提示：Safari 网页与主屏幕 PWA 图标的存储相互独立；添加到主屏幕后，请从桌面图标打开并在此点一次「保存并立即同步」。",
                )}
              </div>
            )}
            {(syncFeedback || syncStatus.lastError) && (
              <div className={`settings-sync-feedback ${syncFeedback ? (syncFeedback.ok ? "is-ok" : "is-err") : "is-err"}`}>
                {syncFeedback ? syncFeedback.text : syncStatus.lastError}
              </div>
            )}
            <div className="settings-path-actions">
              <button
                type="button"
                className="btn"
                disabled={testingSync}
                onClick={() => void handleTestConnection()}
              >
                <span>{testingSync ? tr("Testing…", "测试中…") : tr("Test connection", "测试连接")}</span>
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={syncStatus.state === "syncing"}
                onClick={() => void handleSyncNow()}
              >
                <RefreshCw size={14} className={syncStatus.state === "syncing" ? "spin" : ""} />
                <span>{syncStatus.state === "syncing" ? tr("Syncing…", "正在同步…") : tr("Save & sync now", "保存并立即同步")}</span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={syncStatus.state === "syncing"}
                title={tr("Overwrite local cache with the latest cloud version", "忽略本地缓存，直接从云端强制拉取最新版本")}
                onClick={() => void handleForcePull()}
              >
                <span>{tr("Force pull cloud", "从云端强制拉取")}</span>
              </button>
              {!isWeb && (
                <button
                  type="button"
                  className="btn"
                  title={tr("Copy a one-tap link to configure your iPhone PWA", "复制带配置参数的链接，发到 iPhone 打开即可免手输一键同步")}
                  onClick={() => void handleCopyQuickLink()}
                >
                  <Copy size={14} />
                  <span>{tr("Copy iPhone link", "复制手机配置链接")}</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {!isWeb ? (
          <section className="settings-section">
            <div className="settings-label">{tr("Workspace folder", "本地存储路径")}</div>
            <p className="settings-desc">
              {tr("Boards, sub-boards, Markdown files and images are saved here.", "所有画板、子文件夹、Markdown 笔记（.md）与图片附件均保存在这个本地目录中。")}
            </p>
            <div className="settings-path-box" title={info?.workspaceDir ?? ""}>
              <code>{info?.workspaceDir ?? tr("Loading…", "正在读取…")}</code>
            </div>
            <div className="settings-path-actions">
              <button
                type="button"
                className="btn"
                onClick={() => void window.mila?.workspace.reveal()}
              >
                <FolderOpen size={14} />
                <span>{tr("Open folder", "打开文件夹")}</span>
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={choosingDir}
                onClick={() => void chooseStorageDir()}
              >
                <FolderSync size={14} />
                <span>{choosingDir ? tr("Switching…", "正在切换…") : tr("Change folder…", "更改存储路径…")}</span>
              </button>
            </div>
          </section>
        ) : (
          <section className="settings-section">
            <div className="settings-label">{tr("iPhone / PWA Offline Storage", "iPhone / PWA 离线存储")}</div>
            <p className="settings-desc">
              {tr(
                "Notes and viewed files are cached locally in IndexedDB. On iPhone Safari, tap Share → Add to Home Screen for a full-screen app experience.",
                "笔记和已查看的附件缓存在本机 IndexedDB 中。在 iPhone Safari 点击「分享 → 添加到主屏幕」即可像原生 App 一样全屏使用。",
              )}
            </p>
          </section>
        )}

        <section className="settings-section">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-label">{tr("Appearance", "界面外观")}</div>
              <div className="settings-desc">{tr("Choose a light or dark theme", "在亮色纸面与暗色黑曜石风格间即时切换")}</div>
            </div>
            <div className="settings-segmented" role="group" aria-label={tr("Appearance", "界面外观")}>
              <button
                type="button"
                className={`settings-seg-btn${theme === "light" ? " is-active" : ""}`}
                onClick={() => pickTheme("light")}
              >
                <Sun size={14} />
                <span>{tr("Light", "亮色")}</span>
              </button>
              <button
                type="button"
                className={`settings-seg-btn${theme === "dark" ? " is-active" : ""}`}
                onClick={() => pickTheme("dark")}
              >
                <Moon size={14} />
                <span>{tr("Dark", "暗色")}</span>
              </button>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-label">{tr("Canvas background", "画板背景")}</div>
              <div className="settings-desc">{tr("Applies to all boards", "应用到所有画板")}</div>
            </div>
            <div className="settings-segmented" role="group" aria-label={tr("Canvas background", "画板背景")}>
              {(["solid", "dots"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={value === background}
                  className={`settings-seg-btn${background === value ? " is-active" : ""}`}
                  onClick={() => useWorkspace.getState().setCanvasBackground(value)}>
                  <span aria-hidden="true" className={`bg-sample ${value}`} />
                  {value === "solid" ? tr("Solid", "纯色") : tr("Dots", "暗点")}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-label">{tr("Interface zoom", "界面缩放")}</div>
              <div className="settings-desc">{tr("Ctrl + / − / 0 to zoom or reset", "也可随时使用 Ctrl + / - / 0 快捷调整")}</div>
            </div>
            <div className="settings-zoom-ctrl" role="group" aria-label={tr("Interface zoom", "界面缩放")}>
              <button
                type="button"
                className="settings-zoom-btn"
                title={tr("Zoom out (Ctrl −)", "缩小界面 (Ctrl -)")}
                aria-label={tr("Zoom out", "缩小界面")}
                disabled={zoomFactor <= 0.61}
                onClick={() => updateZoom(zoomFactor - 0.1)}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="settings-zoom-val"
                title={tr("Reset to 100% (Ctrl 0)", "恢复 100% (Ctrl 0)")}
                onClick={() => updateZoom(1)}
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                className="settings-zoom-btn"
                title={tr("Zoom in (Ctrl +)", "放大界面 (Ctrl +)")}
                aria-label={tr("Zoom in", "放大界面")}
                disabled={zoomFactor >= 1.79}
                onClick={() => updateZoom(zoomFactor + 0.1)}
              >
                <Plus size={13} />
              </button>
            </div>
          </div>
        </section>
      </div>
    </DialogShell>
  );
}
