import { useEffect, useState } from "react";
import type { Arena, Aspect, CardFull } from "@game/cards";
import {
  getCardOrientation,
  renderCardArtSvg,
  type DirectorFace,
} from "@game/card-renderer";
import { getCardArena } from "../lib/cards";
import { ArtLightbox } from "./ArtLightbox";
import { CardView } from "./CardView";

export interface CardInspectModalProps {
  card: CardFull;
  cards?: readonly CardFull[];
  initialFace?: DirectorFace;
  onClose: () => void;
  onSelectCard?: (card: CardFull) => void;
}

const POLITY_DISPLAY_LABELS: Record<string, string> = {
  DROP_FOUNDRIES: "THE DROP-FOUNDRIES",
  THE_DROP_FOUNDRIES: "THE DROP-FOUNDRIES",
  STEWARD_GRID: "THE STEWARD GRID",
  THE_STEWARD_GRID: "THE STEWARD GRID",
  THE_AUDIT: "THE AUDIT",
  THE_BLINDSPOT: "THE BLINDSPOT",
  COLONIAL_BASELINE: "COLONIAL BASELINE",
};

function formatPolityLabel(polity: string): string {
  return POLITY_DISPLAY_LABELS[polity] ?? polity.replace(/_/g, " ");
}

function aspectBadgeClass(aspect: Aspect): string {
  switch (aspect) {
    case "SYMBIOSIS":
      return "badge-symbiosis";
    case "DOMINION":
      return "badge-dominion";
    case "KINETIC":
      return "badge-kinetic";
    case "LOGISTICS":
      return "badge-logistics";
    case "CYBERNETICS":
      return "badge-cybernetics";
    case "SUBVERSION":
      return "badge-subversion";
  }
}

function arenaBadgeClass(arena: Arena): string {
  return arena === "ORBITAL" ? "badge-orbital" : "badge-surface";
}

