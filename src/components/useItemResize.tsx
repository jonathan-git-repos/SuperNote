import { tr } from "../lib/i18n";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { COLUMN_WIDTH, COLUMN_MIN_WIDTH, FOLDER_INSET, FOLDER_SIZE, NOTE_WIDTH, round } from "../lib/model";
import { selectCamera, useWorkspace } from "../store/useWorkspace";
import type { Card, Column, FreeCard } from "../types";

type Target = { free: FreeCard } | { column: Column } | { card: Card; columnId: string };
type Size = { width?: number; height?: number; x?: number; y?: number };



export function useItemResize(target: Target) {
  const [preview, setPreview] = useState<Size | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  const free = "free" in target ? target.free : undefined;
  const column = "column" in target ? target.column : undefined;
  const nested = "card" in target;
  const card = nested ? target.card : free?.card;
  const tile = !!free && (card?.type === "folder" || card?.type === "pdf");
  const pos = column ?? free;
  const id = column?.id ?? card!.id;
  const resizable = card?.type === "note" || card?.type === "image";
  const height = card?.type === "note" ? preview?.height ?? card.height : undefined;
  const style: CSSProperties = {
    left: preview?.x ?? pos?.x, top: preview?.y ?? pos?.y,
    width: column ? COLUMN_WIDTH : tile ? FOLDER_SIZE :
      !resizable ? (nested ? undefined : COLUMN_WIDTH) :
      preview?.width ?? pos?.width ?? (nested ? card?.columnWidth : NOTE_WIDTH),
    height: tile ? undefined : height,
    ...(tile && { "--tile-height": (height ?? 92) + "px", "--tile-inset": FOLDER_INSET + "px" }),
  };

  const save = (size: Size) => {
    useWorkspace.getState().applyChange((board) => {
      if (nested) {
        const item = board.columns.find((c) => c.id === target.columnId)?.cards.find((c) => c.id === id);
        if (!item) return;
        if ("width" in size) item.columnWidth = size.width;
        if ("height" in size) item.height = size.height;
        return;
      }
      const item = column ? board.columns.find((c) => c.id === id) : board.freeCards.find((f) => f.card.id === id);
      if (!item) return;
      if (size.x !== undefined) item.x = size.x;
      if (size.y !== undefined) item.y = size.y;
      if (size.width !== undefined) item.width = size.width;
      if ("height" in size) ("card" in item ? item.card : item).height = size.height;
    });
  };

  const start = (event: ReactPointerEvent<HTMLSpanElement>, dir: string) => {
    if (event.button !== 0 || cleanup.current || event.currentTarget.closest(".space-pan")) return;
    event.preventDefault();
    event.stopPropagation();
    const frame = event.currentTarget.parentElement!;
    const host = frame.parentElement!;
    const active = document.activeElement;
    if (active instanceof HTMLElement && (active.isContentEditable || active instanceof HTMLInputElement)) active.blur();
    const state = useWorkspace.getState();
    state.select(column ? { kind: "column", id } : { kind: "card", id, columnId: nested ? target.columnId : undefined });
    const zoom = selectCamera(state)?.zoom || 1;
    const x = event.clientX, y = event.clientY;
    const w = host.offsetWidth, h = tile ? frame.offsetHeight : host.offsetHeight;
    const minWidth = column ? COLUMN_MIN_WIDTH : card?.type === "calendar" ? 218 :
      tile ? 2 * FOLDER_INSET + 52 : card?.type === "note" ? 100 : 144;
    const minHeight = column ? 104 : card?.type === "calendar" ? 236 : tile ? 52 : card?.type === "folder" ? 64 : 46;
    const parent = host.parentElement!;
    const padding = getComputedStyle(parent);
    const maxWidth = nested ? parent.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight) : Infinity;
    const west = dir.includes("w"), north = dir.includes("n");
    let size: Size | null = null;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== event.pointerId) return;
      const dx = ev.clientX - x, dy = ev.clientY - y;
      if (!size && Math.hypot(dx, dy) < 2) return;
      size = {};
      if (card?.type === "image") {
        const image = host.querySelector<HTMLImageElement>(".image-wrap img");
        const ratio = image?.naturalWidth && image.naturalHeight ? image.naturalHeight / image.naturalWidth : h / w;
        const delta = (dx + dy * ratio) / (1 + ratio * ratio) / zoom;
        size.width = round(Math.min(maxWidth, Math.max(minWidth, w + delta)));
      } else if ((west || dir.includes("e")) && dx !== 0) {
        size.width = round(Math.min(maxWidth, Math.max(minWidth, w + (west ? -dx : dx) / zoom)));
        if (west && pos) size.x = round(pos.x + w - size.width);
      }
      if (card?.type !== "image" && (north || dir.includes("s")) && dy !== 0) {
        size.height = round(Math.max(minHeight, h + (north ? -dy : dy) / zoom));
        if (north && pos) size.y = round(pos.y + h - size.height);
      }
      setPreview(size);
    };
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("resizing-item");
      document.body.style.removeProperty("--resize-cursor");
      cleanup.current = null;
    };
    const cancel = () => { finish(); setPreview(null); };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== event.pointerId) return;
      finish();
      setPreview(null);
      if (size) save(size);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    };
    cleanup.current = finish;
    document.body.style.setProperty("--resize-cursor", dir + "-resize");
    document.body.classList.add("resizing-item");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
  };

  const edges = ["se"];
  return {
    attributes: { style, "data-sized": !tile && height ? "true" : undefined, "data-resizing": preview ? "true" : undefined },
    handles: (
      !resizable ? null : <div className="resize-frame" aria-hidden="true" onDoubleClick={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        save(nested ? { height: undefined, width: undefined } : { height: undefined });
      }}>
        {edges.map((dir) => (
          <span key={dir} className={"resize-handle resize-" + dir} data-dir={dir}
            style={{ cursor: dir + "-resize" }} title={tr("Drag to resize. Double-click to restore automatic height.", "拖动调整大小，双击恢复自动高度")}
            onPointerDown={(event) => start(event, dir)} />
        ))}
      </div>
    ),
  };
}
