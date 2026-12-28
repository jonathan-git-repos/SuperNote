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
import { useWorkspace } from "../store/useWorkspace";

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
  if (cardEl.classList.contains("folder-card") && cardEl.closest(".free-folder")) {
    const tile = cardEl.querySelector<HTMLElement>(".folder-tile");
    if (tile) return tile;
  }
  return cardEl;
}

function isFreeFolderCard(cardEl: HTMLElement): boolean {
  return cardEl.classList.contains("folder-card") && Boolean(cardEl.closest(".free-folder"));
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
    add(connector.from, a, b, width);
    add(connector.to, b, a, width);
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
): { d: string; arrow: string } {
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
  return { d, arrow };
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
      !samePoint(a[i].start, b[i].start) ||
      !samePoint(a[i].end, b[i].end)
    ) {
      return false;
    }
  }
  return true;
}

export function layoutConnectors(canvas: HTMLElement, connectors: Connector[], zoom: number): ConnectorGeometry[] {
  const cRect = canvas.getBoundingClientRect();
  const measured: Connection[] = [];
  for (const connector of connectors) {
    const fromEl = findEndpointElement(canvas, connector.from);
    const toEl = findEndpointElement(canvas, connector.to);
    if (!fromEl || !toEl) continue;
    // Cards in collapsed columns (display:none) have a zero box: skip them until expanded again.
    const fr = connectorBoxElement(fromEl).getBoundingClientRect();
    const tr = connectorBoxElement(toEl).getBoundingClientRect();
    if (fr.width < 2 || fr.height < 2 || tr.width < 2 || tr.height < 2) continue;
    const fromSide = connector.fromSide ?? "right";
    const toSide = connector.toSide ?? "left";
    const a = anchorForCard(fromEl, fromSide, cRect);
    const b = anchorForCard(toEl, toSide, cRect);
    const width = connectorWidth(connector.width, zoom);
    measured.push({ connector, a, b, width });
  }
  return routeConnections(measured, zoom);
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
    const curve = connectorCurve(m.a.point, m.a.normal, m.b.point, m.b.normal, m.width, arch?.lift, zoom, arch);
    return { id: m.connector.id, d: curve.d, arrow: curve.arrow, start: m.a.point, end: m.b.point };
  });
}

export interface ConnectorPreview {
  connector: Connector;
  path: SVGPathElement;
  arrow: SVGPathElement;
}

export function ConnectorsLayer({
  board,
  preview,
  canvasRef,
  zoom,
  selectedId,
  onMenu,
  onRetargetStart,
}: {
  board: BoardNode;
  preview: ConnectorPreview | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  selectedId: string | null;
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
    <svg className="connectors-layer" aria-label="卡片连线">
      {geometry.map((g) => {
        const connector = connectors.find((c) => c.id === g.id);
        if (!connector) return null;
        const selected = selectedId === g.id;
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
              <title>连线 · 点击选中，按 Delete 删除；右键可改样式、反向或删除；在两端附近按住拖动可改接到别的卡片</title>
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
                    <title>{end === "from" ? "按住拖动起点：拉开并重新连接到另一张卡片或边缘" : "按住拖动箭头端：拉开并重新连接到另一张卡片或边缘"}</title>
                  </circle>
                  {/* No visible knob is drawn at the ends: the side of the line stays clean. The
                      transparent hit disc above is still there, so pressing near an end drags it. */}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