export function CardInspectModal({
  card,
  cards,
  initialFace = "COMMAND",
  onClose,
  onSelectCard,
}: CardInspectModalProps) {
  const [zoomedCard, setZoomedCard] = useState<CardFull | null>(null);
  const [zoomedArt, setZoomedArt] = useState<CardFull | null>(null);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [directorFace, setDirectorFace] = useState<DirectorFace>(initialFace);

  useEffect(() => {
    setDirectorFace(initialFace);
  }, [card.id, initialFace]);

  const list = cards ?? [];
  const currentIndex = list.findIndex((c) => c.id === card.id);
  const canStep = Boolean(onSelectCard && list.length > 1 && currentIndex >= 0);

  const isDirector = card.cardType === "DIRECTOR";
  const effectiveFace: DirectorFace | undefined = isDirector ? directorFace : undefined;
  const orientation = getCardOrientation(card, effectiveFace);
  const isLandscape = orientation === "LANDSCAPE";

  const toggleFace = () => {
    if (!isDirector) return;
    setDirectorFace((prev) => (prev === "COMMAND" ? "DEPLOYED" : "COMMAND"));
  };

  const stepCard = (delta: -1 | 1) => {
    if (!canStep || !onSelectCard) return;
    const nextIdx = (currentIndex + delta + list.length) % list.length;
    const next = list[nextIdx];
    if (next) onSelectCard(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (zoomedArt) return;
      if ((e.key === "f" || e.key === "F") && isDirector) {
        e.preventDefault();
        setDirectorFace((prev) => (prev === "COMMAND" ? "DEPLOYED" : "COMMAND"));
        return;
      }
      if (zoomedCard) {
        if (e.key === "Escape") {
          e.preventDefault();
          setZoomedCard(null);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && canStep) {
        e.preventDefault();
        stepCard(-1);
      } else if (e.key === "ArrowRight" && canStep) {
        e.preventDefault();
        stepCard(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomedArt, zoomedCard, canStep, currentIndex, list, onClose, isDirector]);

  const arena = getCardArena(card);
  const zoomedOrientation = zoomedCard
    ? getCardOrientation(zoomedCard, zoomedCard.cardType === "DIRECTOR" ? directorFace : undefined)
    : "PORTRAIT";
  const zoomedIsLandscape = zoomedOrientation === "LANDSCAPE";
  const activeArtAsset =
    isDirector && directorFace === "COMMAND"
      ? (card.commandArtAsset ?? card.artAsset)
      : card.artAsset;

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-nav-shell" onClick={(e) => e.stopPropagation()}>
          {canStep && (
            <button
              type="button"
              className="modal-nav-arrow modal-nav-prev"
              aria-label="Previous card"
              title="Previous card (←)"
              onClick={() => stepCard(-1)}
            >
              ‹
            </button>
          )}

          <div
            className={`modal-card ${isLandscape ? "modal-card--landscape" : ""}`}
            onTouchStart={(e) => {
              const t = e.touches[0];
              setTouchStartX(t ? t.clientX : null);
            }}
            onTouchEnd={(e) => {
              if (touchStartX === null) return;
              const t = e.changedTouches[0];
              if (t) {
                const dx = t.clientX - touchStartX;
                if (dx <= -48) stepCard(1);
                else if (dx >= 48) stepCard(-1);
              }
              setTouchStartX(null);
            }}
          >
            <div className="panel-header">
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <h2 className="panel-title">
                  {card.id} — {card.name}
                </h2>
                {isDirector && (
                  <span className="badge badge-amber">
                    {directorFace === "COMMAND" ? "FRONT: COMMAND (H)" : "BACK: DEPLOYED UNIT (V)"}
                  </span>
                )}
                {currentIndex >= 0 && list.length > 0 && (
                  <span className="badge">
                    {currentIndex + 1} / {list.length}
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {canStep && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Previous card (←)"
                      onClick={() => stepCard(-1)}
                    >
                      ← Prev
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Next card (→)"
                      onClick={() => stepCard(1)}
                    >
                      Next →
                    </button>
                  </>
                )}
                {isDirector && (
                  <button
                    type="button"
                    className="btn btn-sm btn-amber"
                    title="Flip double-sided Director (F)"
                    onClick={toggleFace}
                  >
                    ↻ Flip ({directorFace === "COMMAND" ? "Deployed" : "Command"})
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setZoomedArt(card)}
                >
                  Zoom Art
                </button>
                <button type="button" className="btn btn-sm" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>

            <div
              className={`modal-card-grid ${isLandscape ? "modal-card-grid--landscape" : ""}`}
              style={{
                display: "grid",
                gridTemplateColumns: isLandscape ? "356px 1fr" : "260px 1fr",
                gap: "18px",
                alignItems: "start",
              }}
            >
              <div title="Click to enlarge card">
                <CardView
                  card={card}
                  width={isLandscape ? 352 : 252}
                  {...(effectiveFace !== undefined ? { face: effectiveFace } : {})}
                  interactive
                  onClick={() => setZoomedCard(card)}
                />
              </div>
              <div>
                <div
                  className="modal-art-preview"
                  role="button"
                  tabIndex={0}
                  title="Click to zoom artwork"
                  onClick={() => setZoomedArt(card)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setZoomedArt(card);
                    }
                  }}
                >
                  {activeArtAsset ? (
                    <img
                      src={`./${activeArtAsset.replace(/^\.?\//, "")}`}
                      alt={card.name}
                    />
                  ) : (
                    <div
                      style={{ width: "100%", height: "100%" }}
                      dangerouslySetInnerHTML={{ __html: renderCardArtSvg(card) }}
                    />
                  )}
                  <span className="modal-art-preview-hint">Click to zoom</span>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" }}>
                  <span className="badge badge-cyan">{card.cardType}</span>
                  {card.draftTier && <span className="badge">{card.draftTier}</span>}
                  <span className="badge">{formatPolityLabel(card.polity)}</span>
                  {card.aspects.map((a, idx) => (
                    <span key={`${a}-${idx}`} className={`badge ${aspectBadgeClass(a)}`}>
                      {a}
                    </span>
                  ))}
                  {arena && <span className={`badge ${arenaBadgeClass(arena)}`}>{arena}</span>}
                </div>

                {card.commandText && (
                  <p>
                    <strong>Command Action (Front):</strong> {card.commandText}
                  </p>
                )}
                {card.rulesText && (
                  <p>
                    <strong>{isDirector ? "Deployed Unit (Back):" : "Rules:"}</strong>{" "}
                    {card.rulesText}
                  </p>
                )}
                {isDirector && card.commandFlavorText && (
                  <p style={{ fontStyle: "italic", color: "var(--text-muted)" }}>
                    <strong style={{ fontStyle: "normal", color: "var(--text-secondary)" }}>
                      Command Flavor:
                    </strong>{" "}
                    {card.commandFlavorText}
                  </p>
                )}
                <p style={{ fontStyle: "italic", color: "var(--text-muted)" }}>
                  {isDirector && (
                    <strong style={{ fontStyle: "normal", color: "var(--text-secondary)" }}>
                      Deployed Flavor:{" "}
                    </strong>
                  )}
                  {card.flavorText}
                </p>
                <details style={{ marginTop: "12px" }}>
                  <summary
                    className="mono"
                    style={{ cursor: "pointer", fontSize: "11px", color: "var(--accent-cyan)" }}
                  >
                    Mechanical AST JSON
                  </summary>
                  <pre
                    className="mono"
                    style={{
                      fontSize: "11px",
                      background: "var(--bg-obsidian)",
                      padding: "10px",
                      borderRadius: "6px",
                      overflowX: "auto",
                      marginTop: "8px",
                    }}
                  >
                    {JSON.stringify(card, null, 2)}
                  </pre>
                </details>
              </div>
            </div>
          </div>

          {canStep && (
            <button
              type="button"
              className="modal-nav-arrow modal-nav-next"
              aria-label="Next card"
              title="Next card (→)"
              onClick={() => stepCard(1)}
            >
              ›
            </button>
          )}
        </div>
      </div>

      {zoomedCard && (
        <div
          className="card-zoom-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Enlarged card view: ${zoomedCard.name}`}
          onClick={() => setZoomedCard(null)}
        >
          <div className="card-zoom-stage" onClick={(e) => e.stopPropagation()}>
            <div
              className="card-zoom-frame"
              data-orientation={zoomedIsLandscape ? "landscape" : "portrait"}
            >
              <CardView
                card={zoomedCard}
                width={zoomedIsLandscape ? 704 : 504}
                height={zoomedIsLandscape ? 504 : 704}
                {...(zoomedCard.cardType === "DIRECTOR" ? { face: directorFace } : {})}
              />
            </div>
            <div className="card-zoom-toolbar">
              {zoomedCard.cardType === "DIRECTOR" && (
                <button
                  type="button"
                  className="btn btn-sm btn-amber"
                  onClick={toggleFace}
                >
                  ↻ Flip ({directorFace === "COMMAND" ? "Deployed" : "Command"})
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const target = zoomedCard;
                  setZoomedCard(null);
                  setZoomedArt(target);
                }}
              >
                Zoom Art
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setZoomedCard(null)}
              >
                Close (Esc)
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomedArt && (
        <ArtLightbox
          card={zoomedArt}
          onClose={() => setZoomedArt(null)}
          onPrev={
            canStep && onSelectCard
              ? () => {
                  const idx = list.findIndex((c) => c.id === zoomedArt.id);
                  const prevIdx = idx <= 0 ? list.length - 1 : idx - 1;
                  const next = list[prevIdx];
                  if (next) {
                    setZoomedArt(next);
                    onSelectCard(next);
                  }
                }
              : undefined
          }
          onNext={
            canStep && onSelectCard
              ? () => {
                  const idx = list.findIndex((c) => c.id === zoomedArt.id);
                  const nextIdx = idx < 0 || idx >= list.length - 1 ? 0 : idx + 1;
                  const next = list[nextIdx];
                  if (next) {
                    setZoomedArt(next);
                    onSelectCard(next);
                  }
                }
              : undefined
          }
        />
      )}
    </>
  );
}
