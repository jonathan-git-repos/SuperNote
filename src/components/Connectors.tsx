import { tr } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  DEFAULT_CONNECTOR_STYLE,
  DEFAULT_CONNECTOR_WIDTH,
  type BoardNode,
  type Connector,
  type ConnectorLineStyle,
  type ConnectorSide,
} from "../types";
import { selectCamera, useWorkspace } from "../store/useWorkspace";

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

export interface Point {
  x: number;
  y: number;
}

/** Pressing anywhere within this radius (CSS px) of a connector end grabs that end for re-attaching. */
export const ENDPOINT_GRAB_RADIUS = 30;

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Anchor {
  span: number;
  point: Point;
  normal: Point; // outward unit normal of the side, used to bend the curve naturally
}

/** Breathing gap between a card / icon-tile border and the connector line / arrow tip. */
export const CONNECTOR_GAP = 12;

/**
 * Find the DOM element for a connector endpoint on the current canvas (either a card or a column).
 */
export function findEndpointElement(canvas: HTMLElement, id: string): HTMLElement | null {
  return (
    canvas.querySelector<HTMLElement>(`.card[data-card-id="${id}"]`) ??
    canvas.querySelector<HTMLElement>(`.column[data-column-id="${id}"]`)
  );
}

/**
 * The element that represents a card's visible square: free-canvas folder boards are icon nodes,
 * so their square is the black icon tile; every other card uses its own border box.
 */
export function connectorBoxElement(cardEl: HTMLElement): HTMLElement {
  if (cardEl.classList.contains("folder-card") && cardEl.closest(".free-folder, .free-pdf")) {
    const tile = cardEl.querySelector<HTMLElement>(".folder-tile");
    if (tile) return tile;
  }
  return cardEl;
}

function isFreeFolderCard(cardEl: HTMLElement): boolean {
  return cardEl.classList.contains("folder-card") && Boolean(cardEl.closest(".free-folder, .free-pdf"));
}

/**
 * Where a connector attaches on a card, in canvas-local pixels:
 *  - top / left / right: the exact midpoints of that visible edge (for folder nodes: the icon tile);
 *  - bottom of a folder node: the bottom centre of the whole node, BELOW its title + meta text, so a
 *    line coming from below never runs through the caption.
 * All anchors keep a small gap (CONNECTOR_GAP) from the border instead of hugging it.
 */
export function anchorForCard(
  cardEl: HTMLElement,
  side: ConnectorSide,
  canvasRect: { left: number; top: number },
  gap?: number,
): Anchor {
  if (isFreeFolderCard(cardEl)) {
    const tileEl = cardEl.querySelector<HTMLElement>(".folder-tile");
    if (tileEl) {
      const t = tileEl.getBoundingClientRect();
      const full = cardEl.getBoundingClientRect();
      const tileRect: RectBox = { left: t.left - canvasRect.left, top: t.top - canvasRect.top, width: t.width, height: t.height };
      const clearance = gap ?? Math.min(CONNECTOR_GAP, t.width * 0.155);
      if (side === "bottom") {
        // Below the caption (with extra clearance) rather than between the icon and its text, so the
        // arrowhead never appears to poke into the title / card-count label.
        return {
          span: t.width,
          point: { x: tileRect.left + tileRect.width / 2, y: full.bottom - canvasRect.top + clearance },
          normal: { x: 0, y: 1 },
        };
      }
      return anchorOnRect(tileRect, side, clearance);
    }
  }
  const r = cardEl.getBoundingClientRect();
  return anchorOnRect({ left: r.left - canvasRect.left, top: r.top - canvasRect.top, width: r.width, height: r.height }, side, gap);
}

/** Midpoint of one visible side — lines start and end on the edge-centre line, a small gap outside the border. */
export function anchorOnRect(rect: RectBox, side: ConnectorSide, gap = CONNECTOR_GAP): Anchor {
  const span = side === "left" || side === "right" ? rect.height : rect.width;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  switch (side) {
    case "top":
      return { span, point: { x: cx, y: rect.top - gap }, normal: { x: 0, y: -1 } };
    case "bottom":
      return { span, point: { x: cx, y: rect.top + rect.height + gap }, normal: { x: 0, y: 1 } };
    case "left":
      return { span, point: { x: rect.left - gap, y: cy }, normal: { x: -1, y: 0 } };
    default:
      return { span, point: { x: rect.left + rect.width + gap, y: cy }, normal: { x: 1, y: 0 } };
  }
}

/**
 * Intersect a ray from the object centre with its boundary. The resulting
 * attachment follows the other endpoint instead of sticking to a side midpoint.
 */
export function anchorTowardRect(rect: RectBox, toward: Point, gap = CONNECTOR_GAP, origin?: Point): Anchor {
  const cx = Math.max(rect.left, Math.min(rect.left + rect.width, origin?.x ?? rect.left + rect.width / 2));
  const cy = Math.max(rect.top, Math.min(rect.top + rect.height, origin?.y ?? rect.top + rect.height / 2));
  let dx = toward.x - cx, dy = toward.y - cy;
  if (Math.abs(dx) + Math.abs(dy) < 0.001) dx = 1;
  const tx = Math.abs(dx) < .001 ? Infinity : ((dx > 0 ? rect.left + rect.width : rect.left) - cx) / dx;
  const ty = Math.abs(dy) < .001 ? Infinity : ((dy > 0 ? rect.top + rect.height : rect.top) - cy) / dy;
  const t = Math.min(tx, ty);
  const normal = tx <= ty ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
  return {
    point: { x: cx + dx * t + normal.x * gap, y: cy + dy * t + normal.y * gap },
    normal, span: normal.x ? rect.height : rect.width,
  };
}

