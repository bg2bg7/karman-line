import { useEffect, useMemo, useState } from "react";
import type { Arena, Aspect, CardFull, CardType, Primitive } from "@game/cards";
import {
  getCardOrientation,
  renderCardArtSvg,
  type DirectorFace,
} from "@game/card-renderer";
import { ArtLightbox } from "../components/ArtLightbox";
import { CardView } from "../components/CardView";
import {
  ALL_ASPECTS,
  ALL_PRIMITIVES,
  getCardArena,
  getCardPrimitives,
  getCardPrintedCost,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_FULL,
  ZERO_MARGIN_MANIFEST,
} from "../lib/cards";

type CostFilter = "ALL" | "0-1" | "2" | "3" | "4" | "5" | "6+";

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

export function CardsPage() {
  const [query, setQuery] = useState("");
  const [aspectFilter, setAspectFilter] = useState<Aspect | "ALL" | "NEUTRAL">("ALL");
  const [arenaFilter, setArenaFilter] = useState<Arena | "ALL">("ALL");
  const [typeFilter, setTypeFilter] = useState<CardType | "ALL">("ALL");
  const [costFilter, setCostFilter] = useState<CostFilter>("ALL");
  const [keywordFilter, setKeywordFilter] = useState<Primitive | "ALL">("ALL");
  const [inspected, setInspected] = useState<CardFull | null>(null);
  const [zoomedCard, setZoomedCard] = useState<CardFull | null>(null);
  const [zoomedArt, setZoomedArt] = useState<CardFull | null>(null);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [directorFaces, setDirectorFaces] = useState<Record<string, DirectorFace>>({});

  const getDirectorFace = (cardId: string): DirectorFace =>
    directorFaces[cardId] ?? "COMMAND";

  const toggleDirectorFace = (cardId: string) => {
    setDirectorFaces((prev) => ({
      ...prev,
      [cardId]: prev[cardId] === "DEPLOYED" ? "COMMAND" : "DEPLOYED",
    }));
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ZERO_MARGIN_FULL.filter((card) => {
      if (q) {
        const hay = `${card.id} ${card.name} ${card.rulesText} ${card.commandText ?? ""} ${card.commandFlavorText ?? ""} ${card.flavorText} ${card.polity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (aspectFilter === "NEUTRAL") {
        if (card.aspects.length !== 0) return false;
      } else if (aspectFilter !== "ALL") {
        if (!(card.aspects as readonly Aspect[]).includes(aspectFilter)) return false;
      }
      if (arenaFilter !== "ALL") {
        if (getCardArena(card) !== arenaFilter) return false;
      }
      if (typeFilter !== "ALL") {
        if (card.cardType !== typeFilter) return false;
      }
      if (costFilter !== "ALL") {
        const cost = getCardPrintedCost(card);
        if (costFilter === "0-1" && cost > 1) return false;
        if (costFilter === "2" && cost !== 2) return false;
        if (costFilter === "3" && cost !== 3) return false;
        if (costFilter === "4" && cost !== 4) return false;
        if (costFilter === "5" && cost !== 5) return false;
        if (costFilter === "6+" && cost < 6) return false;
      }
      if (keywordFilter !== "ALL") {
        if (!getCardPrimitives(card).includes(keywordFilter)) return false;
      }
      return true;
    });
  }, [query, aspectFilter, arenaFilter, typeFilter, costFilter, keywordFilter]);

  const inspectedIndex = useMemo(
    () => (inspected ? filtered.findIndex((c) => c.id === inspected.id) : -1),
    [filtered, inspected],
  );

  const canStepFiltered = inspectedIndex >= 0 && filtered.length > 1;

  const stepInspected = (delta: -1 | 1) => {
    if (!canStepFiltered) return;
    const nextIdx = (inspectedIndex + delta + filtered.length) % filtered.length;
    const nextCard = filtered[nextIdx];
    if (nextCard) {
      setInspected(nextCard);
      if (zoomedCard) setZoomedCard(nextCard);
    }
  };

  useEffect(() => {
    if (!inspected && !zoomedCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (zoomedArt) return;
      const activeCard = zoomedCard ?? inspected;
      if ((e.key === "f" || e.key === "F") && activeCard?.cardType === "DIRECTOR") {
        e.preventDefault();
        toggleDirectorFace(activeCard.id);
        return;
      }
      if (e.key === "Escape") {
        if (zoomedCard) setZoomedCard(null);
        else setInspected(null);
      } else if (e.key === "ArrowLeft" && canStepFiltered) {
        e.preventDefault();
        stepInspected(-1);
      } else if (e.key === "ArrowRight" && canStepFiltered) {
        e.preventDefault();
        stepInspected(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const resetFilters = () => {
    setQuery("");
    setAspectFilter("ALL");
    setArenaFilter("ALL");
    setTypeFilter("ALL");
    setCostFilter("ALL");
    setKeywordFilter("ALL");
  };

  return (
    <div>
      <section className="panel" style={{ marginBottom: "16px" }}>
        <div className="panel-header">
          <div>
            <h1 className="panel-title">Zero Margin Card Registry</h1>
            <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "4px" }}>
              SET: <span style={{ color: "var(--text-primary)" }}>{ZERO_MARGIN_MANIFEST.setId}</span>
              {" · "}
              MECH_HASH:{" "}
              <span style={{ color: "var(--accent-cyan)" }}>
                {ZERO_MARGIN_MANIFEST.mechHash.slice(0, 16)}…
              </span>
              {" · "}
              FORMAT_HASH:{" "}
              <span style={{ color: "var(--accent-emerald)" }}>
                {ZERO_MARGIN_FORMAT.formatHash.slice(0, 16)}…
              </span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span className="badge badge-emerald">VERIFIED SHA-256</span>
            <span className="badge badge-cyan">
              {filtered.length} / {ZERO_MARGIN_FULL.length} CARDS
            </span>
          </div>
        </div>

        <div className="filter-bar">
          <input
            type="search"
            className="input"
            style={{ minWidth: "240px", flex: "1 1 240px" }}
            placeholder="Search ID, name, rules text, polity..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search cards"
          />

          <select
            className="select"
            value={aspectFilter}
            onChange={(e) => setAspectFilter(e.target.value as Aspect | "ALL" | "NEUTRAL")}
            aria-label="Filter by aspect"
          >
            <option value="ALL">All Aspects</option>
            <option value="NEUTRAL">Neutral (No Aspect)</option>
            {ALL_ASPECTS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={arenaFilter}
            onChange={(e) => setArenaFilter(e.target.value as Arena | "ALL")}
            aria-label="Filter by arena"
          >
            <option value="ALL">All Arenas</option>
            <option value="ORBITAL">Orbital</option>
            <option value="SURFACE">Surface</option>
          </select>

          <select
            className="select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as CardType | "ALL")}
            aria-label="Filter by card type"
          >
            <option value="ALL">All Types</option>
            <option value="COLONY">Colony</option>
            <option value="DIRECTOR">Director</option>
            <option value="UNIT">Unit</option>
            <option value="EVENT">Event</option>
          </select>

          <select
            className="select"
            value={costFilter}
            onChange={(e) => setCostFilter(e.target.value as CostFilter)}
            aria-label="Filter by cost"
          >
            <option value="ALL">Any Cost</option>
            <option value="0-1">Cost 0–1</option>
            <option value="2">Cost 2</option>
            <option value="3">Cost 3</option>
            <option value="4">Cost 4</option>
            <option value="5">Cost 5</option>
            <option value="6+">Cost 6+</option>
          </select>

          <select
            className="select"
            value={keywordFilter}
            onChange={(e) => setKeywordFilter(e.target.value as Primitive | "ALL")}
            aria-label="Filter by keyword"
          >
            <option value="ALL">Any Keyword</option>
            {ALL_PRIMITIVES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <button type="button" className="btn btn-sm" onClick={resetFilters}>
            Reset
          </button>
        </div>
      </section>

      <div className="cards-grid">
        {filtered.map((card) => {
          const isDirector = card.cardType === "DIRECTOR";
          const face = isDirector ? getDirectorFace(card.id) : undefined;
          const isLandscape = getCardOrientation(card, face) === "LANDSCAPE";
          return (
            <div
              key={card.id}
              className={`card-tile-wrap ${isLandscape ? "card-tile-wrap--landscape" : ""}`}
            >
              <CardView
                card={card}
                {...(face !== undefined ? { face } : {})}
                interactive
                onClick={() => setInspected(card)}
              />
              {isDirector && (
                <button
                  type="button"
                  className="card-flip-fab"
                  data-testid={`flip-card-${card.id}`}
                  title={`Flip ${card.name} (${face === "COMMAND" ? "Show Deployed Unit Back" : "Show Command Front"})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleDirectorFace(card.id);
                  }}
                >
                  ↻ {face === "COMMAND" ? "Flip: Unit" : "Flip: Cmd"}
                </button>
              )}
              <button
                type="button"
                className="card-zoom-fab"
                data-testid={`zoom-art-${card.id}`}
                title={`Zoom artwork for ${card.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setZoomedArt(card);
                }}
              >
                Zoom Art
              </button>
            </div>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <div className="panel" style={{ textAlign: "center", marginTop: "16px" }}>
          <p className="mono" style={{ color: "var(--text-muted)" }}>
            No cards match the active telemetry filters.
          </p>
        </div>
      )}

      {inspected && (() => {
        const isDirector = inspected.cardType === "DIRECTOR";
        const inspectedFace = isDirector ? getDirectorFace(inspected.id) : undefined;
        const isLandscape = getCardOrientation(inspected, inspectedFace) === "LANDSCAPE";
        const activeArtAsset =
          isDirector && inspectedFace === "COMMAND"
            ? (inspected.commandArtAsset ?? inspected.artAsset)
            : inspected.artAsset;
        return (
          <div
            className="modal-backdrop"
            data-testid="card-detail-modal"
            onClick={() => setInspected(null)}
          >
            <div className="modal-carousel-shell" onClick={(e) => e.stopPropagation()}>
              {canStepFiltered && (
                <button
                  type="button"
                  className="modal-nav-arrow modal-nav-prev"
                  data-testid="modal-prev-card-btn"
                  aria-label="Previous filtered card"
                  title="Previous card (←)"
                  onClick={() => stepInspected(-1)}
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
                    if (dx <= -48) stepInspected(1);
                    else if (dx >= 48) stepInspected(-1);
                  }
                  setTouchStartX(null);
                }}
              >
                <div className="panel-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <h2 className="panel-title" data-testid="modal-card-title">
                      {inspected.id} — {inspected.name}
                    </h2>
                    {isDirector && (
                      <span className="badge badge-amber">
                        {inspectedFace === "COMMAND" ? "FRONT: COMMAND (H)" : "BACK: DEPLOYED UNIT (V)"}
                      </span>
                    )}
                    {inspectedIndex >= 0 && (
                      <span className="badge" data-testid="modal-card-position">
                        {inspectedIndex + 1} / {filtered.length}
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {canStepFiltered && (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Previous card (←)"
                          onClick={() => stepInspected(-1)}
                        >
                          ← Prev
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Next card (→)"
                          onClick={() => stepInspected(1)}
                        >
                          Next →
                        </button>
                      </>
                    )}
                    {isDirector && (
                      <button
                        type="button"
                        className="btn btn-sm btn-amber"
                        data-testid="modal-flip-card-btn"
                        title="Flip double-sided Director (F)"
                        onClick={() => toggleDirectorFace(inspected.id)}
                      >
                        ↻ Flip ({inspectedFace === "COMMAND" ? "Deployed" : "Command"})
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      data-testid="modal-zoom-art-btn"
                      onClick={() => setZoomedArt(inspected)}
                    >
                      Zoom Art
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setInspected(null)}>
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
                      card={inspected}
                      width={isLandscape ? 352 : 252}
                      {...(inspectedFace !== undefined ? { face: inspectedFace } : {})}
                      interactive
                      onClick={() => setZoomedCard(inspected)}
                    />
                  </div>
                  <div>
                    <div
                      className="modal-art-preview"
                      role="button"
                      tabIndex={0}
                      title="Click to zoom artwork"
                      onClick={() => setZoomedArt(inspected)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setZoomedArt(inspected);
                        }
                      }}
                    >
                      {activeArtAsset ? (
                        <img
                          src={`./${activeArtAsset.replace(/^\.?\//, "")}`}
                          alt={inspected.name}
                        />
                      ) : (
                        <div
                          style={{ width: "100%", height: "100%" }}
                          dangerouslySetInnerHTML={{ __html: renderCardArtSvg(inspected) }}
                        />
                      )}
                      <span className="modal-art-preview-hint">Click to zoom</span>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" }}>
                      <span className="badge badge-cyan">{inspected.cardType}</span>
                      {inspected.draftTier && <span className="badge">{inspected.draftTier}</span>}
                      <span className="badge" data-testid="modal-polity-pill">
                        {formatPolityLabel(inspected.polity)}
                      </span>
                      {inspected.aspects.map((a, idx) => (
                        <span
                          key={`${a}-${idx}`}
                          className={`badge ${aspectBadgeClass(a)}`}
                          data-testid={`modal-aspect-pill-${a.toLowerCase()}`}
                        >
                          {a}
                        </span>
                      ))}
                      {getCardArena(inspected) && (
                        <span
                          className={`badge ${arenaBadgeClass(getCardArena(inspected)!)}`}
                          data-testid={`modal-arena-pill-${getCardArena(inspected)!.toLowerCase()}`}
                        >
                          {getCardArena(inspected)}
                        </span>
                      )}
                    </div>
                    {inspected.commandText && (
                      <p>
                        <strong>Command Action (Front):</strong> {inspected.commandText}
                      </p>
                    )}
                    {inspected.rulesText && (
                      <p>
                        <strong>{isDirector ? "Deployed Unit (Back):" : "Rules:"}</strong>{" "}
                        {inspected.rulesText}
                      </p>
                    )}
                    {isDirector && inspected.commandFlavorText && (
                      <p style={{ fontStyle: "italic", color: "var(--text-muted)" }}>
                        <strong style={{ fontStyle: "normal", color: "var(--text-secondary)" }}>
                          Command Flavor:
                        </strong>{" "}
                        {inspected.commandFlavorText}
                      </p>
                    )}
                    <p style={{ fontStyle: "italic", color: "var(--text-muted)" }}>
                      {isDirector && (
                        <strong style={{ fontStyle: "normal", color: "var(--text-secondary)" }}>
                          Deployed Flavor:{" "}
                        </strong>
                      )}
                      {inspected.flavorText}
                    </p>
                    <details style={{ marginTop: "12px" }}>
                      <summary className="mono" style={{ cursor: "pointer", fontSize: "11px", color: "var(--accent-cyan)" }}>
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
                        {JSON.stringify(inspected, null, 2)}
                      </pre>
                    </details>
                  </div>
                </div>
              </div>

              {canStepFiltered && (
                <button
                  type="button"
                  className="modal-nav-arrow modal-nav-next"
                  data-testid="modal-next-card-btn"
                  aria-label="Next filtered card"
                  title="Next card (→)"
                  onClick={() => stepInspected(1)}
                >
                  ›
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {zoomedCard && (() => {
        const isDirector = zoomedCard.cardType === "DIRECTOR";
        const zoomedFace = isDirector ? getDirectorFace(zoomedCard.id) : undefined;
        const zoomedIsLandscape = getCardOrientation(zoomedCard, zoomedFace) === "LANDSCAPE";
        return (
          <div
            className="card-zoom-backdrop"
            data-testid="enlarged-card-lightbox"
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
                  {...(zoomedFace !== undefined ? { face: zoomedFace } : {})}
                />
              </div>
              <div className="card-zoom-toolbar">
                {isDirector && (
                  <button
                    type="button"
                    className="btn btn-sm btn-amber"
                    onClick={() => toggleDirectorFace(zoomedCard.id)}
                  >
                    ↻ Flip ({zoomedFace === "COMMAND" ? "Deployed" : "Command"})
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
                  data-testid="close-enlarged-card-btn"
                  onClick={() => setZoomedCard(null)}
                >
                  Close (Esc)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {zoomedArt && (
        <ArtLightbox
          card={zoomedArt}
          onClose={() => setZoomedArt(null)}
          onPrev={
            filtered.length > 1
              ? () => {
                  const idx = filtered.findIndex((c) => c.id === zoomedArt.id);
                  const prevIdx = idx <= 0 ? filtered.length - 1 : idx - 1;
                  const nextCard = filtered[prevIdx];
                  if (nextCard) {
                    setZoomedArt(nextCard);
                    if (inspected) setInspected(nextCard);
                  }
                }
              : undefined
          }
          onNext={
            filtered.length > 1
              ? () => {
                  const idx = filtered.findIndex((c) => c.id === zoomedArt.id);
                  const nextIdx = idx < 0 || idx >= filtered.length - 1 ? 0 : idx + 1;
                  const nextCard = filtered[nextIdx];
                  if (nextCard) {
                    setZoomedArt(nextCard);
                    if (inspected) setInspected(nextCard);
                  }
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
