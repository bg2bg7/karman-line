import { useEffect, useMemo, useRef, useState } from "react";
import {
  computeCardMechHash,
  createHashedDeckExport,
  decodeDeckPayloadFromBase64Url,
  encodeHashedDeckToBase64Url,
  parseDeckImportText,
  verifyDeckImport,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
  type Aspect,
  type CardFull,
  type DeckImportVerification,
  type DeckList,
  type HashedDeckExport,
} from "@game/cards";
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

const SAVED_DECKS_STORAGE_KEY = "karman_line_saved_decks_v1";

const COLONIES = ZERO_MARGIN_FULL.filter((c) => c.cardType === "COLONY");
const DIRECTORS = ZERO_MARGIN_FULL.filter((c) => c.cardType === "DIRECTOR");
const MAIN_DECK_POOL = ZERO_MARGIN_FULL.filter(
  (c) => c.cardType === "UNIT" || c.cardType === "EVENT",
);
const MECH_BY_ID = new Map(ZERO_MARGIN_MECH.map((c) => [c.id, c]));

interface SavedDeckRecord {
  savedAt: string;
  exported: HashedDeckExport;
}

function loadSavedDeckLibrary(): SavedDeckRecord[] {
  try {
    const raw = localStorage.getItem(SAVED_DECKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedDeckRecord =>
        Boolean(item && typeof item === "object" && "exported" in item),
    );
  } catch {
    return [];
  }
}