export function curveControlPoint(from: Point, to: Point, bend: number): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  return { x: (from.x + to.x) / 2 - 2 * bend * dy / length,
    y: (from.y + to.y) / 2 + 2 * bend * dx / length };
}

/** Groups connect from their header; other objects use their visible centre. */
export function connectorCenter(cardEl: HTMLElement, canvasRect: { left: number; top: number }): Point {
  const header = cardEl.classList.contains("column") ? cardEl.querySelector<HTMLElement>(".column-header") : null;
  const h = header?.getBoundingClientRect();
  const rect = h && h.width > 0 && h.height > 0 ? h : connectorBoxElement(cardEl).getBoundingClientRect();
  return { x: rect.left - canvasRect.left + rect.width / 2, y: rect.top - canvasRect.top + rect.height / 2 };
}

export function anchorTowardCard(cardEl: HTMLElement, toward: Point, canvasRect: { left: number; top: number }): Anchor {
  const visible = connectorBoxElement(cardEl).getBoundingClientRect();
  const rect = { left: visible.left - canvasRect.left, top: visible.top - canvasRect.top,
    width: visible.width, height: visible.height };
  const clearance = isFreeFolderCard(cardEl) ? Math.min(CONNECTOR_GAP, visible.width * .155) : CONNECTOR_GAP;
  const anchor = anchorTowardRect(rect, toward, clearance, connectorCenter(cardEl, canvasRect));
  if (isFreeFolderCard(cardEl) && anchor.normal.y > 0) {
    anchor.point.y = cardEl.getBoundingClientRect().bottom - canvasRect.top + clearance;
  }
  return anchor;
}

/** Which side of `rect` should receive a line coming from `point`. */
export function facingSide(point: Point, rect: RectBox): ConnectorSide {
  const dx = point.x - (rect.left + rect.width / 2);
  const dy = point.y - (rect.top + rect.height / 2);
  if (Math.abs(dx) / Math.max(1, rect.width) >= Math.abs(dy) / Math.max(1, rect.height)) {
    return dx >= 0 ? "right" : "left";
  }
  return dy >= 0 ? "bottom" : "top";
}

export function oppositeSide(side: ConnectorSide): ConnectorSide {
  switch (side) {
    case "top":
      return "bottom";
    case "bottom":
      return "top";
    case "left":
      return "right";
    default:
      return "left";
  }
}

const r = (value: number): number => Math.round(value * 10) / 10;

/** Stroke dash pattern for a connector style at a given thickness (undefined = continuous line). */
export function connectorDash(style: ConnectorLineStyle, width: number = DEFAULT_CONNECTOR_WIDTH): string | undefined {
  if (style === "solid") return undefined;
  if (style === "dotted") return `0.1 ${r(Math.max(5.5, width * 2.9))}`;
  const dash = r(Math.max(2.8, width * 2.55));
  return `${dash} ${dash}`;
}

/** Base curvature. Nested spans can request additional clearance after port placement. */
export function connectorHandleLength(
  p1: Point,
  n1: Point,
  p2: Point,
  n2: Point,
  archLift = 0,
  zoom = 1,
): number {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const safeZoom = Math.max(0.15, zoom);
  const sameNormal = n1.x * n2.x + n1.y * n2.y > 0.5;
  if (sameNormal) {
    const worldDist = dist / safeZoom;
    const baseK = Math.max(24 * safeZoom, dist * 0.11 * Math.pow(Math.max(1, worldDist / 260), 0.08));
    return Math.min(360 * safeZoom, baseK) + archLift;
  }
  return Math.max(28 * safeZoom, Math.min(150 * safeZoom, dist * 0.42));
}

interface Connection {
  connector: Connector;
  a: Anchor;
  b: Anchor;
  width: number;
}

// Keep a straight run on the midline. Let oblique branches approach at their
// own angles, spreading both incoming and outgoing endpoints on a shared edge.
export function spreadEndpoints(links: Connection[]): void {
  type Port = { anchor: Anchor; offset: number; order: number; arch: boolean; width: number };
  const edges = new Map<string, Port[]>();
  function add(id: string, anchor: Anchor, other: Anchor, width: number) {
    const { point, normal: n, span } = anchor;
    const dx = other.point.x - point.x;
    const dy = other.point.y - point.y;
    const depth = dx * n.x + dy * n.y;
    const along = n.x ? dy : dx;
    const ratio = along / Math.max(1, Math.hypot(dx, dy));
    const facing = depth > 0 && dx * other.normal.x + dy * other.normal.y < 0;
    const elbow = n.x * other.normal.x + n.y * other.normal.y === 0;
    const offset = facing && elbow
      ? ratio * Math.min(span * (n.x ? 0.26 : 0.42), Math.abs(along) * 0.38, 42)
      : 0;
    const key = id + ":" + n.x + ":" + n.y;
    const ports = edges.get(key) ?? [];
    // On the same edge, the farthest arch starts behind the nearest one.
    // Use signed distance, independent of creation order and arrow direction.
    const arch = n.x === other.normal.x && n.y === other.normal.y;
    const order = arch ? Math.sign(along) * (1 + 1 / (1 + Math.abs(along))) : ratio;
    ports.push({ anchor, offset, order, arch, width });
    edges.set(key, ports);
  }
  for (const { connector, a, b, width } of links) {
    add(connector.from || connector.id + ":from", a, b, width);
    add(connector.to || connector.id + ":to", b, a, width);
  }
  for (const ports of edges.values()) {
    ports.sort((p, q) => p.order - q.order);
    const span = ports[0].anchor.span;
    const limit = span * 0.37;
    const spacing = Math.min(2 * limit / Math.max(1, ports.length - 1),
      Math.max(9, ...ports.map((p) => 6 * p.width)));
    // Project offsets into non-overlapping slots, moving straight lines last.
    const middle = ports.reduce((i, p, j) => Math.abs(p.order) < Math.abs(ports[i].order) ? j : i, 0);
    const onlyArches = ports.every((p) => p.arch);
    const offsets = onlyArches
      ? ports.map((_, i) => (i - (ports.length - 1) / 2) * spacing)
      : ports.map((p, i) => Math.max(-limit + i * spacing,
          Math.min(limit - (ports.length - i - 1) * spacing, p.offset)));
    for (let i = middle - 1; i >= 0; i--) offsets[i] = Math.min(offsets[i], offsets[i + 1] - spacing);
    for (let i = middle + 1; i < ports.length; i++) offsets[i] = Math.max(offsets[i], offsets[i - 1] + spacing);
    ports.forEach(({ anchor, offset }, i) => {
      const n = anchor.normal;
      const tangent = n.x ? "y" : "x";
      anchor.point[tangent] += offsets[i];
      if (offset) {
        const tilt = Math.max(-0.48, Math.min(0.48, offset * 1.48 / span));
        const length = Math.hypot(1, tilt);
        anchor.normal = n.x ? { x: n.x / length, y: tilt / length } : { x: tilt / length, y: n.y / length };
      }
    });
  }
}

