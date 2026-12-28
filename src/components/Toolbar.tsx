import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  CalendarDays,
  CheckSquare,
  CircleHelp,
  Columns3,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  MoveRight,
  Settings,
  StickyNote,
  X,
} from "lucide-react";
import { selectCamera, useWorkspace, type ToolCardType } from "../store/useWorkspace";
import { createDropIndicator, DEFAULT_CAMERA, probeDrop, type ToolSnap } from "./Canvas";
import { SettingsDialog } from "./Overlays";

type ToolId = ToolCardType | "column";
type GhostId = ToolId | "connector";

const TOOLS: Array<{ id: ToolId; label: string; title: string; ghost: string; icon: typeof StickyNote }> = [
  { id: "note", label: "便签", title: "按住拖到画布上：新建便签", ghost: "新建便签", icon: StickyNote },
  {
    id: "doc",
    label: "笔记",
    title: "按住拖到画布上：新建长笔记（Markdown、图片、数学公式；双击卡片打开独立页面）",
    ghost: "新建笔记",
    icon: FileText,
  },
  { id: "todo", label: "待办", title: "按住拖到画布上：新建待办清单", ghost: "新建待办清单", icon: CheckSquare },
  { id: "calendar", label: "日历", title: "拖到画布上新建日历，点击日期写下当天安排", ghost: "新建日历", icon: CalendarDays },
  { id: "link", label: "链接", title: "按住拖到画布上：新建链接卡片", ghost: "新建链接卡片", icon: Link2 },
  {
    id: "folder",
    label: "文件夹",
    title: "按住拖到画布上：新建文件夹画板（大图标 + 名字，点击名字重命名，双击进入）",
    ghost: "新建文件夹",
    icon: FolderPlus,
  },
  { id: "column", label: "分组", title: "按住拖到画布上：新建分组", ghost: "新建分组", icon: Columns3 },
  { id: "image", label: "图片", title: "按住拖到画布上：选择并放置一张图片", ghost: "选择图片…", icon: ImageIcon },
];

const CONNECTOR_TOOL = { id: "connector" as const, label: "连线", ghost: "新建连线", icon: MoveRight };

const HINT = (label: string): string => `按住左侧的「${label}」拖到画布上松手，就能放到想放的位置`;