function persistSavedDeckLibrary(records: SavedDeckRecord[]): void {
  try {
    localStorage.setItem(SAVED_DECKS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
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
  const [savedLibrary, setSavedLibrary] = useState<SavedDeckRecord[]>(() => loadSavedDeckLibrary());
  const [importVerification, setImportVerification] = useState<DeckImportVerification | null>(null);
  const [reviewedDriftIds, setReviewedDriftIds] = useState<Set<string>>(() => new Set());
  const [inspectedCard, setInspectedCard] = useState<CardFull | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const applyVerifiedImport = (raw: unknown, sourceLabel: string): boolean => {
    const res = verifyDeckImport(raw, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);
    if ("error" in res) {
      setStatusMessage(res.error);
      return false;
    }

    setDeckName(res.deck.name || "Imported Deck");
    setColonyId(res.deck.colonyId);
    setDirectorId(res.deck.directorId);
    setCounts(mainDeckToCounts(res.deck.mainDeck));
    setReviewedDriftIds(new Set());
    setImportVerification(res);

    if (res.status === "VERIFIED") {
      setStatusMessage(
        `Imported "${res.deck.name}" from ${sourceLabel} — all ${res.deck.mainDeck.length} card hashes verified against current rules.`,
      );
    } else {
      const reasonSummary = res.unhashedLegacy
        ? "legacy deck had no card hashes"
        : `${res.driftedCards.length} card(s) changed${!res.formatHashMatched ? " + format hash drift" : ""}`;
      setStatusMessage(
        `Imported "${res.deck.name}" from ${sourceLabel} — DOUBLE-CHECK REQUIRED (${reasonSummary}).`,
      );
    }
    return true;
  };

  useEffect(() => {
    if (!initialDeckParam) return;
    const decoded = decodeDeckPayloadFromBase64Url(initialDeckParam);
    if (decoded) {
      applyVerifiedImport(decoded, "shared URL");
    } else {
      setStatusMessage("Could not decode shared #deck= link.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (!MECH_BY_ID.has(colonyId)) errs.push(`Unknown Colony ID: ${colonyId}.`);
    if (!MECH_BY_ID.has(directorId)) errs.push(`Unknown Director ID: ${directorId}.`);
    if (totalCards < 40) errs.push(`Need at least 40 main-deck cards (${totalCards}/40).`);
    if (totalCards > 50) errs.push(`Maximum 50 main-deck cards allowed (${totalCards}/50).`);
    for (const [id, qty] of Object.entries(counts)) {
      if (!MECH_BY_ID.has(id)) errs.push(`Unknown/removed card in deck: ${id}.`);
      if (qty > 3) errs.push(`${id} exceeds max 3 copies (${qty}).`);
    }
    return errs;
  }, [colonyId, counts, directorId, totalCards]);

  const needsDriftReview = importVerification?.status === "NEEDS_REVIEW";
  const driftedIdSet = useMemo(
    () => new Set(importVerification?.driftedCards.map((d) => d.id) ?? []),
    [importVerification],
  );
  const isValid = validationErrors.length === 0;
  const canPlay = isValid && !needsDriftReview;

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
    const entries: Array<{
      id: string;
      card: CardFull | undefined;
      qty: number;
      penalty: number;
      effectiveCost: number;
      mechHash: string;
      drifted: boolean;
    }> = [];
    for (const [id, qty] of Object.entries(counts)) {
      if (qty <= 0) continue;
      const card = getCardFull(id);
      const mech = MECH_BY_ID.get(id);
      const penalty = card ? computeAspectPenalty(card.aspects, providedAspects) : 0;
      entries.push({
        id,
        card,
        qty,
        penalty,
        effectiveCost: card ? getCardPrintedCost(card) + penalty : 0,
        mechHash: mech ? computeCardMechHash(mech) : "missing",
        drifted: driftedIdSet.has(id) && !reviewedDriftIds.has(id),
      });
    }
    entries.sort(
      (a, b) =>
        Number(b.drifted) - Number(a.drifted) ||
        a.effectiveCost - b.effectiveCost ||
        (a.card?.name ?? a.id).localeCompare(b.card?.name ?? b.id),
    );
    return entries;
  }, [counts, driftedIdSet, providedAspects, reviewedDriftIds]);

  const costCurve = useMemo(() => {
    const buckets = [0, 0, 0, 0, 0, 0, 0]; // 1,2,3,4,5,6,7+
    for (const entry of deckEntries) {
      if (!entry.card) continue;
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
    setImportVerification(null);
    setReviewedDriftIds(new Set());
    setStatusMessage(`Loaded starter preset "${found.name}".`);
  };

  const currentDeckList = (): DeckList => ({
    id: `custom-${deckName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: deckName.trim() || "Custom Deck",
    colonyId,
    directorId,
    mainDeck: mainDeckArray,
  });

  const currentHashedExport = (): HashedDeckExport =>
    createHashedDeckExport(currentDeckList(), ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

  const handleCopyJson = async () => {
    const text = JSON.stringify(currentHashedExport(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setStatusMessage("Copied hashed v1 Deck JSON (with per-card mechHashes) to clipboard.");
    } catch {
      setStatusMessage("Clipboard unavailable — copy hashed JSON from the Import/Export modal.");
      setImportText(text);
      setImportOpen(true);
    }
  };

  const handleDownloadJson = () => {
    const exported = currentHashedExport();
    const blob = new Blob([`${JSON.stringify(exported, null, 2)}\n`], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = exported.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "karman-deck";
    a.href = url;
    a.download = `${slug}.karman-deck.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Downloaded ${slug}.karman-deck.json with per-card mechanical hashes.`);
  };

  const handleCopyShareUrl = async () => {
    const encoded = encodeHashedDeckToBase64Url(currentHashedExport());
    const url = buildDeckUrl(encoded);
    try {
      await navigator.clipboard.writeText(url);
      setStatusMessage("Copied hashed #deck= share URL to clipboard.");
    } catch {
      setStatusMessage(url);
    }
  };

  const handleSaveToLibrary = () => {
    const exported = currentHashedExport();
    const record: SavedDeckRecord = {
      savedAt: new Date().toISOString(),
      exported,
    };
    const next = [
      record,
      ...savedLibrary.filter((r) => r.exported.name.toLowerCase() !== exported.name.toLowerCase()),
    ].slice(0, 20);
    setSavedLibrary(next);
    persistSavedDeckLibrary(next);
    setImportVerification({
      deck: currentDeckList(),
      exported,
      status: "VERIFIED",
      formatHashMatched: true,
      importedFormatId: exported.formatId,
      importedFormatHash: exported.formatHash,
      currentFormatHash: ZERO_MARGIN_FORMAT.formatHash,
      unhashedLegacy: false,
      driftedCards: [],
    });
    setStatusMessage(
      `Saved "${exported.name}" to local Deck Library with formatHash ${exported.formatHash.slice(0, 10)}… and ${exported.cards.length} card hashes.`,
    );
  };

  const handleDeleteSavedDeck = (name: string) => {
    const next = savedLibrary.filter((r) => r.exported.name !== name);
    setSavedLibrary(next);
    persistSavedDeckLibrary(next);
    setStatusMessage(`Removed "${name}" from local Deck Library.`);
  };

  const handleImportSubmit = () => {
    const parsed = parseDeckImportText(importText);
    if (!parsed) {
      setStatusMessage("Failed to parse deck JSON or #deck= share code.");
      return;
    }
    if (applyVerifiedImport(parsed, "Import modal")) {
      setImportOpen(false);
      setImportText("");
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      const parsed = parseDeckImportText(content);
      if (!parsed) {
        setStatusMessage(`Could not parse "${file.name}" as a Karman Line deck file.`);
        return;
      }
      if (applyVerifiedImport(parsed, file.name)) {
        setImportOpen(false);
        setImportText("");
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmDriftReviewed = () => {
    const updatedExport = currentHashedExport();
    setImportVerification({
      deck: currentDeckList(),
      exported: updatedExport,
      status: "VERIFIED",
      formatHashMatched: true,
      importedFormatId: updatedExport.formatId,
      importedFormatHash: updatedExport.formatHash,
      currentFormatHash: ZERO_MARGIN_FORMAT.formatHash,
      unhashedLegacy: false,
      driftedCards: [],
    });
    setReviewedDriftIds(new Set());
    setStatusMessage("Double-check confirmed — deck hashes re-pinned to current ruleset.");
  };

  const handlePlayDeck = () => {
    if (!canPlay) return;
    saveCustomDeck(currentDeckList());
    navigateTo("play");
  };

  return (
    <div>
      <section className="panel" style={{ marginBottom: "16px" }}>
        <div className="panel-header">
          <div>
            <h1 className="panel-title">Deck Forge — Hashed Import/Export &amp; Aspect Telemetry</h1>
            <div
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                marginTop: "4px",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>Active Aspects:</span>
              {providedAspects.map((a, idx) => (
                <span key={`${a}-${idx}`} className="badge badge-cyan">
                  {a}
                </span>
              ))}
              <span style={{ opacity: 0.4 }}>|</span>
              <span>
                FORMAT_HASH:{" "}
                <strong style={{ color: "var(--accent-emerald)" }}>
                  {ZERO_MARGIN_FORMAT.formatHash.slice(0, 12)}…
                </strong>
              </span>
              {importVerification && (
                <span
                  className={`badge ${
                    importVerification.status === "VERIFIED" ? "badge-emerald" : "badge-amber"
                  }`}
                  data-testid="deck-hash-status"
                >
                  {importVerification.status === "VERIFIED"
                    ? "HASHES VERIFIED"
                    : "NEEDS DOUBLE-CHECK"}
                </span>
              )}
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
            <button type="button" className="btn btn-sm" onClick={handleSaveToLibrary}>
              Save Deck
            </button>
            <button type="button" className="btn btn-sm" onClick={handleCopyJson}>
              Copy Hashed JSON
            </button>
            <button type="button" className="btn btn-sm" onClick={handleDownloadJson}>
              Download .json
            </button>
            <button type="button" className="btn btn-sm" onClick={handleCopyShareUrl}>
              Copy Share URL
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="open-import-modal-btn"
              onClick={() => {
                setImportText(JSON.stringify(currentHashedExport(), null, 2));
                setImportOpen(true);
              }}
            >
              Import / Raw
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!canPlay}
              title={
                needsDriftReview
                  ? "Confirm the rules-drift review before launching /play"
                  : !isValid
                    ? "Fix deck legality errors first"
                    : "Launch /play with this deck"
              }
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

      {/* Rules-Drift Double-Check Banner */}
      {needsDriftReview && importVerification && (
        <section
          className="panel"
          data-testid="deck-drift-banner"
          style={{
            marginBottom: "16px",
            borderColor: "var(--accent-amber)",
            background: "rgba(245, 158, 11, 0.08)",
          }}
        >
          <div className="panel-header" style={{ marginBottom: "8px" }}>
            <div>
              <h2 className="panel-title" style={{ color: "var(--accent-amber)" }}>
                Rules Change Detected — Double-Check Imported Deck
              </h2>
              <div className="mono" style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {importVerification.unhashedLegacy
                  ? "This legacy import did not include per-card mechanical hashes. Review each card before playing."
                  : `Format hash ${importVerification.formatHashMatched ? "matched" : `drifted (${importVerification.importedFormatHash?.slice(0, 12)}… → ${importVerification.currentFormatHash.slice(0, 12)}…)`}. ${importVerification.driftedCards.length} card(s) have updated rules or stats since export.`}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="confirm-drift-review-btn"
              onClick={handleConfirmDriftReviewed}
            >
              Mark Reviewed &amp; Re-Hash
            </button>
          </div>

          {importVerification.driftedCards.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "8px" }}>
              {importVerification.driftedCards.map((item) => {
                const card = getCardFull(item.id);
                const checked = reviewedDriftIds.has(item.id);
                return (
                  <div
                    key={`${item.slot}-${item.id}`}
                    className="deck-list-row"
                    style={{
                      borderColor: checked ? "var(--accent-emerald)" : "var(--accent-amber)",
                      background: "rgba(9, 13, 20, 0.72)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span className="badge badge-amber">
                        {item.reason === "MISSING_CARD" ? "MISSING" : "RULES CHANGED"}
                      </span>
                      <span className="badge">{item.slot}</span>
                      <strong>
                        {item.id} {card ? `— ${card.name}` : ""}
                      </strong>
                      {item.slot === "MAIN" && (
                        <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                          ×{item.qty}
                        </span>
                      )}
                      {item.expectedHash && item.currentHash && (
                        <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                          {item.expectedHash.slice(0, 8)} → {item.currentHash.slice(0, 8)}
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      {card && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setInspectedCard(card)}
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${checked ? "btn-primary" : ""}`}
                        onClick={() =>
                          setReviewedDriftIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          })
                        }
                      >
                        {checked ? "Checked ✓" : "Mark Checked"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Saved Deck Library (with live hash drift status) */}
      {savedLibrary.length > 0 && (
        <section className="panel" style={{ marginBottom: "16px" }}>
          <div className="panel-header" style={{ marginBottom: "8px" }}>
            <h2 className="panel-title">Saved Deck Library ({savedLibrary.length})</h2>
            <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              Stored locally with per-card mechanical hashes
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            {savedLibrary.map((rec) => {
              const check = verifyDeckImport(rec.exported, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);
              const driftedCount = "error" in check ? 0 : check.driftedCards.length;
              const isClean = !("error" in check) && check.status === "VERIFIED";
              return (
                <div
                  key={rec.exported.name}
                  className="deck-list-row"
                  style={{ gap: "10px", padding: "6px 10px" }}
                >
                  <span style={{ fontWeight: 600, fontSize: "12px" }}>{rec.exported.name}</span>
                  <span className={`badge ${isClean ? "badge-emerald" : "badge-amber"}`}>
                    {isClean ? "VERIFIED" : `${driftedCount} CHANGED`}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => applyVerifiedImport(rec.exported, "Saved Library")}
                  >
                    Load
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleDeleteSavedDeck(rec.exported.name)}
                    title="Delete saved deck"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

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
                  <CardView card={card} interactive onClick={() => setInspectedCard(card)} />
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
            <span
              className={`badge ${
                !isValid ? "badge-crimson" : needsDriftReview ? "badge-amber" : "badge-emerald"
              }`}
            >
              {!isValid ? "INVALID" : needsDriftReview ? "REVIEW" : "LEGAL"}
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
            {deckEntries.map(({ id, card, qty, penalty, effectiveCost, mechHash, drifted }) => (
              <div
                key={id}
                className="deck-list-row"
                style={drifted ? { borderColor: "var(--accent-amber)" } : undefined}
                title={`mechHash: ${mechHash}`}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                  <span className="badge badge-cyan">{effectiveCost}</span>
                  {penalty > 0 && <span className="badge badge-amber">+{penalty}</span>}
                  {drifted && <span className="badge badge-amber">CHANGED</span>}
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      cursor: card ? "pointer" : "default",
                    }}
                    onClick={() => card && setInspectedCard(card)}
                  >
                    {card ? card.name : `${id} (MISSING)`}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                  <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                    #{mechHash.slice(0, 6)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: "1px 6px" }}
                    onClick={() => removeCopy(id)}
                  >
                    -
                  </button>
                  <span className="mono" style={{ width: "16px", textAlign: "center" }}>
                    {qty}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: "1px 6px" }}
                    disabled={qty >= 3 || totalCards >= 50 || !card}
                    onClick={() => addCopy(id)}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {/* Import / Export Modal */}
      {importOpen && (
        <div className="modal-backdrop" onClick={() => setImportOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2 className="panel-title">Import / Export Hashed Deck (v1)</h2>
              <button type="button" className="btn btn-sm" onClick={() => setImportOpen(false)}>
                Close
              </button>
            </div>
            <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginBottom: "8px" }}>
              Paste a <code>HashedDeckExport</code> JSON, a <code>#deck=</code> share URL, or upload a{" "}
              <code>.json</code> file. Every card&apos;s mechanical SHA-256 hash is verified on import—any
              rules or stat changes will flag the deck for double-checking.
            </p>
            <textarea
              className="input mono"
              data-testid="deck-import-textarea"
              rows={13}
              style={{ width: "100%", fontSize: "11px", resize: "vertical" }}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginTop: "12px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Upload .json File
              </button>
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="btn btn-sm" onClick={() => setImportOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="deck-import-submit-btn"
                  onClick={handleImportSubmit}
                >
                  Verify &amp; Import Deck
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card Inspector Modal (for double-checking changed cards) */}
      {inspectedCard && (
        <div className="modal-backdrop" onClick={() => setInspectedCard(null)}>
          <div className="modal-card" style={{ maxWidth: "560px" }} onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2 className="panel-title">
                {inspectedCard.id} — {inspectedCard.name}
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setInspectedCard(null)}>
                Close
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "252px 1fr", gap: "16px", alignItems: "start" }}>
              <CardView card={inspectedCard} width={252} />
              <div>
                <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "8px" }}>
                  MECH_HASH:{" "}
                  <strong style={{ color: "var(--accent-cyan)" }}>
                    {MECH_BY_ID.has(inspectedCard.id)
                      ? computeCardMechHash(MECH_BY_ID.get(inspectedCard.id)!)
                      : "—"}
                  </strong>
                </div>
                {inspectedCard.commandText && (
                  <p style={{ fontSize: "13px" }}>
                    <strong>Command:</strong> {inspectedCard.commandText}
                  </p>
                )}
                <p style={{ fontSize: "13px" }}>
                  <strong>Rules:</strong> {inspectedCard.rulesText || "—"}
                </p>
                <p style={{ fontSize: "12px", fontStyle: "italic", color: "var(--text-muted)" }}>
                  &ldquo;{inspectedCard.flavorText}&rdquo;
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
