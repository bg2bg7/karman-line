import { useCallback, useEffect, useRef, useState } from "react";
import type { CardFull } from "@game/cards";
import { getCardOrientation, type DirectorFace } from "@game/card-renderer";
import { ASPECT_HEX, getCardFull } from "../lib/cards";
import { CardView } from "./CardView";

export interface CardChipProps {
  id: string;
  onSelect?: (card: CardFull) => void;
}

interface PopoverPos {
  top: number;
  left: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(148, 163, 184, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function CardChip({ id, onSelect }: CardChipProps) {
  const card = getCardFull(id);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [directorFace, setDirectorFace] = useState<DirectorFace>("COMMAND");
  const [pos, setPos] = useState<PopoverPos>({ top: 0, left: 0 });

  if (!card) {
    throw new Error(`[CardChip] Unknown card ID "${id}" in zero-margin-v0.1.0-draft registry`);
  }

  const isDirector = card.cardType === "DIRECTOR";
  const hoverIsLandscape =
    getCardOrientation(card, isDirector ? "COMMAND" : undefined) === "LANDSCAPE";
  const modalIsLandscape =
    getCardOrientation(card, isDirector ? directorFace : undefined) === "LANDSCAPE";

  const primaryAspect = card.aspects[0];
  const tintHex = primaryAspect ? ASPECT_HEX[primaryAspect] : "#94a3b8";

  const computePopoverPosition = useCallback(() => {
    const el = btnRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const popWidth = hoverIsLandscape ? 336 : 252;
    const popHeight = hoverIsLandscape ? 250 : 360;
    const pad = 12;

    let left = rect.left + rect.width / 2 - popWidth / 2;
    left = Math.max(pad, Math.min(window.innerWidth - popWidth - pad, left));

    // Prefer above the chip; flip below if insufficient space above
    let top = rect.top - popHeight - 10;
    if (top < pad) {
      top = Math.min(window.innerHeight - popHeight - pad, rect.bottom + 10);
    }
    setPos({ top: Math.max(pad, top), left });
  }, [hoverIsLandscape]);

  const handleOpenHover = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) return;
    computePopoverPosition();
    setHoverOpen(true);
  };

  const handleCloseHover = () => {
    setHoverOpen(false);
  };

  const handleClick = () => {
    setHoverOpen(false);
    if (onSelect) {
      onSelect(card);
    } else {
      setDirectorFace("COMMAND");
      setModalOpen(true);
    }
  };

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModalOpen(false);
      } else if ((e.key === "f" || e.key === "F") && isDirector) {
        e.preventDefault();
        setDirectorFace((prev) => (prev === "COMMAND" ? "DEPLOYED" : "COMMAND"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen, isDirector]);

  return (
    <span
      className="card-chip-wrap"
      onMouseEnter={handleOpenHover}
      onMouseLeave={handleCloseHover}
    >
      <button
        ref={btnRef}
        type="button"
        className="card-chip"
        data-card-id={card.id}
        style={{
          borderColor: hexToRgba(tintHex, 0.55),
          backgroundColor: hexToRgba(tintHex, 0.12),
        }}
        onFocus={handleOpenHover}
        onBlur={handleCloseHover}
        onClick={handleClick}
        aria-expanded={hoverOpen || modalOpen}
        aria-label={`Inspect ${card.id} ${card.name}`}
      >
        <span className="card-chip-dot" style={{ backgroundColor: tintHex }} />
        <span className="card-chip-id">{card.id}</span>
        <span className="card-chip-sep" aria-hidden="true">
          ·
        </span>
        <span className="card-chip-name">{card.name}</span>
      </button>

      {hoverOpen && (
        <span
          className={`card-chip-popover ${hoverIsLandscape ? "card-chip-popover--landscape" : ""}`}
          role="tooltip"
          style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
        >
          <CardView
            card={card}
            width={hoverIsLandscape ? 320 : 236}
            {...(isDirector ? { face: "COMMAND" } : {})}
          />
        </span>
      )}

      {modalOpen && (
        <span
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${card.id} ${card.name}`}
          onClick={() => setModalOpen(false)}
        >
          <span
            className="card-chip-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="card-chip-modal-header">
              <span className="mono" style={{ fontSize: "12px", fontWeight: 700 }}>
                {card.id} · {card.name}
              </span>
              <div style={{ display: "flex", gap: "6px" }}>
                {isDirector && (
                  <button
                    type="button"
                    className="btn btn-sm btn-amber"
                    onClick={() =>
                      setDirectorFace((prev) => (prev === "COMMAND" ? "DEPLOYED" : "COMMAND"))
                    }
                  >
                    ↻ Flip
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setModalOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <CardView
              card={card}
              width={modalIsLandscape ? 360 : 280}
              {...(isDirector ? { face: directorFace } : {})}
            />
          </span>
        </span>
      )}
    </span>
  );
}
