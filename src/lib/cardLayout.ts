import { COLUMN_GAP, round } from "./model";

/** Bounds of a movable card, folder tile or column, in board coordinates. */
export interface LayoutBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isFolder?: boolean;
  /** Extent to use for vertical centering when a selection includes icon captions. */
  centerHeight?: number;
}

export interface SnapGuide {
  axis: "x" | "y";
  /** World coordinate along the snapped axis (vertical line at x, horizontal line at y). */
  pos: number;
  /** Perpendicular span start (world coordinates). */
  from: number;
  /** Perpendicular span end (world coordinates). */
  to: number;
}

export interface CardSnapOptions {
  gapX?: number;
  gapY?: number;
  alignTol?: number;
  gapTol?: number;
}

export interface CardSnapResult {
  x: number;
  y: number;
  snappedX: boolean;
  snappedY: boolean;
  guides: SnapGuide[];
}

export const FOLDER_GAP_X = COLUMN_GAP;
export const FOLDER_GAP_Y = COLUMN_GAP;
export const CARD_SNAP_ALIGN_TOL = 14;
export const CARD_SNAP_GAP_TOL = 18;

function centerHeight(box: LayoutBox) {
  return box.centerHeight ?? (box.isFolder ? box.width : box.height);
}

function centerY(box: LayoutBox) {
  return box.y + centerHeight(box) / 2;
}

export function selectionBounds(items: LayoutBox[]): LayoutBox {
  if (items.length === 1) return items[0];
  const x = Math.min(...items.map((b) => b.x));
  const y = Math.min(...items.map((b) => b.y));
  return {
    id: "selection", x, y,
    width: Math.max(...items.map((b) => b.x + b.width)) - x,
    height: Math.max(...items.map((b) => b.y + b.height)) - y,
    centerHeight: Math.max(...items.map((b) => b.y + centerHeight(b))) - y,
  };
}

// Match like edges and centers independently per axis. Use actual rendered sizes
// so a short note, a folder icon and a column use the same alignment guides.
export function snapFreeCardPosition(
  moving: LayoutBox,
  others: LayoutBox[],
  options: CardSnapOptions = {},
): CardSnapResult {
  const gapX = options.gapX ?? FOLDER_GAP_X;
  const gapY = options.gapY ?? FOLDER_GAP_Y;
  const alignTol = options.alignTol ?? CARD_SNAP_ALIGN_TOL;
  const gapTol = options.gapTol ?? CARD_SNAP_GAP_TOL;
  type Match = { shift: number; target: LayoutBox; pos: number };
  const best: Partial<Record<"x" | "y", Match>> = {};
  function offer(axis: "x" | "y", target: LayoutBox, own: number, pos: number, tolerance = alignTol) {
    const shift = pos - own;
    const old = best[axis];
    if (Math.abs(shift) > tolerance || (old && Math.abs(shift) >= Math.abs(old.shift))) return;
    best[axis] = { shift, target, pos };
  }
  for (const o of others) {
    if (o.id === moving.id) continue;
    offer("x", o, moving.x + moving.width / 2, o.x + o.width / 2);
    offer("x", o, moving.x, o.x);
    offer("x", o, moving.x + moving.width, o.x + o.width);
    offer("y", o, moving.y, o.y);
    offer("y", o, centerY(moving), centerY(o));
    offer("y", o, moving.y + moving.height, o.y + o.height);
    if (moving.y < o.y + o.height && moving.y + moving.height > o.y) {
      offer("x", o, moving.x, o.x + o.width + gapX, gapTol);
      offer("x", o, moving.x + moving.width, o.x - gapX, gapTol);
    }
    if (moving.x < o.x + o.width && moving.x + moving.width > o.x) {
      offer("y", o, moving.y, o.y + o.height + gapY, gapTol);
      offer("y", o, moving.y + moving.height, o.y - gapY, gapTol);
    }
  }
  const x = round(moving.x + (best.x?.shift ?? 0));
  const y = round(moving.y + (best.y?.shift ?? 0));
  const guides: SnapGuide[] = [];
  if (best.x) {
    const { target, pos } = best.x;
    guides.push({ axis: "x", pos: round(pos), from: Math.min(y, target.y) - 16,
      to: Math.max(y + moving.height, target.y + target.height) + 16 });
  }
  if (best.y) {
    const { target, pos } = best.y;
    guides.push({ axis: "y", pos: round(pos), from: Math.min(x, target.x) - 16,
      to: Math.max(x + moving.width, target.x + target.width) + 16 });
  }
  return { x, y, snappedX: !!best.x, snappedY: !!best.y, guides };
}

export function snapDrag(moving: LayoutBox, others: LayoutBox[], zoom: number, bypass: boolean) {
  if (bypass) return { x: moving.x, y: moving.y, snappedX: false, snappedY: false, guides: [] };
  return snapFreeCardPosition(moving, others, {
    alignTol: Math.min(26, 8 / zoom),
    gapTol: Math.min(32, 10 / zoom),
  });
}

export type ArrangeMode =
  | "row"
  | "column"
  | "grid"
  | "distribute-h"
  | "distribute-v"
  | "align-top"
  | "align-left"
  | "align-right"
  | "align-bottom"
  | "align-center-x"
  | "align-center-y";

export interface ArrangedPos {
  id: string;
  x: number;
  y: number;
}