export function Toolbar({ toolSnap }: { toolSnap: React.RefObject<ToolSnap | null> }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [ghost, setGhost] = useState<{ type: GhostId; x: number; y: number } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cancelRef.current?.(), []);

  /**
   * Tools are drag-only: press one on the left rail, drag it over the canvas and release where it should go.
   * A plain click never creates anything — it only shows a short hint so nobody wonders why nothing happened.
   */
  const startToolDrag = (event: ReactPointerEvent<HTMLButtonElement>, tool: (typeof TOOLS)[number]): void => {
    if (event.button !== 0) return;
    cancelRef.current?.();
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    let lastX = startX;
    let lastY = startY;
    let moved = false;
    const indicator = createDropIndicator();

    const onMove = (ev: PointerEvent): void => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!moved) {
        if (Math.hypot(lastX - startX, lastY - startY) <= 4) return;
        moved = true;
        document.body.classList.add("is-dragging-tool");
      }
      ev.preventDefault();
      setGhost({ type: tool.id, x: lastX, y: lastY });

      // Show where a card would land: ring + insertion line when hovering an expanded column.
      const under = document.elementFromPoint(lastX, lastY) as HTMLElement | null;
      const overCanvas = Boolean(under?.closest(".canvas")) && !under?.closest(".zoom-bar");
      const target = overCanvas && tool.id !== "column" ? probeDrop(lastX, lastY, null) : null;
      if (target) indicator.show(target);
      else indicator.clear();
      const rect = under?.closest(".canvas")?.getBoundingClientRect();
      const cam = selectCamera(useWorkspace.getState()) ?? DEFAULT_CAMERA;
      if (rect && overCanvas && target?.kind !== "column") {
        toolSnap.current?.(tool.id, (lastX - rect.left - cam.x) / cam.zoom, (lastY - rect.top - cam.y) / cam.zoom, ev.altKey, true);
      } else toolSnap.current?.(tool.id, 0, 0, true, false);
    };

    const finish = (commit: boolean, bypass = false): void => {
      toolSnap.current?.(tool.id, 0, 0, true, false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      cancelRef.current = null;
      indicator.clear();
      document.body.classList.remove("is-dragging-tool");
      setGhost(null);

      const store = useWorkspace.getState();
      if (!moved) {
        if (commit) store.showToast(HINT(tool.label));
        return;
      }
      if (!commit) return;

      const canvas = document.querySelector<HTMLElement>(".canvas");
      const under = document.elementFromPoint(lastX, lastY) as HTMLElement | null;
      if (!canvas || !under?.closest(".canvas") || under.closest(".zoom-bar")) return; // released outside the canvas: cancel
      const rect = canvas.getBoundingClientRect();
      const cam = selectCamera(store) ?? DEFAULT_CAMERA;
      const worldX = (lastX - rect.left - cam.x) / cam.zoom;
      const worldY = (lastY - rect.top - cam.y) / cam.zoom;

      const point = toolSnap.current?.(tool.id, worldX, worldY, bypass, false) ?? { x: worldX, y: worldY };
      if (tool.id === "column") {
        store.addColumnAt(point.x, point.y, true);
        return;
      }
      // Re-probe at the release point so the card lands in the column under the pointer (if any).
      const target = probeDrop(lastX, lastY, null);
      if (target.kind === "column") {
        void useWorkspace.getState().addCardToColumn(target.columnId, tool.id as ToolCardType, target.index);
      } else {
        void useWorkspace.getState().addFreeCardAt(tool.id as ToolCardType, point.x, point.y);
      }
    };

    const onUp = (ev: PointerEvent): void => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      finish(true, ev.altKey);
    };
    const onCancel = (): void => finish(false);
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      }
    };

    cancelRef.current = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  const hintFromKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, tool: (typeof TOOLS)[number]): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    useWorkspace.getState().showToast(HINT(tool.label));
  };

  const addConnectorAtCenter = (): void => {
    const canvas = document.querySelector<HTMLElement>(".canvas");
    if (!canvas) return;
    const cam = selectCamera(useWorkspace.getState()) ?? DEFAULT_CAMERA;
    useWorkspace.getState().addFreeConnector((canvas.clientWidth / 2 - cam.x) / cam.zoom,
      (canvas.clientHeight / 2 - cam.y) / cam.zoom);
  };

  const startConnectorDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    cancelRef.current?.();
    event.preventDefault();
    event.stopPropagation();
    const start = { x: event.clientX, y: event.clientY };
    let last = start;
    let moved = false;
    const move = (ev: PointerEvent) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!moved && Math.hypot(last.x - start.x, last.y - start.y) <= 4) return;
      moved = true;
      ev.preventDefault();
      document.body.classList.add("is-dragging-tool");
      setGhost({ type: "connector", ...last });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("is-dragging-tool");
      setGhost(null);
      cancelRef.current = null;
      if (!commit) return;
      if (!moved) { addConnectorAtCenter(); return; }
      const canvas = document.querySelector<HTMLElement>(".canvas");
      const under = document.elementFromPoint(last.x, last.y) as HTMLElement | null;
      if (!canvas || !under?.closest(".canvas") || under.closest(".zoom-bar")) return;
      const rect = canvas.getBoundingClientRect();
      const cam = selectCamera(useWorkspace.getState()) ?? DEFAULT_CAMERA;
      useWorkspace.getState().addFreeConnector((last.x - rect.left - cam.x) / cam.zoom,
        (last.y - rect.top - cam.y) / cam.zoom);
    };
    const up = (ev: PointerEvent) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (Math.hypot(last.x - start.x, last.y - start.y) > 4) moved = true;
      finish(true);
    };
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    };
    cancelRef.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const ghostTool = ghost
    ? ghost.type === "connector" ? CONNECTOR_TOOL : TOOLS.find((tool) => tool.id === ghost.type) ?? null
    : null;

  return (
    <>
      <aside className="toolbar" aria-label="画布工具">
        <div className="toolbar-tools">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                className="tool-btn"
                title={tool.title}
                aria-label={tool.title}
                onPointerDown={(event) => startToolDrag(event, tool)}
                onKeyDown={(event) => hintFromKeyboard(event, tool)}
              >
                <span className="tool-icon">
                  <Icon size={19} strokeWidth={1.8} />
                </span>
                <span className="tool-label">{tool.label}</span>
              </button>
            );
          })}
          <button type="button" className="tool-btn tool-connector" title="单击或拖到画布上新建连线" aria-label="新建连线"
            onPointerDown={startConnectorDrag}
            onClick={(event) => { if (event.detail === 0) addConnectorAtCenter(); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") { event.preventDefault(); addConnectorAtCenter(); }
            }}>
            <span className="tool-icon"><MoveRight size={19} strokeWidth={1.8} /></span>
            <span className="tool-label">连线</span>
          </button>
        </div>
        <div className="toolbar-bottom">
          <button
            type="button"
            className={`tool-btn tool-settings${settingsOpen ? " is-active" : ""}`}
            title="设置（存储路径、外观与界面缩放）"
            aria-label="设置"
            aria-expanded={settingsOpen}
            onClick={() => {
              setHelpOpen(false);
              setSettingsOpen(true);
            }}
          >
            <span className="tool-icon">
              <Settings size={19} strokeWidth={1.8} />
            </span>
            <span className="tool-label">设置</span>
          </button>
          <button
            type="button"
            className="tool-btn tool-help"
            title="快捷键与操作提示"
            aria-label="快捷键与操作提示"
            onClick={() => setHelpOpen((v) => !v)}
          >
            <span className="tool-icon">
              <CircleHelp size={19} strokeWidth={1.8} />
            </span>
            <span className="tool-label">帮助</span>
          </button>
        </div>
      </aside>
      {helpOpen && (
        <div className="toolbar-help-popover" role="dialog" aria-label="快捷键与操作提示">
          <button type="button" className="help-close" aria-label="关闭" onClick={() => setHelpOpen(false)}>
            <X size={15} />
          </button>
          <h4>怎么用</h4>
          <ul>
            <li><b>从左侧按住工具拖到画布上松手</b>：便签 / 笔记 / 待办 / 日历 / 链接 / 文件夹 / 分组 / 图片，落在你松手的位置；拖到分组上会直接加进该分组（单击工具不会生成）</li>
            <li><b>日历</b>：点日期直接写安排、勾选待办，带圆点的日期已有记录。每个日历的安排单独保存。</li>
            <li><b>笔记（长文）</b>：双击笔记卡片（或点卡片上的「打开」）进入独立页面，左边写 Markdown、右边实时预览；支持标题、列表、表格、代码块，插入或直接拖入图片，以及 <b>$...$</b> 行内公式和 <b>$$...$$</b> 独立公式；返回画板自动保存</li>
            <li><b>把电脑里的图片直接拖进画布</b>：松开就变成图片卡片，可在下方写说明，按住图片即可拖动；拖到分组里会放进分组（支持 png / jpg / gif / webp / svg / bmp / avif，可一次拖多张）</li>
            <li><b>双击</b>画布空白处：新建便签</li>
            <li><b>双击</b>文件夹图标：进入下一层画布</li>
            <li><b>单击文件夹名字</b>：就地重命名（回车或点别处保存，Esc 取消）</li>
            <li><b>直接按住卡片拖动</b>：自由摆放，图片也一样。双击便签进入文字编辑。</li>
            <li><b>卡片拖进 / 拖出分组</b>：也可以直接拖动分组标题来移动整个分组</li>
            <li><b>连线</b>：单击或拖动左侧的连线工具创建连线，再拖动两端连接对象，拖动中间的点调整弧度。按 Delete 删除，右键可修改样式或反向。</li>
            <li><b>右键文件夹 → 更换图标</b>：160 个内置图标分成 10 大类，也可以用自己的图片当图标</li>
            <li><b>右键</b>卡片 / 分组：换颜色、复制、重命名、删除</li>
            <li><b>文件夹 / 卡片自动对齐</b>：拖动文件夹靠近其他文件夹时会自动并排/并列磁吸对齐并显示参考线（按住 <b>Alt</b> 暂时关闭吸附）</li>
            <li><b>直接左键拖空白处框选</b>（也支持 <b>Ctrl / Shift + 单击</b> 加选、<b>Ctrl+A</b> 全选）：可同时选中多个文件夹、卡片与分组，进行<b>批量拖动、等距排列、网格排版、批量换色、批量复制 (Ctrl+D) 与批量删除 (Delete)</b></li>
            <li><b>Delete</b> 删除选中，<b>Ctrl+Z</b> 撤销，方向键微调位置</li>
            <li><b>右键拖动 / 中键拖动 / 空格 + 左键拖动</b>：平移画布</li>
            <li><b>滚轮</b>平移，<b>Ctrl + 滚轮</b> 缩放画布；<b>Ctrl + +/-</b> 调整整个界面缩放，<b>Ctrl + 0</b> 恢复 100%</li>
          </ul>
        </div>
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {ghost && ghostTool && (
        <div className="tool-drag-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          <span className="tool-drag-ghost-icon">
            <ghostTool.icon size={15} strokeWidth={1.9} />
          </span>
          <span className="tool-drag-ghost-label">{ghostTool.ghost}</span>
        </div>
      )}
    </>
  );
}