export function connectorWidth(width: number | undefined, zoom: number): number {
  return width ?? DEFAULT_CONNECTOR_WIDTH * Math.min(1.25, Math.max(0.84, zoom));
}

function arrowInset(p1: Point, p2: Point, width: number) {
  return Math.min(7 * Math.sqrt(width / DEFAULT_CONNECTOR_WIDTH), Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.45);
}

export function connectorCurve(
  p1: Point,
  n1: Point,
  p2: Point,
  n2: Point,
  width: number = DEFAULT_CONNECTOR_WIDTH,
  archLift = 0,
  zoom = 1,
  stems = { start: 0, end: 0 },
): { d: string; arrow: string; mid: Point } {
  const rawK = connectorHandleLength(p1, n1, p2, n2, archLift, zoom);
  const angled = n1.x * n1.y !== 0 || n2.x * n2.y !== 0;
  const k = angled ? Math.min(rawK, 0.35 * Math.hypot(p2.x - p1.x, p2.y - p1.y)) : rawK;
  const ux = -n2.x;
  const uy = -n2.y;
  const back = arrowInset(p1, p2, width);
  const half = back * 0.47;
  const bx = p2.x - ux * back;
  const by = p2.y - uy * back;
  const inset = back * 0.9;
  const end = { x: p2.x - ux * inset, y: p2.y - uy * inset };
  const startBend = { x: p1.x + stems.start * n1.x, y: p1.y + stems.start * n1.y };
  const endBend = { x: end.x + stems.end * n2.x, y: end.y + stems.end * n2.y };
  const c1 = { x: startBend.x + n1.x * k, y: startBend.y + n1.y * k };
  const c2 = { x: endBend.x + n2.x * k, y: endBend.y + n2.y * k };
  const pair = (p: Point) => `${r(p.x)} ${r(p.y)}`;
  const d = `M ${pair(p1)}` + (stems.start ? ` L ${pair(startBend)}` : "")
    + ` C ${pair(c1)}, ${pair(c2)}, ${pair(endBend)}` + (stems.end ? ` L ${pair(end)}` : "");
  const arrow = `M ${r(p2.x)} ${r(p2.y)} L ${r(bx - uy * half)} ${r(by + ux * half)} L ${r(bx + uy * half)} ${r(by - ux * half)} Z`;
  const mid = {
    x: (startBend.x + 3*c1.x + 3*c2.x + endBend.x) / 8,
    y: (startBend.y + 3*c1.y + 3*c2.y + endBend.y) / 8,
  };
  return { d, arrow, mid };
}

/** The rubber-band preview shown while dragging a new connection: a quadratic bend leaving the source side. */
export function draftCurve(p1: Point, n1: Point, p2: Point): string {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const k = Math.max(30, Math.min(140, dist * 0.4));
  const c1 = { x: p1.x + n1.x * k, y: p1.y + n1.y * k };
  return `M ${r(p1.x)} ${r(p1.y)} Q ${r(c1.x)} ${r(c1.y)} ${r(p2.x)} ${r(p2.y)}`;
}

/* ------------------------------------------------------------------ */
/* Layer that draws every connector of the current board               */
/* ------------------------------------------------------------------ */

interface ConnectorGeometry {
  id: string;
  d: string;
  arrow: string;
  start: Point;
  end: Point;
  mid: Point;
  fromCenter?: Point;
  toCenter?: Point;
  fromGuide?: string;
  toGuide?: string;
}

function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function sameGeometry(a: ConnectorGeometry[], b: ConnectorGeometry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].d !== b[i].d ||
      a[i].arrow !== b[i].arrow ||
      a[i].fromGuide !== b[i].fromGuide || a[i].toGuide !== b[i].toGuide ||
      !samePoint(a[i].start, b[i].start) ||
      !samePoint(a[i].end, b[i].end) ||
      (a[i].fromCenter && b[i].fromCenter ? !samePoint(a[i].fromCenter!, b[i].fromCenter!) : !!a[i].fromCenter !== !!b[i].fromCenter) ||
      (a[i].toCenter && b[i].toCenter ? !samePoint(a[i].toCenter!, b[i].toCenter!) : !!a[i].toCenter !== !!b[i].toCenter)
    ) {
      return false;
    }
  }
  return true;
}

