import { useEffect, useMemo, useState } from "react";
import type { Aspect, CardFull, DeckList } from "@game/cards";
import { CardView } from "../components/CardView";
import {
  ALL_ASPECTS,
  computeAspectPenalty,
  getCardFull,
  getCardPrintedCost,
  saveCustomDeck,
  STARTER_DECKS,
  ZERO_MARGIN_FULL,
} from "../lib/cards";
import { buildDeckUrl, navigateTo } from "../lib/router";

export interface DecksPageProps {
  initialDeckParam?: string | null;
}

const COLONIES = ZERO_MARGIN_FULL.filter((c) => c.cardType === "COLONY");
const DIRECTORS = ZERO_MARGIN_FULL.filter((c) => c.cardType === "DIRECTOR");
const MAIN_DECK_POOL = ZERO_MARGIN_FULL.filter(
  (c) => c.cardType === "UNIT" || c.cardType === "EVENT",
);

function encodeDeckToBase64Url(deck: DeckList): string {
  const json = JSON.stringify(deck);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeDeckFromBase64Url(encoded: string): DeckList | null {
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as DeckList;
    if (parsed && parsed.colonyId && parsed.directorId && Array.isArray(parsed.mainDeck)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function mainDeckToCounts(ids: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of ids) {
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

function countsToMainDeck(counts: Record<string, number>): string[] {
  const out: string[] = [];
  const sortedIds = Object.keys(counts).sort();
  for (const id of sortedIds) {
    const qty = counts[id] ?? 0;
    for (let i = 0; i < qty; i++) {
      out.push(id);
    }
  }
  return out;
}

export function DecksPage({ initialDeckParam }: DecksPageProps) {
  const defaultStarter = STARTER_DECKS[0]!;
  const [deckName, setDeckName] = useState(defaultStarter.name);
  const [colonyId, setColonyId] = useState(defaultStarter.colonyId);
  const [directorId, setDirectorId] = useState(defaultStarter.directorId);
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    mainDeckToCounts(defaultStarter.mainDeck),
  );
  const [search, setSearch] = useState("");
  const [aspectFilter, setAspectFilter] = useState<Aspect | "ALL">("ALL");
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!initialDeckParam) return;
    const decoded = decodeDeckFromBase64Url(initialDeckParam);
    if (decoded) {
      setDeckName(decoded.name || "Imported Deck");
      setColonyId(decoded.colonyId);
      setDirectorId(decoded.directorId);
      setCounts(mainDeckToCounts(decoded.mainDeck));
      setStatusMessage(`Loaded shared deck "${decoded.name}" from URL.`);
    }
  }, [initialDeckParam]);

  const colony = getCardFull(colonyId) ?? COLONIES[0]!;
  const director = getCardFull(directorId) ?? DIRECTORS[0]!;
  const providedAspects: Aspect[] = useMemo(
    () => [...colony.aspects, ...director.aspects],
    [colony, director],
  );

  const mainDeckArray = useMemo(() => countsToMainDeck(counts), [counts]);
  const totalCards = mainDeckArray.length;

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (totalCards < 40) errs.push(`Need at least 40 main-deck cards (${totalCards}/40).`);
    if (totalCards > 50) errs.push(`Maximum 50 main-deck cards allowed (${totalCards}/50).`);
    for (const [id, qty] of Object.entries(counts)) {
      if (qty > 3) errs.push(`${id} exceeds max 3 copies (${qty}).`);
    }
    return errs;
  }, [counts, totalCards]);

  const isValid = validationErrors.length === 0;

  const filteredPool = useMemo(() => {
    const q = search.trim().toLowerCase();
    return MAIN_DECK_POOL.filter((c) => {
      if (aspectFilter !== "ALL" && !c.aspects.includes(aspectFilter)) return false;
      if (q) {
        const hay = `${c.id} ${c.name} ${c.rulesText} ${c.polity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [search, aspectFilter]);

  const deckEntries = useMemo(() => {
    const entries: Array<{ card: CardFull; qty: number; penalty: number; effectiveCost: number }> =
      [];
    for (const [id, qty] of Object.entries(counts)) {
      if (qty <= 0) continue;
      const card = getCardFull(id);
      if (!card) continue;
      const penalty = computeAspectPenalty(card.aspects, providedAspects);
      entries.push({
        card,
        qty,
        penalty,
        effectiveCost: getCardPrintedCost(card) + penalty,
      });
    }
    entries.sort((a, b) => a.effectiveCost - b.effectiveCost || a.card.name.localeCompare(b.card.name));
    return entries;
  }, [counts, providedAspects]);

  const costCurve = useMemo(() => {
    const buckets = [0, 0, 0, 0, 0, 0, 0]; // 1,2,3,4,5,6,7+
    for (const entry of deckEntries) {
      const idx = Math.max(0, Math.min(6, entry.effectiveCost - 1));
      buckets[idx] = (buckets[idx] ?? 0) + entry.qty;
    }
    return buckets;
  }, [deckEntries]);

  const addCopy = (id: string) => {
    setCounts((prev) => {
      const cur = prev[id] ?? 0;
      if (cur >= 3) return prev;
      if (totalCards >= 50) return prev;
      return { ...prev, [id]: cur + 1 };
    });
  };

  const removeCopy = (id: string) => {
    setCounts((prev) => {
      const cur = prev[id] ?? 0;
      if (cur <= 1) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: cur - 1 };
    });
  };

  const loadStarter = (starterId: string) => {
    const found = STARTER_DECKS.find((d) => d.id === starterId);
    if (!found) return;
    setDeckName(found.name);
    setColonyId(found.colonyId);
    setDirectorId(found.directorId);
    setCounts(mainDeckToCounts(found.mainDeck));
    setStatusMessage(`Loaded starter preset "${found.name}".`);
  };

  const currentDeckList = (): DeckList => ({
    id: `custom-${deckName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: deckName.trim() || "Custom Deck",
    colonyId,
    directorId,
    mainDeck: mainDeckArray,
  });

  const handleCopyJson = async () => {
    const text = JSON.stringify(currentDeckList(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setStatusMessage("Copied DeckList JSON to clipboard.");
    } catch {
      setStatusMessage("Clipboard unavailable — copy JSON from the Import/Export modal.");
      setImportText(text);
      setImportOpen(true);
    }
  };

  const handleCopyShareUrl = async () => {
    const encoded = encodeDeckToBase64Url(currentDeckList());
    const url = buildDeckUrl(encoded);
    try {
      await navigator.clipboard.writeText(url);
      setStatusMessage("Copied shareable #deck= URL to clipboard.");
    } catch {
      setStatusMessage(url);
    }
  };

  const handleImportSubmit = () => {
    try {
      const trimmed = importText.trim();
      const parsed: DeckList | null = trimmed.startsWith("{")
        ? (JSON.parse(trimmed) as DeckList)
        : decodeDeckFromBase64Url(trimmed.replace(/^.*deck=/, ""));
      if (!parsed || !parsed.colonyId || !parsed.directorId || !Array.isArray(parsed.mainDeck)) {
        setStatusMessage("Invalid deck JSON or deck code.");
        return;
      }
      setDeckName(parsed.name || "Imported Deck");
      setColonyId(parsed.colonyId);
      setDirectorId(parsed.directorId);
      setCounts(mainDeckToCounts(parsed.mainDeck));
      setImportOpen(false);
      setImportText("");
      setStatusMessage(`Imported "${parsed.name || "Imported Deck"}" (${parsed.mainDeck.length} cards).`);
    } catch {
      setStatusMessage("Failed to parse deck JSON.");
    }
  };

  const handlePlayDeck = () => {
    if (!isValid) return;
    saveCustomDeck(currentDeckList());
    navigateTo("play");
  };

  return (
    <div>
      <section className="panel" style={{ marginBottom: "16px" }}>
        <div className="panel-header">
          <div>
            <h1 className="panel-title">Deck Forge — Aspect Penalty Telemetry</h1>
            <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "4px" }}>
              Active Aspects:{" "}
              {providedAspects.map((a, idx) => (
                <span key={`${a}-${idx}`} className="badge badge-cyan" style={{ marginRight: "4px" }}>
                  {a}
                </span>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
            <select
              className="select"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) loadStarter(e.target.value);
              }}
              aria-label="Load starter deck preset"
            >
              <option value="" disabled>
                Load Starter Preset...
              </option>
              {STARTER_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={handleCopyJson}>
              Export JSON
            </button>
            <button type="button" className="btn btn-sm" onClick={handleCopyShareUrl}>
              Copy Share URL
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setImportText(JSON.stringify(currentDeckList(), null, 2));
                setImportOpen(true);
              }}
            >
              Import / Raw
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!isValid}
              onClick={handlePlayDeck}
            >
              Test in /play
            </button>
          </div>
        </div>

        <div className="filter-bar">
          <label className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            DECK NAME
            <input
              type="text"
              className="input"
              style={{ marginLeft: "8px", width: "200px" }}
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
            />
          </label>

          <label className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            COLONY
            <select
              className="select"
              style={{ marginLeft: "8px" }}
              value={colonyId}
              onChange={(e) => setColonyId(e.target.value)}
            >
              {COLONIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.aspects.join(", ")})
                </option>
              ))}
            </select>
          </label>

          <label className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            DIRECTOR
            <select
              className="select"
              style={{ marginLeft: "8px" }}
              value={directorId}
              onChange={(e) => setDirectorId(e.target.value)}
            >
              {DIRECTORS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.aspects.join(" / ")})
                </option>
              ))}
            </select>
          </label>
        </div>

        {statusMessage && (
          <div className="mono" style={{ marginTop: "10px", fontSize: "12px", color: "var(--accent-cyan)" }}>
            &gt; {statusMessage}
          </div>
        )}
      </section>

      <div className="decks-layout">
        {/* Left: Card Pool */}
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Card Pool ({filteredPool.length})</h2>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                type="search"
                className="input"
                placeholder="Filter pool..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="select"
                value={aspectFilter}
                onChange={(e) => setAspectFilter(e.target.value as Aspect | "ALL")}
              >
                <option value="ALL">All Aspects</option>
                {ALL_ASPECTS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="deck-pool-grid">
            {filteredPool.map((card) => {
              const qty = counts[card.id] ?? 0;
              const printed = getCardPrintedCost(card);
              const penalty = computeAspectPenalty(card.aspects, providedAspects);
              const effective = printed + penalty;

              return (
                <div key={card.id} className="deck-pool-item">
                  <CardView card={card} />
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                      <span className="badge">COST {effective}</span>
                      {penalty > 0 && (
                        <span className="badge badge-amber" title="Off-aspect greedy penalty">
                          +{penalty}
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={qty === 0}
                        onClick={() => removeCopy(card.id)}
                      >
                        -
                      </button>
                      <span className="mono" style={{ minWidth: "24px", textAlign: "center", fontSize: "12px" }}>
                        {qty}/3
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={qty >= 3 || totalCards >= 50}
                        onClick={() => addCopy(card.id)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Active Deck Manifest */}
        <aside className="panel" style={{ position: "sticky", top: "72px" }}>
          <div className="panel-header">
            <h2 className="panel-title">Deck Manifest ({totalCards}/50)</h2>
            <span className={`badge ${isValid ? "badge-emerald" : "badge-crimson"}`}>
              {isValid ? "LEGAL" : "INVALID"}
            </span>
          </div>

          {!isValid && (
            <div style={{ marginBottom: "10px", display: "flex", flexDirection: "column", gap: "4px" }}>
              {validationErrors.map((err) => (
                <div key={err} className="badge badge-crimson">
                  {err}
                </div>
              ))}
            </div>
          )}

          {/* Cost Curve */}
          <div style={{ marginBottom: "12px" }}>
            <div className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", marginBottom: "6px" }}>
              EFFECTIVE COST CURVE
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "4px", alignItems: "end", height: "54px" }}>
              {costCurve.map((count, idx) => {
                const maxBucket = Math.max(1, ...costCurve);
                const heightPct = Math.round((count / maxBucket) * 100);
                return (
                  <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "2px" }}>
                    <span className="mono" style={{ fontSize: "9px", color: "var(--text-muted)" }}>
                      {count}
                    </span>
                    <div
                      style={{
                        width: "100%",
                        height: `${Math.max(4, Math.round((heightPct / 100) * 30))}px`,
                        background: "var(--accent-cyan)",
                        borderRadius: "2px",
                        opacity: count > 0 ? 0.85 : 0.2,
                      }}
                    />
                    <span className="mono" style={{ fontSize: "9px", color: "var(--text-secondary)" }}>
                      {idx === 6 ? "7+" : idx + 1}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "480px", overflowY: "auto" }}>
            {deckEntries.map(({ card, qty, penalty, effectiveCost }) => (
              <div key={card.id} className="deck-list-row">
                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                  <span className="badge badge-cyan">{effectiveCost}</span>
                  {penalty > 0 && <span className="badge badge-amber">+{penalty}</span>}
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {card.name}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                  <button type="button" className="btn btn-sm" onClick={() => removeCopy(card.id)}>
                    -
                  </button>
                  <span className="mono" style={{ minWidth: "18px", textAlign: "center" }}>
                    {qty}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={qty >= 3 || totalCards >= 50}
                    onClick={() => addCopy(card.id)}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {importOpen && (
        <div className="modal-backdrop" onClick={() => setImportOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2 className="panel-title">Import / Export Deck JSON or Share Code</h2>
              <button type="button" className="btn btn-sm" onClick={() => setImportOpen(false)}>
                Close
              </button>
            </div>
            <textarea
              className="input mono"
              style={{ width: "100%", minHeight: "220px", fontSize: "12px" }}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Paste DeckList JSON or #deck=... share code"
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "12px" }}>
              <button type="button" className="btn" onClick={() => setImportOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={handleImportSubmit}>
                Load Deck
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
