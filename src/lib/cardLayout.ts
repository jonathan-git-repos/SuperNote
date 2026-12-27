import { COLUMN_GAP, round } from "./model";

/**
 * Magnetic alignment (并排 / 并列吸附) and multi-item layout arrangement (等间距排列 / 对齐 / 网格)
 * for free folders and free cards on the canvas. All math is in board (world) coordinates.
 */

export interface LayoutBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isFolder?: boolean;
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

/**
 * Snap a dragged free card/folder magnetically to neighbours:
 * - Same row (并排): aligns top edges (and center-Y) + snaps side-by-side with a uniform gap.
 * - Same column (并列): aligns center-X / left edges + snaps above/below with a uniform gap.
 * Emits clean Figma-style smart alignment guide segments for visual feedback.
 */
export function snapFreeCardPosition(
  moving: LayoutBox,
  others: LayoutBox[],
  options: CardSnapOptions = {},
): CardSnapResult {
  const gapX = options.gapX ?? FOLDER_GAP_X;
  const gapY = options.gapY ?? FOLDER_GAP_Y;
  const alignTol = options.alignTol ?? CARD_SNAP_ALIGN_TOL;
  const gapTol = options.gapTol ?? CARD_SNAP_GAP_TOL;

  let snappedX = false;
  let snappedY = false;
  let outX = moving.x;
  let outY = moving.y;
  let bestDx = Infinity;
  let bestDy = Infinity;
  let xGuideTarget: { box: LayoutBox; pos: number } | null = null;
  let yGuideTarget: { box: LayoutBox; pos: number } | null = null;

  const movingCx = moving.x + moving.width / 2;

  for (const o of others) {
    if (o.id === moving.id) continue;
    const oCx = o.x + o.width / 2;

    // 1) X alignment: center-X alignment (for same-width folders this equals left-edge alignment too).
    const dxCenter = Math.abs(movingCx - oCx);
    if (dxCenter <= alignTol && dxCenter < bestDx) {
      bestDx = dxCenter;
      outX = oCx - moving.width / 2;
      snappedX = true;
      xGuideTarget = { box: o, pos: oCx };
    } else {
      const dxLeft = Math.abs(moving.x - o.x);
      if (dxLeft <= alignTol && dxLeft < bestDx) {
        bestDx = dxLeft;
        outX = o.x;
        snappedX = true;
        xGuideTarget = { box: o, pos: o.x };
      }
    }

    // 2) Y alignment: top-edge alignment (keeps folder icon tiles dead-level in a horizontal row).
    const dyTop = Math.abs(moving.y - o.y);
    if (dyTop <= alignTol && dyTop < bestDy) {
      bestDy = dyTop;
      outY = o.y;
      snappedY = true;
      // For folders, draw the horizontal alignment guide through the center of the 92×92 icon tile.
      const guideY = moving.isFolder && o.isFolder ? o.y + 46 : o.y;
      yGuideTarget = { box: o, pos: guideY };
    }

    // 3) Side-by-side gap snapping (并排等距吸附) when roughly in the same horizontal band.
    const sameRowBand =
      Math.abs(moving.y - o.y) <= Math.max(moving.height, o.height) * 0.72;
    if (sameRowBand) {
      const rightSnap = o.x + o.width + gapX;
      const dRight = Math.abs(moving.x - rightSnap);
      if (dRight <= gapTol && dRight < bestDx) {
        bestDx = dRight;
        outX = rightSnap;
        snappedX = true;
        xGuideTarget = null; // gap snap rather than shared vertical axis
      }
      const leftSnap = o.x - gapX - moving.width;
      const dLeft = Math.abs(moving.x - leftSnap);
      if (dLeft <= gapTol && dLeft < bestDx) {
        bestDx = dLeft;
        outX = leftSnap;
        snappedX = true;
        xGuideTarget = null;
      }
    }

    // 4) Stacked vertical gap snapping (并列等距吸附) when roughly in the same vertical column.
    const sameColBand =
      Math.abs(movingCx - oCx) <= Math.max(moving.width, o.width) * 0.72;
    if (sameColBand) {
      const belowSnap = o.y + o.height + gapY;
      const dBelow = Math.abs(moving.y - belowSnap);
      if (dBelow <= gapTol && dBelow < bestDy) {
        bestDy = dBelow;
        outY = belowSnap;
        snappedY = true;
        yGuideTarget = null;
      }
      const aboveSnap = o.y - gapY - moving.height;
      const dAbove = Math.abs(moving.y - aboveSnap);
      if (dAbove <= gapTol && dAbove < bestDy) {
        bestDy = dAbove;
        outY = aboveSnap;
        snappedY = true;
        yGuideTarget = null;
      }
    }
  }

  const finalX = round(outX);
  const finalY = round(outY);
  const guides: SnapGuide[] = [];

  if (xGuideTarget) {
    const o = xGuideTarget.box;
    const from = Math.min(finalY, o.y) - 16;
    const to = Math.max(finalY + moving.height, o.y + o.height) + 16;
    guides.push({ axis: "x", pos: round(xGuideTarget.pos), from: round(from), to: round(to) });
  }
  if (yGuideTarget) {
    const o = yGuideTarget.box;
    const from = Math.min(finalX, o.x) - 16;
    const to = Math.max(finalX + moving.width, o.x + o.width) + 16;
    guides.push({ axis: "y", pos: round(yGuideTarget.pos), from: round(from), to: round(to) });
  }

  return { x: finalX, y: finalY, snappedX, snappedY, guides };
}

export type ArrangeMode =
  | "row"
  | "column"
  | "grid"
  | "distribute-h"
  | "distribute-v"
  | "align-top"
  | "align-left";

export interface ArrangedPos {
  id: string;
  x: number;
  y: number;
}

/**
 * Arrange a set of selected free cards/folders according to the requested layout mode.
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
