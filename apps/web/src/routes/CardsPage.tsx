import { useMemo, useState } from "react";
import type { Arena, Aspect, CardFull, CardType, Primitive } from "@game/cards";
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

export function CardsPage() {
  const [query, setQuery] = useState("");
  const [aspectFilter, setAspectFilter] = useState<Aspect | "ALL" | "NEUTRAL">("ALL");
  const [arenaFilter, setArenaFilter] = useState<Arena | "ALL">("ALL");
  const [typeFilter, setTypeFilter] = useState<CardType | "ALL">("ALL");
  const [costFilter, setCostFilter] = useState<CostFilter>("ALL");
  const [keywordFilter, setKeywordFilter] = useState<Primitive | "ALL">("ALL");
  const [inspected, setInspected] = useState<CardFull | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ZERO_MARGIN_FULL.filter((card) => {
      if (q) {
        const hay = `${card.id} ${card.name} ${card.rulesText} ${card.commandText ?? ""} ${card.flavorText} ${card.polity}`.toLowerCase();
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
        {filtered.map((card) => (
          <CardView
            key={card.id}
            card={card}
            interactive
            onClick={() => setInspected(card)}
          />
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="panel" style={{ textAlign: "center", marginTop: "16px" }}>
          <p className="mono" style={{ color: "var(--text-muted)" }}>
            No cards match the active telemetry filters.
          </p>
        </div>
      )}

      {inspected && (
        <div className="modal-backdrop" onClick={() => setInspected(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2 className="panel-title">
                {inspected.id} — {inspected.name}
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setInspected(null)}>
                Close
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: "18px", alignItems: "start" }}>
              <CardView card={inspected} width={252} />
              <div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" }}>
                  <span className="badge badge-cyan">{inspected.cardType}</span>
                  <span className="badge">{inspected.polity}</span>
                  {inspected.aspects.map((a, idx) => (
                    <span key={`${a}-${idx}`} className="badge badge-amber">
                      {a}
                    </span>
                  ))}
                  {getCardArena(inspected) && (
                    <span className="badge badge-emerald">{getCardArena(inspected)}</span>
                  )}
                </div>
                {inspected.commandText && (
                  <p>
                    <strong>Command Action:</strong> {inspected.commandText}
                  </p>
                )}
                <p>
                  <strong>Rules:</strong> {inspected.rulesText || "—"}
                </p>
                <p style={{ fontStyle: "italic", color: "var(--text-muted)" }}>
                  &ldquo;{inspected.flavorText}&rdquo;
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
        </div>
      )}
    </div>
  );
}
