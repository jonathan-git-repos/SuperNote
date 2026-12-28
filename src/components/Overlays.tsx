import { tr, isChinese } from "../lib/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Folder as FolderIcon, FolderOpen, FolderSync, ImagePlus, Minus, Moon, Plus, Sun, Trash2, X } from "lucide-react";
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
          <h2>{tr("Change folder icon", "给文件夹换个图标")}</h2>
          <p className="dialog-desc">
            {tr("Choose from 160 icons in 10 categories or use an image. Your folder name and contents stay the same.", "160 个内置图标分成 10 大类；也可以选一张自己的图片当图标。名字和里面的内容都不会变。")}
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
  const language = useWorkspace((s) => s.language);
  const theme = useWorkspace((s) => s.theme);
  const background = useWorkspace((s) => s.canvasBackground);
  const [choosingDir, setChoosingDir] = useState(false);
  const [zoomFactor, setZoomFactor] = useState<number>(1);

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