/**
 * Arrange a set of selected objects according to the requested layout mode.
 * Returns updated world coordinates for each item.
 */
export function arrangeLayoutBoxes(
  boxes: LayoutBox[],
  mode: ArrangeMode,
  options: { gapX?: number; gapY?: number } = {},
): ArrangedPos[] {
  if (boxes.length < 2) {
    return boxes.map((b) => ({ id: b.id, x: round(b.x), y: round(b.y) }));
  }

  const gapX = options.gapX ?? FOLDER_GAP_X;
  const gapY = options.gapY ?? FOLDER_GAP_Y;

  if (mode === "align-top") {
    const top = Math.min(...boxes.map((b) => b.y));
    return boxes.map((b) => ({ id: b.id, x: round(b.x), y: round(top) }));
  }

  if (mode === "align-left") {
    const left = Math.min(...boxes.map((b) => b.x));
    return boxes.map((b) => ({ id: b.id, x: round(left), y: round(b.y) }));
  }

  if (mode.startsWith("align-")) {
    const bounds = selectionBounds(boxes);
    return boxes.map((b) => {
      let { x, y } = b;
      if (mode === "align-right") x = bounds.x + bounds.width - b.width;
      if (mode === "align-bottom") y = bounds.y + bounds.height - b.height;
      if (mode === "align-center-x") x = bounds.x + (bounds.width - b.width) / 2;
      if (mode === "align-center-y") y += centerY(bounds) - centerY(b);
      return { id: b.id, x: round(x), y: round(y) };
    });
  }

  if (mode === "row") {
    const sorted = [...boxes].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
    const baseY = Math.min(...sorted.map((b) => b.y));
    let cursorX = sorted[0].x;
    return sorted.map((b) => {
      const pos = { id: b.id, x: round(cursorX), y: round(baseY) };
      cursorX += b.width + gapX;
      return pos;
    });
  }

  if (mode === "column") {
    const sorted = [...boxes].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
    const baseX = Math.min(...sorted.map((b) => b.x));
    let cursorY = sorted[0].y;
    return sorted.map((b) => {
      const pos = { id: b.id, x: round(baseX), y: round(cursorY) };
      cursorY += b.height + gapY;
      return pos;
    });
  }

  if (mode === "distribute-h") {
    if (boxes.length < 3) return arrangeLayoutBoxes(boxes, "row", options);
    const sorted = [...boxes].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalInnerWidths = sorted.slice(0, -1).reduce((sum, b) => sum + b.width, 0);
    const gap = (last.x - first.x - totalInnerWidths) / (sorted.length - 1);
    let cursorX = first.x;
    return sorted.map((b, i) => {
      if (i === 0) {
        cursorX += b.width + gap;
        return { id: b.id, x: round(b.x), y: round(b.y) };
      }
      if (i === sorted.length - 1) {
        return { id: b.id, x: round(b.x), y: round(b.y) };
      }
      const pos = { id: b.id, x: round(cursorX), y: round(b.y) };
      cursorX += b.width + gap;
      return pos;
    });
  }

  if (mode === "distribute-v") {
    if (boxes.length < 3) return arrangeLayoutBoxes(boxes, "column", options);
    const sorted = [...boxes].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalInnerHeights = sorted.slice(0, -1).reduce((sum, b) => sum + b.height, 0);
    const gap = (last.y - first.y - totalInnerHeights) / (sorted.length - 1);
    let cursorY = first.y;
    return sorted.map((b, i) => {
      if (i === 0) {
        cursorY += b.height + gap;
        return { id: b.id, x: round(b.x), y: round(b.y) };
      }
      if (i === sorted.length - 1) {
        return { id: b.id, x: round(b.x), y: round(b.y) };
      }
      const pos = { id: b.id, x: round(b.x), y: round(cursorY) };
      cursorY += b.height + gap;
      return pos;
    });
  }

  // "grid": balanced multi-row / multi-column arrangement preserving natural reading order.
  const sorted = [...boxes].sort((a, b) => {
    const rowDiff = Math.abs(a.y - b.y);
    if (rowDiff > 56) return a.y - b.y;
    return a.x - b.x;
  });
  const cols = Math.max(2, Math.ceil(Math.sqrt(sorted.length)));
  const rows = Math.ceil(sorted.length / cols);
  const colWidths = Array<number>(cols).fill(0);
  const rowHeights = Array<number>(rows).fill(0);
  sorted.forEach((b, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    colWidths[c] = Math.max(colWidths[c], b.width);
    rowHeights[r] = Math.max(rowHeights[r], b.height);
  });

  const originX = Math.min(...sorted.map((b) => b.x));
  const originY = Math.min(...sorted.map((b) => b.y));
  const colOffsets: number[] = [];
  let cx = originX;
  for (let c = 0; c < cols; c++) {
    colOffsets.push(cx);
    cx += colWidths[c] + gapX;
  }
  const rowOffsets: number[] = [];
  let cy = originY;
  for (let r = 0; r < rows; r++) {
    rowOffsets.push(cy);
    cy += rowHeights[r] + gapY;
  }

  return sorted.map((b, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    // Center items horizontally within their grid column cell for visual balance.
    const x = colOffsets[c] + (colWidths[c] - b.width) / 2;
    const y = rowOffsets[r];
    return { id: b.id, x: round(x), y: round(y) };
  });
}
