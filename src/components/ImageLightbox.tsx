import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent, type WheelEvent as ReactWheelEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { tr } from "../lib/i18n";
import { clamp } from "../lib/model";

export interface LightboxImage {
  src: string;
  alt: string;
}

const MIN_SCALE = 1;
const MAX_SCALE = 5;

function touchDist(a: { clientX: number; clientY: number }, b: { clientX: number; clientY: number }): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

export function ImageLightbox({
  images,
  initialIndex,
  onClose,
}: {
  images: LightboxImage[];
  initialIndex: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(() => clamp(initialIndex, 0, Math.max(0, images.length - 1)));
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  // Mouse drag state (desktop pan when zoomed)
  const mouseDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  // Touch gesture state (pinch-to-zoom, pan when zoomed, swipe prev/next at 1x, double-tap zoom)
  const touchRef = useRef<{
    mode: "none" | "pan" | "pinch" | "swipe";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    startDist: number;
    startScale: number;
    moved: boolean;
  }>({ mode: "none", startX: 0, startY: 0, origX: 0, origY: 0, startDist: 0, startScale: 1, moved: false });
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const suppressBackdropClickRef = useRef(false);

  const current = images[index] ?? images[0];
  const hasMultiple = images.length > 1;

  const resetTransform = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const goPrev = useCallback(() => {
    if (images.length <= 1) return;
    setIndex((i) => (i - 1 + images.length) % images.length);
    resetTransform();
  }, [images.length, resetTransform]);

  const goNext = useCallback(() => {
    if (images.length <= 1) return;
    setIndex((i) => (i + 1) % images.length);
    resetTransform();
  }, [images.length, resetTransform]);

  const applyZoom = useCallback((nextScale: number) => {
    const clamped = clamp(Number(nextScale.toFixed(3)), MIN_SCALE, MAX_SCALE);
    setScale(clamped);
    if (clamped <= 1.01) {
      setOffset({ x: 0, y: 0 });
    }
  }, []);

  const toggleDoubleTapZoom = useCallback(() => {
    if (scaleRef.current > 1.15) {
      resetTransform();
    } else {
      applyZoom(2.4);
    }
  }, [applyZoom, resetTransform]);

  // Keyboard shortcuts (Escape, ArrowLeft/Right, +/-/0)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        applyZoom(scaleRef.current * 1.3);
      } else if (event.key === "-") {
        event.preventDefault();
        applyZoom(scaleRef.current / 1.3);
      } else if (event.key === "0") {
        event.preventDefault();
        resetTransform();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, goPrev, goNext, applyZoom, resetTransform]);

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
    applyZoom(scaleRef.current * factor);
  };

  // Mouse pan when zoomed on desktop
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === "touch") return;
    if (event.button !== 0) return;
    if (scaleRef.current <= 1.02) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    mouseDragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      origX: offsetRef.current.x,
      origY: offsetRef.current.y,
      moved: false,
    };
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = mouseDragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    const maxPanX = (window.innerWidth * (scaleRef.current - 1)) / 2 + 160;
    const maxPanY = (window.innerHeight * (scaleRef.current - 1)) / 2 + 160;
    setOffset({
      x: clamp(drag.origX + dx, -maxPanX, maxPanX),
      y: clamp(drag.origY + dy, -maxPanY, maxPanY),
    });
  };

  const onPointerUp = (): void => {
    if (mouseDragRef.current?.moved) {
      suppressBackdropClickRef.current = true;
      window.setTimeout(() => {
        suppressBackdropClickRef.current = false;
      }, 80);
    }
    mouseDragRef.current = null;
    setDragging(false);
  };

  // Native multi-touch pinch-to-zoom, pan, swipe, and double-tap for iPhone/Android PWA
  const onTouchStart = (event: ReactTouchEvent<HTMLDivElement>): void => {
    const t = event.touches;
    if (t.length === 2) {
      touchRef.current = {
        mode: "pinch",
        startX: (t[0].clientX + t[1].clientX) / 2,
        startY: (t[0].clientY + t[1].clientY) / 2,
        origX: offsetRef.current.x,
        origY: offsetRef.current.y,
        startDist: Math.max(10, touchDist(t[0], t[1])),
        startScale: scaleRef.current,
        moved: true,
      };
      setDragging(true);
      return;
    }
    if (t.length === 1) {
      const p = t[0];
      touchRef.current = {
        mode: scaleRef.current > 1.05 ? "pan" : "swipe",
        startX: p.clientX,
        startY: p.clientY,
        origX: offsetRef.current.x,
        origY: offsetRef.current.y,
        startDist: 0,
        startScale: scaleRef.current,
        moved: false,
      };
      if (scaleRef.current > 1.05) setDragging(true);
    }
  };

  const onTouchMove = (event: ReactTouchEvent<HTMLDivElement>): void => {
    const t = event.touches;
    const state = touchRef.current;
    if (state.mode === "pinch" && t.length === 2) {
      const dist = touchDist(t[0], t[1]);
      const nextScale = clamp(state.startScale * (dist / state.startDist), MIN_SCALE, MAX_SCALE);
      const midX = (t[0].clientX + t[1].clientX) / 2;
      const midY = (t[0].clientY + t[1].clientY) / 2;
      setScale(nextScale);
      if (nextScale <= 1.01) {
        setOffset({ x: 0, y: 0 });
      } else {
        const maxPanX = (window.innerWidth * (nextScale - 1)) / 2 + 120;
        const maxPanY = (window.innerHeight * (nextScale - 1)) / 2 + 120;
        setOffset({
          x: clamp(state.origX + (midX - state.startX), -maxPanX, maxPanX),
          y: clamp(state.origY + (midY - state.startY), -maxPanY, maxPanY),
        });
      }
      return;
    }
    if (state.mode === "pan" && t.length === 1) {
      const dx = t[0].clientX - state.startX;
      const dy = t[0].clientY - state.startY;
      if (Math.hypot(dx, dy) > 5) state.moved = true;
      const maxPanX = (window.innerWidth * (scaleRef.current - 1)) / 2 + 120;
      const maxPanY = (window.innerHeight * (scaleRef.current - 1)) / 2 + 120;
      setOffset({
        x: clamp(state.origX + dx, -maxPanX, maxPanX),
        y: clamp(state.origY + dy, -maxPanY, maxPanY),
      });
      return;
    }
    if (state.mode === "swipe" && t.length === 1) {
      const dx = t[0].clientX - state.startX;
      const dy = t[0].clientY - state.startY;
      if (Math.hypot(dx, dy) > 8) state.moved = true;
    }
  };

  const onTouchEnd = (event: ReactTouchEvent<HTMLDivElement>): void => {
    const state = touchRef.current;
    setDragging(false);

    if (event.touches.length > 0) return;

    if (state.mode === "swipe" && state.moved && hasMultiple) {
      const changed = event.changedTouches[0];
      if (changed) {
        const dx = changed.clientX - state.startX;
        const dy = changed.clientY - state.startY;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          suppressBackdropClickRef.current = true;
          window.setTimeout(() => {
            suppressBackdropClickRef.current = false;
          }, 120);
          if (dx > 0) goPrev();
          else goNext();
          touchRef.current.mode = "none";
          return;
        }
      }
    }

    // Double-tap on the image toggles zoom
    if (!state.moved && event.changedTouches[0]) {
      const tap = event.changedTouches[0];
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "IMG") {
        const now = Date.now();
        const prev = lastTapRef.current;
        if (prev && now - prev.time < 300 && Math.hypot(tap.clientX - prev.x, tap.clientY - prev.y) < 36) {
          lastTapRef.current = null;
          suppressBackdropClickRef.current = true;
          window.setTimeout(() => {
            suppressBackdropClickRef.current = false;
          }, 120);
          toggleDoubleTapZoom();
        } else {
          lastTapRef.current = { time: now, x: tap.clientX, y: tap.clientY };
        }
      }
    }

    if (state.moved) {
      suppressBackdropClickRef.current = true;
      window.setTimeout(() => {
        suppressBackdropClickRef.current = false;
      }, 100);
    }
    touchRef.current.mode = "none";
  };

  if (!current) return null;

  const content = (
    <div
      className="img-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={current.alt || tr("Image viewer", "图片查看器")}
      onClick={(event) => {
        if (suppressBackdropClickRef.current) return;
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="img-lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <div className="img-lightbox-meta">
          {hasMultiple && (
            <span className="img-lightbox-counter">
              {index + 1} / {images.length}
            </span>
          )}
          <span className="img-lightbox-zoom-pct">{Math.round(scale * 100)}%</span>
        </div>

        <div className="img-lightbox-actions">
          <button
            type="button"
            className="img-lightbox-btn"
            title={tr("Zoom out (-)", "缩小 (-)")}
            aria-label={tr("Zoom out", "缩小")}
            disabled={scale <= MIN_SCALE + 0.01}
            onClick={() => applyZoom(scale / 1.35)}
          >
            <ZoomOut size={18} />
          </button>
          <button
            type="button"
            className="img-lightbox-btn"
            title={tr("Reset zoom (0)", "重置缩放 (0)")}
            aria-label={tr("Reset zoom", "重置缩放")}
            disabled={scale <= MIN_SCALE + 0.01 && offset.x === 0 && offset.y === 0}
            onClick={resetTransform}
          >
            <RotateCcw size={16} />
          </button>
          <button
            type="button"
            className="img-lightbox-btn"
            title={tr("Zoom in (+)", "放大 (+)")}
            aria-label={tr("Zoom in", "放大")}
            disabled={scale >= MAX_SCALE - 0.01}
            onClick={() => applyZoom(scale * 1.35)}
          >
            <ZoomIn size={18} />
          </button>
          <button
            type="button"
            className="img-lightbox-btn is-close"
            title={tr("Close (Esc)", "关闭 (Esc)")}
            aria-label={tr("Close", "关闭")}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {hasMultiple && (
        <>
          <button
            type="button"
            className="img-lightbox-nav is-prev"
            title={tr("Previous image", "上一张")}
            aria-label={tr("Previous image", "上一张")}
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
          >
            <ChevronLeft size={24} />
          </button>
          <button
            type="button"
            className="img-lightbox-nav is-next"
            title={tr("Next image", "下一张")}
            aria-label={tr("Next image", "下一张")}
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
          >
            <ChevronRight size={24} />
          </button>
        </>
      )}

      <div
        className={`img-lightbox-stage${scale > 1.02 ? " is-zoomed" : ""}${dragging ? " is-dragging" : ""}`}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onClick={(event) => {
          if (suppressBackdropClickRef.current) return;
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          src={current.src}
          alt={current.alt}
          draggable={false}
          className="img-lightbox-img"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: dragging ? "none" : "transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)",
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            toggleDoubleTapZoom();
          }}
        />
      </div>

      {current.alt && (
        <div className="img-lightbox-caption" onClick={(e) => e.stopPropagation()}>
          <span>{current.alt}</span>
        </div>
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