interface ConnectorBounds extends RectBox {
  caption?: RectBox;
}

export function layoutConnectors(canvas: HTMLElement, connectors: Connector[], zoom: number): ConnectorGeometry[] {
  const cRect = canvas.getBoundingClientRect();
  const measured: Connection[] = [];
  const centers = new Map<string, {
    from: Point; to: Point; fromRect?: ConnectorBounds; toRect?: ConnectorBounds; connector: Connector; width: number;
  }>();
  for (const connector of connectors) {
    const fromEl = findEndpointElement(canvas, connector.from);
    const toEl = findEndpointElement(canvas, connector.to);
    if ((!fromEl && !connector.fromPoint) || (!toEl && !connector.toPoint)) continue;
    // Cards in collapsed columns (display:none) have a zero box: skip them until expanded again.
    const fr = fromEl && connectorBoxElement(fromEl).getBoundingClientRect();
    const tr = toEl && connectorBoxElement(toEl).getBoundingClientRect();
    if ((fr && (fr.width < 2 || fr.height < 2)) || (tr && (tr.width < 2 || tr.height < 2))) continue;
    const cam = selectCamera(useWorkspace.getState()) ?? { x: 108, y: 56, zoom: 1 };
    const world = (p: Point): Point => ({ x: cam.x + p.x * zoom, y: cam.y + p.y * zoom });
    const fromCenter = fromEl ? connectorCenter(fromEl, cRect) : world(connector.fromPoint!);
    const toCenter = toEl ? connectorCenter(toEl, cRect) : world(connector.toPoint!);
    // Aim curved lines toward their control point so a large arch can leave
    // through the top (or bottom) of both objects instead of crossing them.
    const control = connector.bend === undefined
      ? null : curveControlPoint(fromCenter, toCenter, connector.bend * zoom);
    const a = fromEl ? anchorTowardCard(fromEl, control ?? toCenter, cRect)
      : { point: fromCenter, normal: { x: 1, y: 0 }, span: 1 };
    const b = toEl ? anchorTowardCard(toEl, control ?? fromCenter, cRect)
      : { point: toCenter, normal: { x: -1, y: 0 }, span: 1 };
    const width = connectorWidth(connector.width, zoom);
    const relativeRect = (rect: DOMRect): RectBox => ({
      left: rect.left - cRect.left, top: rect.top - cRect.top, width: rect.width, height: rect.height,
    });
    const bounds = (el: HTMLElement, rect: DOMRect): ConnectorBounds => {
      const caption = isFreeFolderCard(el) ? el.querySelector(".folder-text")?.getBoundingClientRect() : null;
      return caption?.height ? { ...relativeRect(rect), caption: relativeRect(caption) } : relativeRect(rect);
    };
    centers.set(connector.id, {
      from: fromCenter, to: toCenter, fromRect: fr ? bounds(fromEl!, fr) : undefined,
      toRect: tr ? bounds(toEl!, tr) : undefined, connector, width,
    });
    measured.push({ connector, a, b, width });
  }
  return routeConnections(measured, zoom).map((g) => {
    const record = centers.get(g.id)!;
    const { from, to, fromRect, toRect, connector, width } = record;
    const dx = to.x - from.x, dy = to.y - from.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    // Keep the approximate appearance of old lines that predate editable bend.
    const inferredBend = (g.mid.x - (from.x + to.x) / 2) * -dy / length
      + (g.mid.y - (from.y + to.y) / 2) * dx / length;
    const bend = connector.bend === undefined ? inferredBend : connector.bend * zoom;
    const curve = clippedQuadraticConnector(from, to, bend, fromRect, toRect, width, CONNECTOR_GAP * zoom);
    return { ...g, ...curve, fromCenter: fromRect ? from : undefined, toCenter: toRect ? to : undefined };
  });
}

