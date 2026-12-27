import { COLUMN_GAP, round } from "./model";

/**
 * Magnetic alignment for columns (分组) while dragging / placing them.
 *
 * When a dragged column comes close to another column's side, it snaps flush beside it with a small
 * consistent gap (COLUMN_GAP) instead of overlapping or leaving an uneven seam. Columns that end up
 * side-by-side (or are being dragged near another column in the same row) also align their top edges,
 * so a row of columns looks tidy. Everything is expressed in board (world) coordinates.
 */

export interface SnapColumn {
  id: string;
  x: number;
  y: number;
  width: number;
}

export interface ColumnSnapOptions {
  /** Small gap kept between side-by-side columns. */
  gap?: number;
  /** Horizontal magnet distance: how close an edge must be to snap beside a neighbour. */
  snapX?: number;
  /** Vertical magnet distance: how close the tops must be to align them. */
  snapY?: number;
}

export interface ColumnSnapResult {
  x: number;
  y: number;
  /** True when x was pulled beside another column. */
  snappedX: boolean;
  /** True when y was aligned with the top of another column. */
  snappedY: boolean;
}

export const COLUMN_SNAP_X = 42;
export const COLUMN_SNAP_Y = 28;

export function snapColumnPosition(
  moving: SnapColumn,
  others: SnapColumn[],
  options: ColumnSnapOptions = {},
): ColumnSnapResult {
  const gap = options.gap ?? COLUMN_GAP;
  const snapX = options.snapX ?? COLUMN_SNAP_X;
  const snapY = options.snapY ?? COLUMN_SNAP_Y;
  const x = moving.x;
  const y = moving.y;
  const w = moving.width;
  const EPS = 0.6;

  // 1) Horizontal: snap flush beside the nearest column with the standard small gap.
  let bestDx = Infinity;
  let snappedXValue = x;
  let snappedX = false;
  for (const o of others) {
    if (o.id === moving.id) continue;
    const besideRight = o.x + o.width + gap; // moving sits to the right of o
    const dxRight = Math.abs(x - besideRight);
    if (dxRight <= snapX && dxRight < bestDx) {
      bestDx = dxRight;
      snappedXValue = besideRight;
      snappedX = true;
    }
    const besideLeft = o.x - gap - w; // moving sits to the left of o
    const dxLeft = Math.abs(x - besideLeft);
    if (dxLeft <= snapX && dxLeft < bestDx) {
      bestDx = dxLeft;
      snappedXValue = besideLeft;
      snappedX = true;
    }
  }

  // 2) Vertical: align the top edge with a column that is side-by-side after snapping, or that the
  //    moving column is horizontally close to / overlapping (so rows of columns share one top line).
  let bestDy = Infinity;
  let snappedYValue = y;
  let snappedY = false;
  for (const o of others) {
    if (o.id === moving.id) continue;
    const sideBySideAfterSnap =
      Math.abs(snappedXValue - (o.x + o.width + gap)) <= EPS || Math.abs(snappedXValue + w + gap - o.x) <= EPS;
    const horizontalGap = Math.max(o.x - (x + w), x - (o.x + o.width)); // < 0 when overlapping
    const horizontallyNear = horizontalGap <= gap + snapX;
    if (!sideBySideAfterSnap && !horizontallyNear) continue;
    const dy = Math.abs(y - o.y);
    if (dy <= snapY && dy < bestDy) {
      bestDy = dy;
      snappedYValue = o.y;
      snappedY = true;
    }
  }

  return {
    x: round(snappedXValue),
    y: round(snappedYValue),
    snappedX,
    snappedY,
  };
}
