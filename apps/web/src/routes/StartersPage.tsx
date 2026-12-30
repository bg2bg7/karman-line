import { useEffect, useMemo, useState } from "react";
import {
  createHashedDeckExport,
  encodeHashedDeckToBase64Url,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
  type CardFull,
  type DeckList,
  type Doctrine,
  type Stance,
} from "@game/cards";
import { ArtLightbox } from "../components/ArtLightbox";
import { CardChip } from "../components/CardChip";
import { CardView } from "../components/CardView";
import {
  ALL_STARTER_DECKS,
  ASPECT_HEX,
  getCardArena,
  getCardFull,
  getCardPrintedCost,
  saveCustomDeck,
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
} from "../lib/cards";
import { navigateTo } from "../lib/router";
import { STARTER_DECK_GUIDES, type MatchupVerdict } from "../lib/starterGuides";

export interface StartersPageProps {
  initialDeckId?: string | null;
}

interface GroupedDeckEntry {
  card: CardFull;
  count: number;
}

function getDeckDoctrine(deck: DeckList): Doctrine {
  const dir = getCardFull(deck.directorId);
  if (dir) {
    for (const a of dir.aspects) {
      if (a === "KINETIC" || a === "LOGISTICS" || a === "CYBERNETICS" || a === "SUBVERSION") {
        return a;
      }
    }
  }
  return "KINETIC";
}

function getDeckStance(deck: DeckList): Stance {
  const dir = getCardFull(deck.directorId);
  if (dir) {
    for (const a of dir.aspects) {
      if (a === "DOMINION" || a === "SYMBIOSIS") {
        return a;
      }
    }
  }
  return "DOMINION";
}

function verdictClass(verdict: MatchupVerdict): string {
  if (verdict === "FAVORED") return "verdict-favored";
  if (verdict === "UNFAVORED") return "verdict-unfavored";
  return "verdict-even";
}