// A same-side cubic advances by u = 3t² - 2t³ along its edge. At that
// position its outward height is the endpoint baseline plus 3t(1-t)k.
// Compare curves at matching screen positions, not matching Bézier times.
export function routeConnections(measured: Connection[], zoom: number): ConnectorGeometry[] {
  spreadEndpoints(measured);
  const arches = measured.flatMap((link) => {
    const { a, b, width } = link;
    const n = a.normal;
    if (n.x !== b.normal.x || n.y !== b.normal.y || (n.x && n.y)) return [];
    const axis = n.x ? "y" : "x";
    const x = a.point[axis], y = b.point[axis];
    if (Math.abs(x - y) < 1) return [];
    const start = a.point.x * n.x + a.point.y * n.y;
    const end = b.point.x * n.x + b.point.y * n.y + arrowInset(a.point, b.point, width) * 0.9;
    const base = connectorHandleLength(a.point, n, b.point, n, 0, zoom);
    return [{ link, left: Math.min(x, y), span: Math.abs(y - x), low: x < y ? start : end,
      high: x < y ? end : start, forward: x < y, leftStem: 0, rightStem: 0, base, k: base }];
  }).sort((a, b) => a.span - b.span);

  const lifts = new Map<Connection, { lift: number; start: number; end: number }>();
  for (let i = 0; i < arches.length; i++) {
    const outer = arches[i];
    for (let j = 0; j < i; j++) {
      const inner = arches[j];
      const a = outer.link.a.normal, b = inner.link.a.normal;
      if (a.x !== b.x || a.y !== b.y || inner.left <= outer.left ||
          inner.left + inner.span >= outer.left + outer.span) continue;
      const p = outer.link.connector, q = inner.link.connector;
      const shared = p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to;
      if (!shared && Math.max(Math.abs(outer.low - inner.low), Math.abs(outer.high - inner.high)) > 12 * zoom + 8) continue;

      const gap = Math.max(4, 2.5 * zoom, (inner.link.width + outer.link.width) * 1.4);
      outer.k = Math.max(outer.k, inner.k + 14 * zoom);
      const maxBend = Math.max(outer.base, inner.k) + Math.max(20 * zoom, 0.06 * outer.span, 8);
      for (let step = 0; step <= 32; step++) {
        const t = step / 32;
        const u = t * t * (3 - 2 * t);
        const height = inner.low + u * (inner.high - inner.low) + 3 * t * (1 - t) * inner.k;
        // Bound nearly coincident endpoints while one node slides past another.
        const v = Math.max(0.0001, Math.min(0.9999, (inner.left - outer.left + u * inner.span) / outer.span));
        const s = 0.5 + Math.sin(Math.asin(2 * v - 1) / 3);
        const baseline = outer.low + v * (outer.high - outer.low);
        const weight = 3 * s * (1 - s);
        const needed = height + gap - baseline;
        outer.k = Math.max(outer.k, Math.min(maxBend, needed / weight));
        // Uneven rows with almost coincident tips would otherwise pull the
        // entire arch off screen. Extend the nearer vertical tangent instead.
        const deficit = needed - weight * outer.k;
        if (deficit < 0.1) continue;
        if (v < 0.5) {
          outer.leftStem += deficit / (1 - v);
          outer.low += deficit / (1 - v);
        } else {
          outer.rightStem += deficit / v;
          outer.high += deficit / v;
        }
      }
    }
    lifts.set(outer.link, {
      lift: outer.k - outer.base,
      start: outer.forward ? outer.leftStem : outer.rightStem,
      end: outer.forward ? outer.rightStem : outer.leftStem,
    });
  }
  return measured.map((m) => {
    const arch = lifts.get(m);
    const curve = m.connector.bend === undefined
      ? connectorCurve(m.a.point, m.a.normal, m.b.point, m.b.normal, m.width, arch?.lift, zoom, arch)
      : customConnectorCurve(m.a.point, m.b.point, m.connector.bend * zoom, m.width);
    return { id: m.connector.id, d: curve.d, arrow: curve.arrow, start: m.a.point, end: m.b.point, mid: curve.mid };
  });
}

export function customConnectorCurve(a: Point, b: Point, bend: number, width: number) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.max(1, Math.hypot(dx, dy));
  const n = { x: -dy / len, y: dx / len };
  const mid = { x: (a.x + b.x) / 2 + n.x * bend, y: (a.y + b.y) / 2 + n.y * bend };
  const c = { x: 2 * mid.x - (a.x + b.x) / 2, y: 2 * mid.y - (a.y + b.y) / 2 };
  const direction = { x: b.x - c.x, y: b.y - c.y };
  const dlen = Math.max(1, Math.hypot(direction.x, direction.y));
  const ux = direction.x / dlen, uy = direction.y / dlen;
  const back = Math.min(7 * Math.sqrt(width / DEFAULT_CONNECTOR_WIDTH), len * .45), half = back * .47;
  const bx = b.x - ux * back, by = b.y - uy * back;
  const end = { x: b.x - ux * back * .9, y: b.y - uy * back * .9 };
  return {
    d: `M ${r(a.x)} ${r(a.y)} Q ${r(c.x)} ${r(c.y)} ${r(end.x)} ${r(end.y)}`,
    arrow: `M ${r(b.x)} ${r(b.y)} L ${r(bx - uy * half)} ${r(by + ux * half)} L ${r(bx + uy * half)} ${r(by - ux * half)} Z`,
    mid,
  };
}

interface QuadraticSegment { start: Point; control: Point; end: Point }

function quadraticAt(start: Point, control: Point, end: Point, t: number): Point {
  const u = 1 - t;
  return { x: u*u*start.x + 2*u*t*control.x + t*t*end.x,
    y: u*u*start.y + 2*u*t*control.y + t*t*end.y };
}

function quadraticSegment(start: Point, control: Point, end: Point, a: number, b: number): QuadraticSegment {
  const first = quadraticAt(start, control, end, a), last = quadraticAt(start, control, end, b);
  return {
    start: first, end: last,
    control: { x: first.x + (b-a) * ((1-a)*(control.x-start.x) + a*(end.x-control.x)),
      y: first.y + (b-a) * ((1-a)*(control.y-start.y) + a*(end.y-control.y)) },
  };
}

function segmentPath(segment: QuadraticSegment): string {
  const { start, control, end } = segment;
  return `M ${r(start.x)} ${r(start.y)} Q ${r(control.x)} ${r(control.y)} ${r(end.x)} ${r(end.y)}`;
}

