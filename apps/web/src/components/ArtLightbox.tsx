import { useEffect, useMemo, useState } from "react";
import type { CardFull } from "@game/cards";
import { renderCardArtSvg } from "@game/card-renderer";

export interface ArtLightboxProps {
  card: CardFull;
  onClose: () => void;
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
}

const ZOOM_STEPS = [1, 1.5, 2, 2.75] as const;

export function ArtLightbox({ card, onClose, onPrev, onNext }: ArtLightboxProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Reset zoom/pan when switching cards
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [card.id]);

  // Keyboard shortcuts: Esc to close, Left/Right to step, +/-/0 to zoom
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && onPrev) {
        onPrev();
      } else if (e.key === "ArrowRight" && onNext) {
        onNext();
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => {
          const next = Math.max(1, Number((z - 0.5).toFixed(2)));
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onPrev, onNext]);

  const fallbackArtSvg = useMemo(() => {
    if (card.artAsset) return null;
    return renderCardArtSvg(card);
  }, [card]);

  const artHref = card.artAsset ? `./${card.artAsset.replace(/^\.?\//, "")}` : null;

  const cycleZoom = () => {
    setZoom((current) => {
      const next = ZOOM_STEPS.find((s) => s > current + 0.05) ?? 1;
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  return (
    <div
      className="art-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Zoomed artwork for ${card.name}`}
      data-testid="art-lightbox"
      onClick={onClose}
    >
      <div className="art-lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <div className="art-lightbox-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span className="badge badge-cyan">{card.id}</span>
            <strong style={{ fontSize: "15px" }}>{card.name}</strong>
            {card.draftTier && <span className="badge badge-amber">{card.draftTier}</span>}
            <span className="badge">{card.polity.replace(/_/g, " ")}</span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {ZOOM_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                className={`btn btn-sm ${Math.abs(zoom - step) < 0.05 ? "btn-primary" : ""}`}
                onClick={() => {
                  setZoom(step);
                  if (step === 1) setPan({ x: 0, y: 0 });
                }}
              >
                {step === 1 ? "Fit" : `${step}×`}
              </button>
            ))}
            {onPrev && (
              <button type="button" className="btn btn-sm" onClick={onPrev} title="Previous card (←)">
                ←
              </button>
            )}
            {onNext && (
              <button type="button" className="btn btn-sm" onClick={onNext} title="Next card (→)">
                →
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onClose} title="Close (Esc)">
              Close
            </button>
          </div>
        </div>

        <div
          className={`art-lightbox-stage ${zoom > 1 ? "is-zoomed" : ""} ${dragging ? "is-dragging" : ""}`}
          onWheel={(e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.25 : -0.25;
            setZoom((z) => {
              const next = Math.min(3, Math.max(1, Number((z + delta).toFixed(2))));
              if (next === 1) setPan({ x: 0, y: 0 });
              return next;
            });
          }}
          onMouseDown={(e) => {
            if (zoom <= 1) return;
            setDragging(true);
            setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
          }}
          onMouseMove={(e) => {
            if (!dragging) return;
            setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
          }}
          onMouseUp={() => setDragging(false)}
          onMouseLeave={() => setDragging(false)}
          onDoubleClick={cycleZoom}
        >
          <div
            className="art-lightbox-media"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
            onClick={() => {
              if (zoom === 1) cycleZoom();
            }}
          >
            {artHref ? (
              <img src={artHref} alt={card.name} draggable={false} className="art-lightbox-img" />
            ) : (
              <div
                className="art-lightbox-svg"
                dangerouslySetInnerHTML={{ __html: fallbackArtSvg ?? "" }}
              />
            )}
          </div>
        </div>

        <div className="art-lightbox-footer">
          <div style={{ fontStyle: "italic", color: "var(--text-secondary)", fontSize: "13px" }}>
            &ldquo;{card.flavorText}&rdquo;
          </div>
          <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            Scroll or double-click to zoom ({Math.round(zoom * 100)}%) · Drag to pan when zoomed · ←/→ browse · Esc close
          </div>
        </div>
      </div>
    </div>
  );
}
