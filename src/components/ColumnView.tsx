import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { Minus, Plus } from "lucide-react";
import type { Column, ColumnTone } from "../types";
import { clamp, COLUMN_MAX_WIDTH, COLUMN_MIN_WIDTH } from "../lib/model";
import { selectCamera, useWorkspace } from "../store/useWorkspace";
import { CardView, ConnectHandles } from "./Cards";
import { Editable } from "./Editable";

interface ColumnViewProps {
  column: Column;
  selected: boolean;
  selectedCardId?: string;
  onDragStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function ColumnView({ column, selected, selectedCardId, onDragStart }: ColumnViewProps) {
  const colRef = useRef<HTMLElement>(null);
  const st = useWorkspace.getState;

  /**
   * Grab the header anywhere — dot, empty space or the title — and drag to move the whole column.
   * A press that doesn't move stays a normal click, so clicking the title still edits it.
   */
  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button")) return;
    if (document.querySelector(".canvas.space-pan")) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      st().toggleSelectColumn(column.id);
      return;
    }
    onDragStart(event);
  };

  const startResize = (event: ReactPointerEvent): void => {
    if (event.button !== 0) return;
    if (document.querySelector(".canvas.space-pan")) return;
    event.preventDefault();
    event.stopPropagation();
    const el = colRef.current;
    if (!el) return;
    const cam = selectCamera(st()) ?? { x: 0, y: 0, zoom: 1 };
    const zoom = cam.zoom || 1;
    const startX = event.clientX;
    const origWidth = column.width;
    let width = origWidth;
    let moved = false;
    el.classList.add("is-resizing");
    const onMove = (ev: PointerEvent): void => {
      width = clamp(origWidth + (ev.clientX - startX) / zoom, COLUMN_MIN_WIDTH, COLUMN_MAX_WIDTH);
      if (Math.abs(width - origWidth) > 1) moved = true;
      el.style.width = `${width}px`;
      // Connectors attached to cards in this column follow the live resize.
      window.dispatchEvent(new Event("mila:layout"));
    };
    const onUp = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      el.classList.remove("is-resizing");
      if (moved) st().resizeColumn(column.id, width);
      else el.style.width = `${origWidth}px`;
      window.dispatchEvent(new Event("mila:layout"));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <section
      ref={colRef}
      className={`column tone-${column.tone}${column.collapsed ? " is-collapsed" : ""}${selected ? " is-selected" : ""}`}
      data-column-id={column.id}
      style={{ left: column.x, top: column.y, width: column.width }}
      aria-label={`分组：${column.title}`}
    >
      <ConnectHandles />
      <header className="column-header" onPointerDown={onHeaderPointerDown} title="按住拖动分组；右键设置分组">
        <span className="col-dot" />
        <div className="col-heading">
          <Editable
            className="col-title"
            value={column.title}
            placeholder="分组名称"
            singleLine
            ariaLabel="分组名称"
            onFocus={() => st().beginEdit()}
            onBlur={() => st().endEdit()}
            onCommit={(value) =>
              st().applyChange(
                (board) => {
                  const col = board.columns.find((c) => c.id === column.id);
                  if (col) col.title = value.trim() || "未命名分组";
                },
                { textEdit: true },
              )
            }
          />
          {column.cards.length > 0 && <span className="col-count">{column.cards.length} 张卡片</span>}
        </div>
        <button
          type="button"
          className="col-icon-btn col-collapse"
          title={column.collapsed ? "展开分组" : "折叠分组"}
          aria-label={column.collapsed ? "展开分组" : "折叠分组"}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => st().toggleColumnCollapsed(column.id)}
        >
          {column.collapsed ? <Plus size={15} /> : <Minus size={15} />}
        </button>
      </header>

      <div
        className="column-cards"
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement;
          if (target === event.currentTarget || target.classList.contains("column-empty")) {
            event.preventDefault();
            event.stopPropagation();
            void st().addCardToColumn(column.id, "note");
          }
        }}
      >
        {column.cards.length === 0 && <div className="column-empty">把卡片拖到这里，或双击新建便签</div>}
        {column.cards.map((card) => (
          <div
            key={card.id}
            className={`column-card-slot${selectedCardId === card.id ? " selected" : ""}`}
            data-card-id={card.id}
          >
            <CardView card={card} columnId={column.id} free={false} />
          </div>
        ))}
      </div>

      <div
        className="column-resize"
        role="separator"
        aria-label="拖动调整分组宽度"
        title="拖动调整分组宽度"
        onPointerDown={startResize}
      />
    </section>
  );
}

export type { ColumnTone };