/** Last point inside an object or a detached caption, including curved re-entry. */
function lastInside(start: Point, control: Point, end: Point, rect: RectBox, gap = 0): number {
  const box = { left: rect.left-gap, top: rect.top-gap, width: rect.width+2*gap, height: rect.height+2*gap };
  const roots = [0, 1];
  const solve = (p: number, q: number, s: number, boundary: number) => {
    const a = p - 2*q + s, b = 2*(q-p), c = p-boundary;
    if (Math.abs(a) < 1e-9) {
      if (Math.abs(b) > 1e-9) roots.push(-c/b);
      return;
    }
    const discriminant = b*b - 4*a*c;
    if (discriminant < 0) return;
    const delta = Math.sqrt(discriminant);
    roots.push((-b-delta)/(2*a), (-b+delta)/(2*a));
  };
  solve(start.x, control.x, end.x, box.left);
  solve(start.x, control.x, end.x, box.left + box.width);
  solve(start.y, control.y, end.y, box.top);
  solve(start.y, control.y, end.y, box.top + box.height);
  const ordered = roots.filter((t) => Number.isFinite(t) && t >= 0 && t <= 1).sort((a, b) => a-b);
  for (let i = ordered.length - 2; i >= 0; i--) {
    if (ordered[i+1] - ordered[i] < 1e-9) continue;
    const p = quadraticAt(start, control, end, (ordered[i] + ordered[i+1]) / 2);
    if (p.x >= box.left && p.x <= box.left + box.width && p.y >= box.top && p.y <= box.top + box.height) {
      return ordered[i+1];
    }
  }
  return 0;
}

/** Split one quadratic at the two object boundaries, preserving its tangent and curvature. */
export function clippedQuadraticConnector(from: Point, to: Point, bend: number,
  fromRect?: ConnectorBounds, toRect?: ConnectorBounds, width = DEFAULT_CONNECTOR_WIDTH, gap = CONNECTOR_GAP) {
  const control = curveControlPoint(from, to, bend);
  const trim = (a: Point, b: Point, box?: ConnectorBounds) => {
    if (!box) return { edge: 0, padded: 0, guide: false };
    const exit = (padding: number) => Math.max(lastInside(a, control, b, box, padding),
      box.caption ? lastInside(a, control, b, box.caption, padding) : 0);
    return { edge: exit(0), padded: exit(gap), guide: !box.caption || !lastInside(a, control, b, box.caption) };
  };
  const source = trim(from, to, fromRect), target = trim(to, from, toRect);
  // Leave room for the arrow and bend handle even between closely spaced cards.
  const allowance = Math.max(0, 1 - source.edge - target.edge) * .22;
  const begin = Math.min(source.padded, source.edge + allowance);
  const finish = 1 - Math.min(target.padded, target.edge + allowance);
  const mid = quadraticAt(from, control, to, begin < finish ? (begin+finish)/2 : .5);
  const fromGuide = source.guide ? segmentPath(quadraticSegment(from, control, to, 0, begin)) : undefined;
  const toGuide = target.guide ? segmentPath(quadraticSegment(from, control, to, finish, 1)) : undefined;
  if (begin >= finish - 1e-7) {
    return { d: "", arrow: "", start: mid, end: mid, mid, fromGuide: undefined, toGuide: undefined };
  }
  const start = quadraticAt(from, control, to, begin), end = quadraticAt(from, control, to, finish);
  const tangent = { x: (1-finish)*(control.x-from.x) + finish*(to.x-control.x),
    y: (1-finish)*(control.y-from.y) + finish*(to.y-control.y) };
  const length = Math.max(1e-9, Math.hypot(tangent.x, tangent.y));
  const ux = tangent.x / length, uy = tangent.y / length;
  const back = Math.min(7 * Math.sqrt(width / DEFAULT_CONNECTOR_WIDTH), Math.hypot(end.x-start.x, end.y-start.y)*.45);
  const half = back * .47;
  const bx = end.x - ux*back, by = end.y - uy*back;
  // Leave the line just behind the arrow tip, still on the same quadratic.
  let low = begin, high = finish;
  for (let i = 0; i < 24; i++) {
    const t = (low+high)/2, p = quadraticAt(from, control, to, t);
    if (Math.hypot(end.x-p.x, end.y-p.y) > back*.9) low = t;
    else high = t;
  }
  const lineEnd = (low+high)/2;
  return {
    d: segmentPath(quadraticSegment(from, control, to, begin, lineEnd)),
    arrow: `M ${r(end.x)} ${r(end.y)} L ${r(bx-uy*half)} ${r(by+ux*half)} L ${r(bx+uy*half)} ${r(by-ux*half)} Z`,
    start, end, mid, fromGuide, toGuide,
  };
}

/** Update the visible geometry during a pointer gesture without writing history. */
function paintConnectorGeometry(canvas: HTMLElement, geometry: ConnectorGeometry[]): void {
  for (const g of geometry) {
    const group = canvas.querySelector<SVGGElement>(`.connector-group[data-connector-id="${g.id}"]`);
    if (!group) continue;
    group.querySelector(".connector-line")?.setAttribute("d", g.d);
    group.querySelector(".connector-hit")?.setAttribute("d", g.d);
    group.querySelector(".connector-arrowhead")?.setAttribute("d", g.arrow);
    const ends = group.querySelectorAll<SVGGElement>(".connector-endpoint-wrap");
    [g.start, g.end].forEach((p, i) => {
      ends[i]?.querySelectorAll("circle").forEach((circle) => {
        circle.setAttribute("cx", String(p.x)); circle.setAttribute("cy", String(p.y));
      });
    });
    group.querySelectorAll(".connector-bend-dot, .connector-bend-handle").forEach((circle) => {
      circle.setAttribute("cx", String(g.mid.x)); circle.setAttribute("cy", String(g.mid.y));
    });
    const guides = canvas.querySelector<SVGGElement>(`.connector-guide-group[data-connector-id="${g.id}"]`);
    for (const end of ["from", "to"] as const) {
      const line = guides?.querySelector<SVGPathElement>(`.connector-object-guide[data-end="${end}"]`);
      line?.setAttribute("d", (end === "from" ? g.fromGuide : g.toGuide) ?? "");
    }
  }
}