export function StartersPage({ initialDeckId = null }: StartersPageProps) {
  const resolveDeckId = (candidate: string | null | undefined): string => {
    if (candidate && ALL_STARTER_DECKS.some((d) => d.id === candidate)) {
      return candidate;
    }
    return STARTER_DECKS[0]!.id;
  };

  const [activeDeckId, setActiveDeckId] = useState<string>(() => resolveDeckId(initialDeckId));
  const [deckViewMode, setDeckViewMode] = useState<"grid" | "list">("grid");
  const [lightboxCardId, setLightboxCardId] = useState<string | null>(null);

  useEffect(() => {
    if (initialDeckId) {
      setActiveDeckId(resolveDeckId(initialDeckId));
    }
  }, [initialDeckId]);

  const activeDeck = useMemo(
    () => ALL_STARTER_DECKS.find((d) => d.id === activeDeckId) ?? STARTER_DECKS[0]!,
    [activeDeckId],
  );
  const guide = STARTER_DECK_GUIDES[activeDeck.id]!;
  const doctrine = getDeckDoctrine(activeDeck);
  const stance = getDeckStance(activeDeck);
  const accentHex = ASPECT_HEX[doctrine];
  const stanceHex = ASPECT_HEX[stance];

  const colonyCard = getCardFull(activeDeck.colonyId);
  const directorCard = getCardFull(activeDeck.directorId);

  const deckMetrics = useMemo(() => {
    const counts = new Map<string, number>();
    let units = 0;
    let events = 0;
    let surface = 0;
    let orbital = 0;
    let totalCost = 0;
    const curve = new Map<number, number>();
    for (let c = 1; c <= 8; c++) curve.set(c, 0);

    for (const cid of activeDeck.mainDeck) {
      counts.set(cid, (counts.get(cid) ?? 0) + 1);
      const card = getCardFull(cid);
      if (!card) continue;
      const cost = getCardPrintedCost(card);
      totalCost += cost;
      const bucket = Math.min(8, Math.max(1, cost));
      curve.set(bucket, (curve.get(bucket) ?? 0) + 1);
      if (card.cardType === "UNIT") {
        units++;
        const arena = getCardArena(card);
        if (arena === "SURFACE") surface++;
        else if (arena === "ORBITAL") orbital++;
      } else {
        events++;
      }
    }

    const entries: GroupedDeckEntry[] = [];
    for (const [cid, count] of counts.entries()) {
      const card = getCardFull(cid);
      if (card) entries.push({ card, count });
    }
    entries.sort((a, b) => {
      const ca = getCardPrintedCost(a.card);
      const cb = getCardPrintedCost(b.card);
      if (ca !== cb) return ca - cb;
      if (a.card.cardType !== b.card.cardType) {
        return a.card.cardType === "UNIT" ? -1 : 1;
      }
      return a.card.id < b.card.id ? -1 : 1;
    });

    const maxCurve = Math.max(1, ...Array.from(curve.values()));
    return {
      total: activeDeck.mainDeck.length,
      units,
      events,
      surface,
      orbital,
      avgCost: activeDeck.mainDeck.length > 0 ? totalCost / activeDeck.mainDeck.length : 0,
      curve: Array.from(curve.entries()),
      maxCurve,
      entries,
    };
  }, [activeDeck]);

  const lightboxCards = useMemo(() => {
    const list: CardFull[] = [];
    if (colonyCard) list.push(colonyCard);
    if (directorCard) list.push(directorCard);
    for (const e of deckMetrics.entries) list.push(e.card);
    return list;
  }, [colonyCard, directorCard, deckMetrics.entries]);

  const lightboxIdx = lightboxCardId
    ? lightboxCards.findIndex((c) => c.id === lightboxCardId)
    : -1;
  const activeLightboxCard = lightboxIdx >= 0 ? lightboxCards[lightboxIdx] : null;

  const selectDeck = (deckId: string) => {
    setActiveDeckId(deckId);
    setLightboxCardId(null);
    navigateTo("starters", `/starters/${encodeURIComponent(deckId)}`);
  };

  const handleOpenInDeckBuilder = () => {
    const exported = createHashedDeckExport(
      { ...activeDeck, mainDeck: activeDeck.mainDeck.slice() },
      ZERO_MARGIN_FORMAT,
      ZERO_MARGIN_MECH,
    );
    const encoded = encodeHashedDeckToBase64Url(exported);
    navigateTo("decks", `deck=${encoded}`);
  };

  const handlePlayVsBot = () => {
    saveCustomDeck({
      ...activeDeck,
      mainDeck: activeDeck.mainDeck.slice(),
    });
    navigateTo("play");
  };

  const renderTabButton = (deck: DeckList) => {
    const g = STARTER_DECK_GUIDES[deck.id]!;
    const doc = getDeckDoctrine(deck);
    const st = getDeckStance(deck);
    const isActive = deck.id === activeDeck.id;
    return (
      <button
        key={deck.id}
        type="button"
        role="tab"
        aria-selected={isActive}
        className={`starter-tab ${isActive ? "active" : ""}`}
        style={{ "--deck-accent": ASPECT_HEX[doc] } as React.CSSProperties}
        onClick={() => selectDeck(deck.id)}
      >
        <div className="starter-tab-top">
          <span className="starter-tab-dot" />
          <span className="starter-tab-title">{g.shortTabName}</span>
        </div>
        <div className="starter-tab-meta">
          <span>{g.directorShort}</span>
          <span className="starter-tab-stance" style={{ color: ASPECT_HEX[st] }}>
            {st}
          </span>
        </div>
      </button>
    );
  };

  return (
    <div
      className="starters-page"
      style={{ "--deck-accent": accentHex } as React.CSSProperties}
    >
      <section className="panel starters-header-panel">
        <div className="starters-title-row">
          <div>
            <div className="eyebrow mono">ZERO MARGIN // MONO-DOCTRINE STARTER SHOWCASE</div>
            <h1 className="starters-h1">8 Starter Decks — Strategy &amp; Matchup Dossiers</h1>
            <p className="starters-lead">
              Every Director in Zero Margin has a tuned 40-card mono-Doctrine starter deck across
              both Stances (Dominion &amp; Symbiosis). Select any deck tab below to inspect its
              gameplan, curve, key synergies, gauntlet matchup breakdown, and full card list.
            </p>
          </div>
        </div>

        <div className="starter-tabs-groups" role="tablist" aria-label="Starter decks">
          <div className="starter-tab-group">
            <div className="starter-group-label mono">PRIMARY SET (4)</div>
            <div className="starter-tab-row">
              {STARTER_DECKS.map(renderTabButton)}
            </div>
          </div>
          <div className="starter-tab-group">
            <div className="starter-group-label mono">SECONDARY SET (4)</div>
            <div className="starter-tab-row">
              {SECONDARY_STARTER_DECKS.map(renderTabButton)}
            </div>
          </div>
        </div>
      </section>

      <div className="starter-dossier" role="tabpanel" aria-label={activeDeck.name}>
        {/* Hero Spotlight */}
        <section className="panel starter-hero">
          <div className="starter-hero-info">
            <div className="starter-badge-row mono">
              <span className="starter-pill starter-pill-tier">{guide.tier} STARTER</span>
              <span
                className="starter-pill"
                style={{ borderColor: accentHex, color: accentHex }}
              >
                {doctrine}
              </span>
              <span
                className="starter-pill"
                style={{ borderColor: stanceHex, color: stanceHex }}
              >
                {stance}
              </span>
              <span className="starter-pill">{guide.pace}</span>
            </div>

            <h2 className="starter-deck-name">{activeDeck.name}</h2>
            <div className="starter-archetype-sub">{guide.archetypeTag}</div>
            <p className="starter-overview">{guide.overview}</p>

            <div className="starter-stat-grid">
              <div className="starter-stat-box">
                <div className="starter-stat-val mono">{deckMetrics.total}</div>
                <div className="starter-stat-lbl">Main Deck</div>
              </div>
              <div className="starter-stat-box">
                <div className="starter-stat-val mono">
                  {deckMetrics.units} / {deckMetrics.events}
                </div>
                <div className="starter-stat-lbl">Units / Events</div>
              </div>
              <div className="starter-stat-box">
                <div className="starter-stat-val mono">
                  {deckMetrics.surface} / {deckMetrics.orbital}
                </div>
                <div className="starter-stat-lbl">Surface / Orbital</div>
              </div>
              <div className="starter-stat-box">
                <div className="starter-stat-val mono">{deckMetrics.avgCost.toFixed(2)}</div>
                <div className="starter-stat-lbl">Avg Cost</div>
              </div>
              <div className="starter-stat-box">
                <div className="starter-stat-val mono">
                  {directorCard && directorCard.cardType === "DIRECTOR"
                    ? `${directorCard.deployCost} Res`
                    : "—"}
                </div>
                <div className="starter-stat-lbl">Director Deploy</div>
              </div>
            </div>

            <div className="starter-cta-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handlePlayVsBot}
              >
                Play vs. Bot
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleOpenInDeckBuilder}
              >
                Open in Deck Builder
              </button>
            </div>
          </div>

          <div className="starter-hero-cards">
            {directorCard && (
              <div className="starter-spotlight-card">
                <div className="starter-spotlight-label mono">DIRECTOR</div>
                <CardView
                  card={directorCard}
                  width={215}
                  interactive
                  onClick={() => setLightboxCardId(directorCard.id)}
                />
              </div>
            )}
            {colonyCard && (
              <div className="starter-spotlight-card">
                <div className="starter-spotlight-label mono">COLONY</div>
                <CardView
                  card={colonyCard}
                  width={215}
                  interactive
                  onClick={() => setLightboxCardId(colonyCard.id)}
                />
              </div>
            )}
          </div>
        </section>

        {/* Strategy & Cost Curve Row */}
        <div className="starter-two-col">
          <section className="panel starter-section">
            <h3 className="starter-section-title">General Strategy &amp; Key Lines</h3>

            <div className="starter-subblock">
              <div className="starter-subblock-label mono">MULLIGAN &amp; OPENING CURVE</div>
              <p className="starter-copy">{guide.mulligan}</p>
              <div className="starter-chip-row">
                {guide.mulliganCardIds.map((cid) => (
                  <CardChip key={cid} id={cid} />
                ))}
              </div>
            </div>

            <div className="starter-subblock">
              <div className="starter-subblock-label mono">KEY CARDS</div>
              <ul className="starter-keycard-list">
                {guide.keyCards.map((kc) => (
                  <li key={kc.cardId} className="starter-keycard-item">
                    <CardChip id={kc.cardId} />
                    <span>{kc.role}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="starter-subblock">
              <div className="starter-subblock-label mono">CORE SYNERGIES</div>
              <ul className="starter-bullets">
                {guide.synergies.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          </section>

          <div className="starter-right-stack">
            <section className="panel starter-section">
              <h3 className="starter-section-title">Cost Curve &amp; Arena Split</h3>
              <div className="starter-curve-chart" aria-label="Deck cost curve">
                {deckMetrics.curve.map(([cost, count]) => {
                  const pct = Math.round((count / deckMetrics.maxCurve) * 100);
                  return (
                    <div key={cost} className="curve-col">
                      <div className="curve-count mono">{count > 0 ? count : ""}</div>
                      <div className="curve-bar-track">
                        <div
                          className="curve-bar-fill"
                          style={{
                            height: `${count > 0 ? Math.max(8, pct) : 0}%`,
                            backgroundColor: accentHex,
                          }}
                        />
                      </div>
                      <div className="curve-cost mono">{cost === 8 ? "8+" : cost}</div>
                    </div>
                  );
                })}
              </div>
              <div className="starter-arena-bars">
                <div className="arena-bar-row">
                  <span className="mono">SURFACE UNITS</span>
                  <div className="arena-bar-track">
                    <div
                      className="arena-bar-fill"
                      style={{
                        width: `${(deckMetrics.surface / deckMetrics.total) * 100}%`,
                        backgroundColor: "#f59e0b",
                      }}
                    />
                  </div>
                  <span className="mono">{deckMetrics.surface}</span>
                </div>
                <div className="arena-bar-row">
                  <span className="mono">ORBITAL UNITS</span>
                  <div className="arena-bar-track">
                    <div
                      className="arena-bar-fill"
                      style={{
                        width: `${(deckMetrics.orbital / deckMetrics.total) * 100}%`,
                        backgroundColor: "#06b6d4",
                      }}
                    />
                  </div>
                  <span className="mono">{deckMetrics.orbital}</span>
                </div>
                <div className="arena-bar-row">
                  <span className="mono">EVENTS</span>
                  <div className="arena-bar-track">
                    <div
                      className="arena-bar-fill"
                      style={{
                        width: `${(deckMetrics.events / deckMetrics.total) * 100}%`,
                        backgroundColor: "#a855f7",
                      }}
                    />
                  </div>
                  <span className="mono">{deckMetrics.events}</span>
                </div>
              </div>
            </section>

            <section className="panel starter-section starter-sw-grid">
              <div className="starter-sw-col starter-sw-pros">
                <div className="starter-subblock-label mono">STRENGTHS</div>
                <ul className="starter-bullets">
                  {guide.strengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="starter-sw-col starter-sw-cons">
                <div className="starter-subblock-label mono">WEAKNESSES</div>
                <ul className="starter-bullets">
                  {guide.weaknesses.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            </section>
          </div>
        </div>

        {/* Matchup Breakdown */}
        <section className="panel starter-section">
          <div className="starter-section-header">
            <div>
              <h3 className="starter-section-title">Matchup Breakdown vs. Field</h3>
              <p className="starter-muted-note">
                Verdicts from the 560-game Hybrid ISMCTS gauntlet (20 games/pair, paired seeds
                swapping P0/P1), with 2,800-game Greedy baselines (100 games/pair) alongside. Click
                any opponent to jump to its tab.
              </p>
            </div>
            <div className="starter-overall-pills mono">
              <span className="starter-pill">Hybrid: {guide.hybridOverall}</span>
              <span className="starter-pill">Greedy: {guide.greedyOverall}</span>
            </div>
          </div>

          <div className="starter-matchup-grid">
            {guide.matchups.map((m) => {
              const oppDeck = ALL_STARTER_DECKS.find((d) => d.id === m.opponentId);
              const oppGuide = STARTER_DECK_GUIDES[m.opponentId];
              if (!oppDeck || !oppGuide) return null;
              const oppDoc = getDeckDoctrine(oppDeck);
              return (
                <div key={m.opponentId} className="matchup-card">
                  <div className="matchup-card-top">
                    <button
                      type="button"
                      className="matchup-opp-btn"
                      onClick={() => selectDeck(oppDeck.id)}
                      title={`Jump to ${oppDeck.name}`}
                    >
                      <span
                        className="matchup-opp-dot"
                        style={{ backgroundColor: ASPECT_HEX[oppDoc] }}
                      />
                      <span className="matchup-opp-name">{oppGuide.shortTabName}</span>
                      <span className="matchup-opp-dir">({oppGuide.directorShort})</span>
                    </button>
                    <span className={`verdict-badge mono ${verdictClass(m.verdict)}`}>
                      {m.verdict}
                    </span>
                  </div>
                  <div className="matchup-meta mono">
                    <span>Hybrid: {m.record}</span>
                    <span>Greedy: {m.greedyRecord}</span>
                    <span>{m.avgRounds.toFixed(1)}r</span>
                  </div>
                  <p className="matchup-plan">{m.plan}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Full 40-Card Decklist */}
        <section className="panel starter-section">
          <div className="starter-section-header">
            <div>
              <h3 className="starter-section-title">
                Full 40-Card Main Deck ({deckMetrics.entries.length} unique cards)
              </h3>
              <p className="starter-muted-note">
                Click any card to open full art and details in the lightbox.
              </p>
            </div>
            <div className="starter-view-toggle">
              <button
                type="button"
                className={`btn btn-sm ${deckViewMode === "grid" ? "btn-primary" : ""}`}
                onClick={() => setDeckViewMode("grid")}
              >
                Visual Grid
              </button>
              <button
                type="button"
                className={`btn btn-sm ${deckViewMode === "list" ? "btn-primary" : ""}`}
                onClick={() => setDeckViewMode("list")}
              >
                Compact List
              </button>
            </div>
          </div>

          {deckViewMode === "grid" ? (
            <div className="starter-card-grid">
              {deckMetrics.entries.map(({ card, count }) => (
                <div key={card.id} className="starter-card-tile">
                  <span className="starter-qty-badge mono">×{count}</span>
                  <CardView
                    card={card}
                    width={190}
                    interactive
                    onClick={() => setLightboxCardId(card.id)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="starter-deck-table-wrap">
              <table className="starter-deck-table">
                <thead>
                  <tr>
                    <th>Qty</th>
                    <th>Card</th>
                    <th>Type</th>
                    <th>Arena</th>
                    <th>Cost</th>
                    <th>Stats</th>
                    <th>Rules</th>
                  </tr>
                </thead>
                <tbody>
                  {deckMetrics.entries.map(({ card, count }) => (
                    <tr key={card.id}>
                      <td className="mono">×{count}</td>
                      <td>
                        <button
                          type="button"
                          className="starter-table-card-btn"
                          onClick={() => setLightboxCardId(card.id)}
                        >
                          <span className="mono">{card.id}</span> — {card.name}
                        </button>
                      </td>
                      <td className="mono">{card.cardType}</td>
                      <td className="mono">{getCardArena(card) ?? "—"}</td>
                      <td className="mono">{getCardPrintedCost(card)}</td>
                      <td className="mono">
                        {card.cardType === "UNIT" ? `${card.atk}/${card.hp}` : "—"}
                      </td>
                      <td className="starter-table-rules">{card.rulesText}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {activeLightboxCard && (
        <ArtLightbox
          card={activeLightboxCard}
          onClose={() => setLightboxCardId(null)}
          onPrev={
            lightboxIdx > 0
              ? () => setLightboxCardId(lightboxCards[lightboxIdx - 1]!.id)
              : undefined
          }
          onNext={
            lightboxIdx >= 0 && lightboxIdx < lightboxCards.length - 1
              ? () => setLightboxCardId(lightboxCards[lightboxIdx + 1]!.id)
              : undefined
          }
        />
      )}
    </div>
  );
}
