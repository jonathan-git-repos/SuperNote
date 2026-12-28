import { type PointerEvent as ReactPointerEvent } from "react";
import { Minus, Plus } from "lucide-react";
import type { Card, Column, ColumnTone } from "../types";
import { useItemResize } from "./useItemResize";
import { useWorkspace } from "../store/useWorkspace";
import { CardView, ConnectHandles } from "./Cards";
import { Editable } from "./Editable";

interface ColumnViewProps {
  column: Column;
  selected: boolean;
  selectedCardId?: string;
  onDragStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function ColumnView({ column, selected, selectedCardId, onDragStart }: ColumnViewProps) {
  const resize = useItemResize({ column });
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

  return (
    <section
      className={`column tone-${column.tone}${column.collapsed ? " is-collapsed" : ""}${selected ? " is-selected" : ""}`}
      data-column-id={column.id}
      {...resize.attributes}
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
          <ColumnSlot key={card.id} card={card} columnId={column.id} selected={selectedCardId === card.id} />
        ))}
      </div>
      {resize.handles}
    </section>
  );
}

function ColumnSlot({ card, columnId, selected }: { card: Card; columnId: string; selected: boolean }) {
  const resize = useItemResize({ card, columnId });
  return (
    <div className={`column-card-slot${selected ? " selected" : ""}`} data-card-id={card.id} {...resize.attributes}>
      <CardView card={card} columnId={columnId} free={false} />
      {resize.handles}
    </div>
  );
}

export type { ColumnTone };