export interface ConnectorPreview {
  connector: Connector;
  path: SVGPathElement;
  arrow: SVGPathElement;
  movingEnd?: "from" | "to";
}

export function ConnectorsLayer({
  board,
  preview,
  canvasRef,
  zoom,
  selectedId,
  onMenu,
  onRetargetStart,
  selectedIds,
}: {
  board: BoardNode;
  preview: ConnectorPreview | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  selectedId: string | null;
  selectedIds: string[];
  onMenu: (event: ReactMouseEvent, connector: Connector) => void;
  /** Pointer pressed on a connector endpoint handle: start dragging that end to a new card / edge. */
  onRetargetStart: (event: ReactPointerEvent, connectorId: string, end: "from" | "to") => void;
}) {
  const connectors = board.connectors ?? [];
  const [geometry, setGeometry] = useState<ConnectorGeometry[]>([]);

  const measure = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Reflow existing siblings together with the snapped preview.
    const links = preview ? [...connectors.filter((c) => c.id !== preview.connector.id), preview.connector] : connectors;
    const next = layoutConnectors(canvas, links, zoom);
    if (preview) {
      const draft = next.find((g) => g.id === preview.connector.id);
      preview.path.setAttribute("d", draft?.d ?? "");
      preview.arrow.setAttribute("d", draft?.arrow ?? "");
      const guide = canvas.querySelector<SVGPathElement>(".connector-snap-guide");
      if (guide && preview.movingEnd) {
        guide.setAttribute("d", (preview.movingEnd === "from" ? draft?.fromGuide : draft?.toGuide) ?? "");
      }
    }
    setGeometry((prev) => (sameGeometry(prev, next) ? prev : next));
  }, [canvasRef, connectors, zoom, preview]);

  // Re-measure after every render of the canvas (cards added, columns collapsed, camera moved…).
  useLayoutEffect(() => {
    measure();
  });

  // …and whenever layout shifts without a React render: drags, column resizes, image loads, window resizes.
  useEffect(() => {
    let raf = 0;
    const schedule = (): void => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };
    window.addEventListener("mila:layout", schedule);
    window.addEventListener("resize", schedule);
    canvasRef.current?.addEventListener("scroll", schedule, true);
    const canvas = canvasRef.current;
    const observer = new ResizeObserver(schedule);
    if (canvas) {
      observer.observe(canvas);
      canvas.querySelectorAll<HTMLElement>(".free-card, .column, .card").forEach((el) => observer.observe(el));
    }
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("mila:layout", schedule);
      window.removeEventListener("resize", schedule);
      canvas?.removeEventListener("scroll", schedule, true);
      observer.disconnect();
    };
    // `board` is in the deps on purpose: whenever cards are added/removed the observed set is rebuilt.
  }, [measure, canvasRef, connectors, zoom, board]);

  return (
    <>
    <svg className="connectors-layer" aria-label={tr("Lines", "卡片连线")}>
      {geometry.map((g) => {
        const connector = connectors.find((c) => c.id === g.id);
        if (!connector) return null;
        const selected = selectedId === g.id || selectedIds.includes(g.id);
        const width = connectorWidth(connector.width, zoom);
        const dash = connectorDash(connector.lineStyle ?? DEFAULT_CONNECTOR_STYLE, width);
        const styleVars = {
          "--conn-color": connector.color ?? "var(--conn-default)",
          "--conn-width": `${width}px`,
          "--conn-dash": dash ?? "none",
        } as CSSProperties;
        return (
          <g key={g.id} data-connector-id={g.id} className={`connector-group${selected ? " is-selected" : ""}`} style={styleVars}>
            <path className="connector-line" style={{ strokeLinecap: (connector.lineStyle ?? DEFAULT_CONNECTOR_STYLE) === "dashed" ? "butt" : "round" }} d={g.d} />
            <path className="connector-arrowhead" d={g.arrow} />
            <path
              className="connector-hit"
              style={{ strokeWidth: Math.max(18, width + 12) }}
              d={g.d}
              onPointerDown={(event: ReactPointerEvent) => {
                event.stopPropagation();
                const canvas = canvasRef.current;
                if (canvas) {
                  const cRect = canvas.getBoundingClientRect();
                  const px = event.clientX - cRect.left;
                  const py = event.clientY - cRect.top;
                  const dStart = Math.hypot(px - g.start.x, py - g.start.y);
                  const dEnd = Math.hypot(px - g.end.x, py - g.end.y);
                  // Pressing on the line close to either end grabs that end right away.
                  if (Math.min(dStart, dEnd) <= ENDPOINT_GRAB_RADIUS) {
                    event.preventDefault();
                    onRetargetStart(event, g.id, dStart <= dEnd ? "from" : "to");
                    return;
                  }
                }
                useWorkspace.getState().select({ kind: "connector", id: g.id });
              }}
              onDoubleClick={(event) => event.stopPropagation()}
              onContextMenu={(event: ReactMouseEvent) => {
                event.preventDefault();
                event.stopPropagation();
                useWorkspace.getState().select({ kind: "connector", id: g.id });
                onMenu(event, connector);
              }}
            >
              <title>{tr("Click to select, Delete to remove, or right-click for options. Drag either end to reconnect.", "连线 · 点击选中，按 Delete 删除；右键可改样式、反向或删除；在两端附近按住拖动可改接到别的卡片")}</title>
            </path>
            {(["from", "to"] as const).map((end) => {
              const pt = end === "from" ? g.start : g.end;
              return (
                <g key={end} className="connector-endpoint-wrap">
                  <circle
                    className="connector-endpoint-hit"
                    cx={pt.x}
                    cy={pt.y}
                    r={ENDPOINT_GRAB_RADIUS}
                    onPointerDown={(event: ReactPointerEvent) => {
                      event.preventDefault();
                      event.stopPropagation();
                      const rect = canvasRef.current?.getBoundingClientRect();
                      if (!rect) return;
                      // Several hit discs can overlap. Always grab the nearest visible endpoint.
                      let closest = { id: g.id, end, dist: Infinity };
                      for (const link of geometry) {
                        for (const side of ["from", "to"] as const) {
                          const p = side === "from" ? link.start : link.end;
                          const dist = Math.hypot(event.clientX - rect.left - p.x, event.clientY - rect.top - p.y);
                          if (dist < closest.dist) closest = { id: link.id, end: side, dist };
                        }
                      }
                      onRetargetStart(event, closest.id, closest.end);
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    <title>{end === "from" ? tr("Drag to move the start or attach it to another object", "按住拖动起点：拉开并重新连接到另一张卡片或边缘") : tr("Drag to move the arrow or attach it to another object", "按住拖动箭头端：拉开并重新连接到另一张卡片或边缘")}</title>
                  </circle>
                  {selected && !(end === "from" ? g.fromCenter : g.toCenter) &&
                    <circle className="connector-control-dot" cx={pt.x} cy={pt.y} r="2.6" pointerEvents="none" />}

                </g>
              );
            })}
            {selected && <>
              <circle className="connector-bend-dot" cx={g.mid.x} cy={g.mid.y} r="2.6" />
              <circle className="connector-bend-handle"
              cx={g.mid.x}
              cy={g.mid.y}
              r="12" onPointerDown={(event: ReactPointerEvent) => {
                event.preventDefault(); event.stopPropagation();
                const rect = canvasRef.current?.getBoundingClientRect();
                const canvas = canvasRef.current;
                if (!rect || !canvas) return;
                let bend = connector.bend ?? 0;
                let moved = false;
                const withBend = (value: number) => layoutConnectors(canvas,
                  connectors.map((c) => c.id === connector.id ? { ...c, bend: value } : c), zoom);
                const normal = (item: ConnectorGeometry) => {
                  const dx = item.end.x - item.start.x, dy = item.end.y - item.start.y;
                  const length = Math.max(1, Math.hypot(dx, dy));
                  return { x: -dy / length, y: dx / length };
                };
                const move = (ev: PointerEvent) => {
                  moved = true;
                  const target = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
                  const straight = withBend(0).find((item) => item.id === connector.id);
                  if (!straight) return;
                  const axis = normal(straight);
                  const deviation = (target.x - straight.mid.x) * axis.x + (target.y - straight.mid.y) * axis.y;
                  if (!ev.altKey && Math.abs(deviation) <= 8) {
                    bend = 0;
                  } else {
                    // Anchors move with the arc. Converge on the cursor along
                    // the curve's normal so the control point follows the hand.
                    for (let i = 0; i < 6; i++) {
                      const next = withBend(bend).find((item) => item.id === connector.id);
                      if (!next) break;
                      const n = normal(next);
                      const error = (target.x - next.mid.x) * n.x + (target.y - next.mid.y) * n.y;
                      if (Math.abs(error) < .3) break;
                      bend = Math.max(-2000, Math.min(2000, bend + error / zoom * .65));
                    }
                  }
                  paintConnectorGeometry(canvas, withBend(bend));
                };
                const cleanup = () => {
                  window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish);
                  window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", key, true);
                };
                const finish = () => {
                  cleanup();
                  if (moved) useWorkspace.getState().setConnectorBend(g.id, bend);
                  paintConnectorGeometry(canvas, layoutConnectors(canvas, moved
                    ? connectors.map((c) => c.id === connector.id ? { ...c, bend } : c) : connectors, zoom));
                };
                const cancel = () => { cleanup(); paintConnectorGeometry(canvas, layoutConnectors(canvas, connectors, zoom)); };
                const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
                window.addEventListener("pointermove", move); window.addEventListener("pointerup", finish);
                window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", key, true);
              }}><title>{tr("Drag to bend. Snaps straight near the center.", "拖动调整弧度，靠近直线时自动吸附")}</title></circle>
            </>}
          </g>
        );
      })}
    </svg>
    <svg className="connector-guides-layer" aria-hidden="true">
      {geometry.filter((g) => g.id === selectedId).map((g) => {
        const connector = connectors.find((c) => c.id === g.id);
        if (!connector) return null;
        const style = { "--conn-color": connector.color ?? "var(--conn-default)" } as CSSProperties;
        return <g key={g.id} className="connector-guide-group" data-connector-id={g.id} style={style}>
          {(["from", "to"] as const).map((end) => {
            const center = end === "from" ? g.fromCenter : g.toCenter;
            const guide = end === "from" ? g.fromGuide : g.toGuide;
            if (!center) return null;
            return <g key={end}>
              <path className="connector-object-guide" data-end={end} d={guide} />
              <circle className="connector-center-dot" cx={center.x} cy={center.y} r="3" />
              <circle className="connector-center-hit" cx={center.x} cy={center.y} r="10"
                onPointerDown={(event: ReactPointerEvent) => onRetargetStart(event, g.id, end)}>
                <title>{end === "from" ? tr("Drag start", "拖动起点") : tr("Drag end", "拖动终点")}</title>
              </circle>
            </g>;
          })}
        </g>;
      })}
    </svg>
    </>
  );
}
