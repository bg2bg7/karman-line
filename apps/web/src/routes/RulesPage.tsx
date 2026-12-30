import { useEffect, useState, type MouseEvent } from "react";
import { CardChip } from "../components/CardChip";
import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MANIFEST } from "../lib/cards";
import { navigateTo } from "../lib/router";

interface RegistryIndexPayload {
  sets?: Array<{
    setId?: string;
    mechHash?: string;
  }>;
  formats?: Array<{
    formatId?: string;
    formatHash?: string;
  }>;
}

export const RULEBOOK_SECTIONS = [
  { id: "briefing", label: "1. 60-Second Briefing" },
  { id: "zones", label: "2. Board Anatomy & Zones" },
  { id: "setup", label: "3. Match Setup" },
  { id: "turn-structure", label: "4. Turn Structure & Economy" },
  { id: "combat", label: "5. 7-Step Combat Pipeline" },
  { id: "keywords", label: "6. Keywords & Directors" },
  { id: "deck-construction", label: "7. Deck Construction & Formats" },
  { id: "competitive", label: "8. Competitive Play & Clocks" },
] as const;

export function RulesPage() {
  const [tocOpenMobile, setTocOpenMobile] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("briefing");
  const [meta, setMeta] = useState<{ setId: string; formatHash: string }>({
    setId: ZERO_MARGIN_MANIFEST.setId,
    formatHash: ZERO_MARGIN_FORMAT.formatHash,
  });

  useEffect(() => {
    let cancelled = false;
    const base =
      (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
    const url = `${base.endsWith("/") ? base : `${base}/`}api/v1/index.json`;
    fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: RegistryIndexPayload | null) => {
        if (cancelled || !data) return;
        const setId = data.sets?.[0]?.setId ?? ZERO_MARGIN_MANIFEST.setId;
        const formatHash = data.formats?.[0]?.formatHash ?? ZERO_MARGIN_FORMAT.formatHash;
        setMeta({ setId, formatHash });
      })
      .catch(() => {
        // Fallback to compile-time constants already set in state
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAnchorClick = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    setActiveSection(id);
    setTocOpenMobile(false);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="rules-layout">
      <aside className="panel rules-toc" data-testid="rules-toc">
        <div className="rules-toc-header">
          <h2 className="panel-title">Official Rulebook v0.1</h2>
          <button
            type="button"
            className="btn btn-sm rules-toc-toggle"
            aria-expanded={tocOpenMobile}
            aria-controls="rules-toc-nav"
            onClick={() => setTocOpenMobile((v) => !v)}
          >
            {tocOpenMobile ? "▾ Hide TOC" : "☰ Sections"}
          </button>
        </div>
        <nav
          id="rules-toc-nav"
          className={`rules-toc-nav ${tocOpenMobile ? "is-open" : ""}`}
          aria-label="Rulebook sections"
        >
          {RULEBOOK_SECTIONS.map((sec) => (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              className={activeSection === sec.id ? "active" : ""}
              onClick={(e) => handleAnchorClick(e, sec.id)}
            >
              {sec.label}
            </a>
          ))}
        </nav>
      </aside>

      <article className="rules-content">
        {/* Title & Format Metadata Header */}
        <header className="panel rules-hero">
          <div className="rules-hero-top">
            <div>
              <h1 className="rules-title">Karman Line — Official Rulebook (v0.1)</h1>
              <p className="rules-subtitle">
                <em>Inaugural Set: Zero Margin</em>
              </p>
            </div>
            <div className="rules-hero-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigateTo("cards")}
              >
                Browse Cards (120)
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigateTo("play")}
              >
                Launch Play Arena
              </button>
            </div>
          </div>
          <div className="rules-meta-bar" data-testid="rules-format-meta">
            <span className="badge badge-cyan">SET: {meta.setId}</span>
            <span className="badge" title={`formatHash: ${meta.formatHash}`}>
              FORMAT HASH: {meta.formatHash.slice(0, 12)}…
            </span>
            <span className="badge badge-emerald">OPEN DECKLISTS · ZERO STACK</span>
          </div>
        </header>

        {/* Section 1 */}
        <section id="briefing" className="panel">
          <h2>1. The 60-Second Briefing (Core Deltas)</h2>
          <p>
            Karman Line is a competitive tactical card game designed for deterministic execution,
            open-information mastery, and zero hidden resolution layers. Players with a background
            in traditional collectible card games (such as <em>Magic: The Gathering</em>) should
            review the following structural primitives before play:
          </p>
          <ul>
            <li>
              <strong>Alternating Single Actions (No Stack):</strong> There is no stack, no holding
              priority, no spell chaining, and no passing back and forth across every game action.
              Players alternate taking exactly one concrete action per ply (playing a single card,
              attacking with a single unit, activating an ability, claiming Priority, or passing).
              Any triggered abilities resolve completely and atomically before the next player may
              act.
            </li>
            <li>
              <strong>Dual Arenas (Surface &amp; Orbital):</strong> The battlefield is bifurcated
              into two non-overlapping combat lanes: <strong>Surface</strong> and{" "}
              <strong>Orbital</strong>. Units deployed to the Surface interact strictly with enemy
              Surface units or the enemy Colony; units deployed to Orbital interact strictly with
              enemy Orbital units or the enemy Colony. Units cannot declare cross-arena attacks or
              block cross-arena damage.
            </li>
            <li>
              <strong>Persistent Combat Damage:</strong> Damage does not fall off at the end of the
              round. Wounds are tracked indefinitely via persistent counters and remain on cards
              across rounds until explicitly healed or until cumulative damage meets or exceeds
              maximum health.
            </li>
            <li>
              <strong>Card-as-Resource via Public Manifest:</strong> The game contains no basic
              lands or dedicated resource cards. Any card in hand may be placed into your Resource
              Zone to generate 1 permanent resource per round. Resourced cards are placed{" "}
              <strong>face-up</strong> into a <strong>Public Manifest</strong>, immediately
              revealing tech choices, archetypes, and remaining copy counts to the opponent.
            </li>
            <li>
              <strong>Open Decklists:</strong> In all Rated competitive matches, both players&apos;
              complete 40–50 card decklists are decrypted and revealed to both sides prior to the
              Turn-0 Partial Mulligan. Matchups are solved around variance reduction and deduction,
              not hidden information.
            </li>
            <li>
              <strong>Partial Mulligans:</strong> Rather than an all-or-nothing hand reset, both
              players select any 0 to 6 cards from their opening 6-card hand to replace—informed by
              the Turn-0 Open Decklist reveal and resolved before placing their initial 2 face-up
              resources.
            </li>
            <li>
              <strong>The Priority Race:</strong> Claiming Priority guarantees that you act first in
              the subsequent round, and gives you the tiebreak win in simultaneous-lethal states.
              However, claiming Priority ends your ability to act for the remainder of the current
              round, granting your opponent an uninterrupted sequence of single actions.
            </li>
            <li>
              <strong>Ballistic Lock:</strong> Because decklists are open, public manifests reveal
              exhausted assets, and combat lacks hidden interrupts, endgames frequently reach{" "}
              <strong>Ballistic Lock</strong>—a state of mathematically provable forced lethal
              across every card remaining in an opponent&apos;s deck.
            </li>
          </ul>
        </section>

        {/* Section 2 */}
        <section id="zones" className="panel">
          <h2>2. Board Anatomy, Zones, &amp; Information Rules</h2>

          <h3>Card Types</h3>
          <ul>
            <li>
              <strong>Colony:</strong> Starts face-up on the field before Round 1. A Colony
              establishes your life total (<strong>30 HP</strong> in <em>Zero Margin</em> v0.1) and
              provides <strong>1 baseline Doctrine Aspect</strong>. Defeating an opponent&apos;s
              Colony (<code>HP &lt;= 0</code>) is the primary victory condition.
            </li>
            <li>
              <strong>Director:</strong> Starts face-up in your <strong>Command Zone</strong>. A
              Director provides <strong>1 Doctrine Aspect + 1 Stance Aspect</strong>, grants a
              reusable once-per-round Command Action, and possesses a continuous threshold at which
              it may deploy directly to an arena as a combat unit up to twice per match.
            </li>
            <li>
              <strong>Unit:</strong> The physical combatants of Karman Line. Units carry an
              Aspect-adjusted Resource Cost, Attack (ATK), Health (HP), optional static keywords,
              and at most one triggered ability (<code>On Play</code>, <code>On Attack</code>, or{" "}
              <code>On Defeat</code>). Units enter play exhausted.
            </li>
            <li>
              <strong>Event:</strong> Single-use tactical commands played directly from hand at
              action-speed, resolving immediately and moving to the Discard Pile.
            </li>
          </ul>

          <h3>Zones &amp; Visibility</h3>
          <div className="rules-table-wrap">
            <table className="rules-table">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Visibility</th>
                  <th>Structural Limits &amp; Behaviors</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong>Colony</strong>
                  </td>
                  <td>Public</td>
                  <td>
                    Exactly 1 card per player. Tracks match health (30 HP). Cannot be displaced or
                    replaced.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Command Zone</strong>
                  </td>
                  <td>Public</td>
                  <td>Houses your Director while undeployed. Director abilities are activated here.</td>
                </tr>
                <tr>
                  <td>
                    <strong>Surface Arena</strong>
                  </td>
                  <td>Public</td>
                  <td>
                    <strong>Hard Cap: 6 units per player.</strong> Deploying or moving a unit into a
                    full arena is illegal. Excess token generation is destroyed immediately without
                    entering play.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Orbital Arena</strong>
                  </td>
                  <td>Public</td>
                  <td>
                    <strong>Hard Cap: 6 units per player.</strong> Shares identical capacity
                    enforcement with Surface. Total unit count across both arenas cannot exceed 12
                    per player.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Public Manifest</strong>
                  </td>
                  <td>Public (Face-Up)</td>
                  <td>
                    Resource Zone. Every resourced card—initial setup, Regroup steps, and top-deck
                    ramp—is face-up. Cards here generate ready resources each round.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Discard Pile</strong>
                  </td>
                  <td>Public (Face-Up)</td>
                  <td>
                    Order is public. Cards are placed face-up; any player may inspect either discard
                    pile at any point.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Declared Decklist</strong>
                  </td>
                  <td>Public / Hidden</td>
                  <td>
                    <strong>Public</strong> in all Rated and default Open Decklist lobbies. Fully
                    verifiable from Turn 0. <strong>Hidden</strong> only in custom rooms badged with{" "}
                    <code>Hidden List</code>.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Hand</strong>
                  </td>
                  <td>Hidden Contents</td>
                  <td>
                    Card identities are hidden from the opponent. The integer card count is public
                    at all times. Maximum hand size is 7 (enforced during Regroup).
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Deck</strong>
                  </td>
                  <td>Hidden Order</td>
                  <td>Card identities and order are hidden; total remaining card count is public.</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Tokens &amp; Stat Modifiers</h3>
          <ul>
            <li>
              <strong>Standard Tokens (Non-Deckable):</strong>
              <ul>
                <li>
                  <strong>Drone:</strong> A 1/1 Neutral Surface Unit.
                </li>
                <li>
                  <strong>Microsat:</strong> A 1/1 Neutral Orbital Unit.
                </li>
                <li>
                  <em>Token Lifecycle:</em> Tokens cease to exist the instant they leave the
                  battlefield. They do not enter the Discard Pile or Hand. If destroyed, they
                  trigger <code>On Defeat</code> game checks before being erased.
                </li>
              </ul>
            </li>
            <li>
              <strong>Discrete Modifier Architecture (No Continuous Aura Layers):</strong>
              <ul>
                <li>
                  <strong>Shield Tokens:</strong> A binary damage-prevention layer. A unit can hold
                  a maximum of 1 Shield token at any time. Gaining a Shield while already Shielded
                  does nothing (idempotent).
                </li>
                <li>
                  <strong>
                    <code>+1/+1</code> Counters:
                  </strong>{" "}
                  Permanent numeric adjustments that persist until the unit leaves the arena.
                </li>
                <li>
                  <strong>Temporary Modifiers:</strong> Written as{" "}
                  <em>&ldquo;until end of round&rdquo;</em>. These stat changes and temporary
                  keyword assignments are cleared during Step 5 of the Regroup Phase.
                </li>
              </ul>
            </li>
          </ul>
        </section>

        {/* Section 3 */}
        <section id="setup" className="panel">
          <h2>3. Match Setup &amp; Pre-Game Sequence</h2>
          <p>Matches resolve pre-game initialization via the following fixed 4-step sequence:</p>
          <ol>
            <li>
              <strong>Turn-0 Reveal:</strong> Both players place their Colony and Director face-up
              on the field. In Rated play and open-list lobbies, both players&apos; complete 40–50
              card decklists are immediately decrypted and rendered in the match UI.
            </li>
            <li>
              <strong>Priority Coin Flip &amp; Player 2 Delta-V Cell:</strong> A cryptographically
              seeded coin flip assigns the <strong>Priority</strong> token to one player for Round
              1. The player who does not receive Priority (<strong>Player 2</strong>) receives a
              single-use <strong>Delta-V Cell</strong>.
              <div className="rules-callout">
                <strong>Delta-V Cell Rules:</strong> Provides a single <code>+1</code> ready
                resource burst. It can be spent on any legal card or activated ability. The client
                auto-spends this cell whenever the player is exactly 1 resource short of an action
                cost, or it can be manually engaged.
              </div>
            </li>
            <li>
              <strong>Opening Draw &amp; Partial Mulligan:</strong> Both players draw{" "}
              <strong>6 cards</strong>. Starting with the Priority player, each player performs a
              single <strong>Partial Mulligan</strong>: choose any number of cards (0 to 6) from
              your hand, set them aside, draw that exact number of replacement cards from the deck,
              and shuffle the set-aside cards back into the deck.
            </li>
            <li>
              <strong>Initial Public Manifest (2 Resources):</strong> Starting with the Priority
              player, each player selects exactly <strong>2 cards</strong> from their 6-card hand
              and places them <strong>face-up</strong> into their Resource Zone as ready resources.
              Both players enter Round 1 with <strong>2 ready resources</strong> and{" "}
              <strong>4 cards in hand</strong>.
            </li>
          </ol>
        </section>

        {/* Section 4 */}
        <section id="turn-structure" className="panel">
          <h2>4. Turn Structure &amp; Resource Economy</h2>
          <p>
            A match proceeds through consecutive rounds consisting of an{" "}
            <strong>Action Phase</strong> followed by a <strong>Regroup Phase</strong>.
          </p>

          <h3>Phase 1: Action Phase</h3>
          <p>
            Starting with the player holding <strong>Priority</strong>, players alternate taking
            exactly <strong>one</strong> legal action from the following list:
          </p>
          <ol>
            <li>
              <strong>Play a Card:</strong> Announce the card, pay its total cost (base cost +
              aspect penalty + active taxes such as <CardChip id="SUB-14" />) by exhausting ready
              resources, and place it into play. Units enter play exhausted. Events execute their
              text immediately and are routed to the Discard Pile.
            </li>
            <li>
              <strong>Attack with a Ready Unit:</strong> Exhaust a ready unit in either arena to
              declare an attack against an eligible target in that same arena or against the enemy
              Colony (see Section 5).
            </li>
            <li>
              <strong>Activate an Ability / Deploy Director:</strong> Exhaust your Director in the
              Command Zone (plus pay any associated resource/unit costs) to resolve its Command
              Action, or spend an action to deploy it into its designated arena if your total
              resource threshold is met (see Section 6).
            </li>
            <li>
              <strong>Claim Priority:</strong> Legal only if neither player has claimed Priority
              this round. You immediately take the Priority token (locking in the first action for
              next round).{" "}
              <strong>
                You are immediately locked out of taking any further actions for the rest of the
                current round.
              </strong>{" "}
              Your opponent may then take single actions continuously until they elect to pass.
            </li>
            <li>
              <strong>Pass:</strong> Take no action. Passing does not concede future actions: if
              your opponent acts after your pass, you are permitted to act or pass again on your
              subsequent turn.
            </li>
          </ol>
          <div className="rules-callout">
            <strong>Concluding the Action Phase:</strong> The Action Phase ends immediately when
            both players pass consecutively, or when one player has claimed Priority and the
            remaining player passes.
          </div>

          <h3>Phase 2: Regroup Phase (Exact Execution Order)</h3>
          <ol>
            <li>
              <strong>Draw 2:</strong> Both players draw 2 cards simultaneously.
            </li>
            <li>
              <strong>Max Hand Size Discard (Limit 7):</strong> If a player holds more than 7 cards,
              they must immediately discard down to 7. The player holding Priority discards down
              first, followed by the second player.
            </li>
            <li>
              <strong>Resource Step (Public Manifest):</strong> Priority player first, each player
              may choose 1 card from hand and place it <strong>face-up</strong> into their Resource
              Zone as a ready resource (or choose to skip). Top-deck ramp effects (e.g.,{" "}
              <CardChip id="LOG-03" />, <CardChip id="LOG-07" />, <CardChip id="LOG-14" />,{" "}
              <CardChip id="LOG-21" />) also place cards into this zone <strong>face-up</strong>,
              entering play exhausted.
            </li>
            <li>
              <strong>One-Slot Capacitor Charge / Reset:</strong> Examine each player&apos;s
              remaining ready resources before readying:
              <ul>
                <li>
                  If you have <strong><code>&gt;= 1</code> unspent ready resource</strong>, your{" "}
                  <strong>Capacitor</strong> charges to <code>1</code>.
                </li>
                <li>
                  If you have <strong><code>0</code> unspent ready resources</strong>, your{" "}
                  <strong>Capacitor</strong> drops to <code>0</code>. (Capacitor capacity is binary:
                  it holds at most 1 charge and cannot accumulate across rounds.)
                </li>
                <li>
                  <em>Capacitor Usage:</em> Spendable{" "}
                  <strong>only on Events or Director Command Actions</strong> (never on Units). When
                  playing an Event or using a Command Action, the engine auto-spends the Capacitor
                  first, preserving regular ready resources for Units.
                </li>
              </ul>
            </li>
            <li>
              <strong>Ready &amp; Cleanup:</strong> Clear all temporary stat buffs/debuffs,
              temporary keywords, and Event-based cost taxes. Ready all exhausted units, all
              resources, and undeployed Directors. Increment the round counter and open the next
              Action Phase.
            </li>
          </ol>

          <h3>Empty-Deck Fatigue</h3>
          <p>
            Fatigue does not shuffle the discard pile. If a player is required to draw a card and
            their deck contains zero cards, their Colony immediately suffers{" "}
            <strong>3 unpreventable damage per missing draw</strong>. A 2-card draw step on an empty
            deck inflicts 6 unpreventable damage directly to the Colony.
          </p>
        </section>

        {/* Section 5 */}
        <section id="combat" className="panel">
          <h2>5. Combat &amp; Damage Resolution (The 7-Step Pipeline)</h2>
          <p>
            All combat exchanges follow an immutable, deterministic 7-step sequence with zero hidden
            responses:
          </p>
          <pre className="rules-pipeline">{`[Step 1: Target Validation & Attacker Exhaustion]
                      ↓
[Step 2: Attack Modifiers & Triage Resolution]
                      ↓
[Step 3: On Attack Atomic Trigger & Defeat Check]
                      ↓
[Step 4: Bypass Pre-Combat Shield Strip]
                      ↓
[Step 5: Simultaneous Damage Calculation & Breach]
                      ↓
[Step 6: Defeat Sweep & Deterministic Trigger Order]
                      ↓
[Step 7: Terminal Check & Priority Tiebreak]`}</pre>

          <h3>Step 1: Target Validation &amp; Attacker Exhaustion</h3>
          <p>
            The attacker selects an attacking ready unit and an eligible target within the same
            arena (or the enemy Colony).
          </p>
          <ul>
            <li>
              <strong>Intercept Rule:</strong> If the defender controls one or more targetable{" "}
              <code>Intercept</code> units in that arena that are not protected by same-round{" "}
              <code>Elusive</code>, the attacker <strong>must</strong> declare an{" "}
              <code>Intercept</code> unit as the target.
            </li>
            <li>
              <em>Bypass Exception:</em> If the attacker has <code>Bypass</code>, all{" "}
              <code>Intercept</code> restrictions are ignored.
            </li>
            <li>Exhaust the attacking unit.</li>
          </ul>

          <h3>Step 2: Attack Modifiers &amp; Triage Resolution</h3>
          <ul>
            <li>
              <strong>Salvo X:</strong> The attacking unit gains <code>+X/+0</code> for the duration
              of this combat. (<em><code>Salvo</code> does not trigger or grant attack when defending.</em>)
            </li>
            <li>
              <strong>Triage X:</strong> The attacking player heals <code>X</code> damage from their
              Colony (maximum 30 HP). This occurs prior to damage exchange and persists even if the
              attacking unit is destroyed in Step 5.
            </li>
          </ul>

          <h3>Step 3: On Attack Atomic Trigger</h3>
          <p>
            If the attacking unit has an <code>On Attack</code> triggered ability, resolve it
            immediately and completely. Check if either combatant reached{" "}
            <code>damage &gt;= maxHp</code>. If either the attacker or defender is eliminated during
            this step, <strong>combat aborts immediately</strong>. No combat damage is exchanged,
            and execution jumps directly to Step 6.
          </p>

          <h3>Step 4: Bypass Pre-Combat Shield Strip</h3>
          <p>
            If the attacker possesses the <code>Bypass</code> keyword and the defending target is a
            unit possessing an active Shield token, the Shield token is{" "}
            <strong>destroyed immediately</strong> before damage calculation begins.
          </p>

          <h3>Step 5: Simultaneous Damage Calculation &amp; Breach</h3>
          <ul>
            <li>
              <strong>Colony Target:</strong> If the target is the enemy Colony, deal the
              attacker&apos;s effective ATK directly to the Colony.
            </li>
            <li>
              <strong>Unit Target:</strong>
              <ul>
                <li>
                  Potential outbound damage: <code>outDmg = max(0, attackerEffectiveAtk - defenderArmor)</code>.
                </li>
                <li>
                  Potential return damage: <code>backDmg = max(0, defenderEffectiveAtk - attackerArmor)</code>.
                </li>
                <li>
                  <strong>Shield Absorption:</strong> If <code>outDmg &gt; 0</code> and the defender
                  has a Shield token, remove the Shield token and set <code>actualOut = 0</code> (
                  <strong>
                    a unit absorbing damage with a Shield causes <code>Breach</code> to deal{" "}
                    <code>0</code> spillover
                  </strong>
                  ). Apply the identical check to <code>backDmg</code> against the attacker&apos;s
                  Shield.
                </li>
                <li>
                  <strong>Breach Carry-Over:</strong> Record defender&apos;s remaining health prior
                  to damage: <code>remHp = max(0, defenderMaxHp - defenderCurrentDamage)</code>.
                  Apply <code>actualOut</code> to defender and <code>actualBack</code> to attacker
                  simultaneously. If the attacker has <code>Breach</code> and{" "}
                  <code>actualOut &gt; remHp</code>, assign <code>actualOut - remHp</code> excess
                  damage directly to the defending Colony.
                </li>
              </ul>
            </li>
          </ul>

          <h3>Step 6: Defeat Sweep &amp; Deterministic Trigger Order</h3>
          <p>
            Units with cumulative <code>damage &gt;= maxHp</code> are defeated. Units route to their
            owner&apos;s Discard Pile; Directors route to their owner&apos;s Command Zone. If
            multiple units are defeated simultaneously, resolve all resulting <code>On Defeat</code>{" "}
            triggers deterministically:
          </p>
          <ol>
            <li>Active player&apos;s defeated units resolve first.</li>
            <li>Surface arena resolves before Orbital arena.</li>
            <li>Within the same arena, units resolve in left-to-right deployment order.</li>
            <li>
              Inactive player&apos;s defeated units resolve following the identical lane/slot
              sequence.
            </li>
          </ol>

          <h3>Step 7: Terminal Check &amp; Priority Tiebreak</h3>
          <p>Check Colony life totals.</p>
          <ul>
            <li>
              If exactly one Colony has <code>HP &lt;= 0</code>, the player controlling the
              surviving Colony is the winner.
            </li>
            <li>
              <strong>Simultaneous Lethal:</strong> If both Colonies have <code>HP &lt;= 0</code>{" "}
              simultaneously, <strong>the player currently holding Priority wins the game</strong>.
              Ties are impossible.
            </li>
          </ul>
        </section>

        {/* Section 6 */}
        <section id="keywords" className="panel">
          <h2>6. Keywords, Triggers, &amp; Director Lifecycle</h2>

          <h3>Static &amp; Combat Keywords (9 Canonical Primitives)</h3>
          <div className="rules-table-wrap">
            <table className="rules-table">
              <thead>
                <tr>
                  <th>Keyword</th>
                  <th>Timing / Rule Enforcement</th>
                  <th>Inline Edge Cases &amp; Interactions</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong>Intercept</strong>
                  </td>
                  <td>
                    While ready or exhausted, forces enemy attacks in this arena to target this
                    unit.
                  </td>
                  <td>
                    Ignored by <code>Bypass</code>. If multiple <code>Intercept</code> units are
                    present, attacker chooses between them. Does not force attacks if protected by{" "}
                    <code>Elusive</code>.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Shielded</strong>
                  </td>
                  <td>
                    Enters play with 1 Shield token. Prevents the next instance of damage (
                    <code>&gt; 0</code>), then the token is removed.
                  </td>
                  <td>
                    Binary and idempotent; cannot stack. Negates combat damage and non-combat damage
                    equally. Prevents <code>Breach</code> bleed-through unless stripped by{" "}
                    <code>Bypass</code>.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Breach</strong>
                  </td>
                  <td>
                    Excess combat damage dealt past a defender&apos;s remaining HP carries over to
                    the enemy Colony.
                  </td>
                  <td>
                    Attacking only. Deals <code>0</code> bleed-through if the defending unit absorbs
                    damage via a Shield.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Hot-Drop</strong>
                  </td>
                  <td>
                    After entering play and resolving its <code>On Play</code> ability, this unit
                    may immediately attack an enemy unit in its arena.
                  </td>
                  <td>
                    Must target a unit (cannot attack Colony). Respects <code>Intercept</code> and{" "}
                    <code>Elusive</code>. Attack is optional; unit remains exhausted afterward.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Bypass</strong>
                  </td>
                  <td>
                    While attacking, ignores enemy <code>Intercept</code> units and strips the
                    target&apos;s Shield token in Step 4 before damage.
                  </td>
                  <td>
                    Does <strong>not</strong> bypass same-round <code>Elusive</code>. Only strips
                    Shields on units, not Colonies.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Armor X</strong>
                  </td>
                  <td>
                    Reduces incoming combat damage by <code>X</code> (minimum <code>0</code>).
                  </td>
                  <td>
                    Applies strictly to combat exchanges; does not reduce damage from Events or
                    non-combat triggers unless explicitly specified.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Salvo X</strong>
                  </td>
                  <td>
                    Gains <code>+X/+0</code> while attacking.
                  </td>
                  <td>
                    Purely offensive; active during Steps 2–5. Provides zero bonus while defending
                    or counter-attacking.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Triage X</strong>
                  </td>
                  <td>
                    When declaring an attack, heal <code>X</code> damage from your Colony (capped at
                    30).
                  </td>
                  <td>
                    Resolves in Step 2 regardless of whether the attacker survives the combat
                    exchange.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Elusive</strong>
                  </td>
                  <td>
                    Cannot be selected as an attack target during the round it entered play (
                    <code>enteredRound === currentRound</code>).
                  </td>
                  <td>
                    Absolute against attacks (even <code>Bypass</code> cannot target it). Can still
                    be targeted or destroyed by Events (<CardChip id="CYB-14" />) and abilities.
                    Expires at Regroup.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Atomic Triggers</h3>
          <p>
            Triggers (<code>On Play</code>, <code>On Attack</code>, <code>On Defeat</code>) are
            atomic blocks. When an event fires a trigger, the entire ability executes to completion
            before any player may claim Priority or declare another action. There is no active
            priority passing mid-resolution. Single-player choices prompted by card text (such as
            card selection on <CardChip id="DIR-06" />) must be made immediately by that player.
          </p>

          <h3>Director Lifecycle (Double-Sided Flip, Deploy &amp; Redeploy)</h3>
          <ol>
            <li>
              <strong>Command Zone State (Horizontal Front):</strong> Directors are double-sided
              cards that never enter the main deck (use clear sleeves in tabletop play). Your
              Director begins the match face-up on its <strong>horizontal Command face</strong> in
              the Command Zone. Once per round during your action ply, you may exhaust the Director
              (and pay any listed resource or token cost) to resolve its Command Action.
            </li>
            <li>
              <strong>First Deployment (Flip to Vertical Back):</strong> During your action ply, if
              your <strong>total resource capacity</strong> (ready resources + exhausted resources)
              is greater than or equal to the Director&apos;s printed <code>deployCost</code>{" "}
              (ranging from 4 to 7), and its arena has <code>&lt; 6</code> units, you may spend an
              action to flip it to its <strong>vertical Deployed Unit back</strong> and deploy it
              into its listed arena.
              <ul>
                <li>
                  <em>Cost Check:</em> Deploying checks resource count—it{" "}
                  <strong>does not exhaust resources</strong>.
                </li>
                <li>
                  <em>State:</em> The Director enters its arena <strong>ready</strong> on its
                  Deployed Unit side, even if its Command Action was exhausted earlier that same
                  round.
                </li>
              </ul>
            </li>
            <li>
              <strong>Defeat &amp; Command Recovery:</strong> When a deployed Director&apos;s damage
              meets or exceeds its maximum HP, it is defeated and flips back to its horizontal
              Command side in the Command Zone <strong>exhausted</strong>. It is not placed in the
              Discard Pile. In future rounds, it may resume using its Command Action.
            </li>
            <li>
              <strong>
                Second Deployment (<code>deployCost + 2</code>):
              </strong>{" "}
              A Director may flip and deploy a second time (maximum{" "}
              <strong>2 deployments per match</strong>) once your total resource capacity reaches{" "}
              <strong><code>deployCost + 2</code></strong> (4→6, 5→7, 6→8, 7→9). A Director defeated
              during its second deployment flips back to its Command side and remains in the Command
              Zone for the duration of the match.
            </li>
          </ol>
        </section>

        {/* Section 7 */}
        <section id="deck-construction" className="panel">
          <h2>7. Deck Construction, Aspects, &amp; Formats</h2>

          <h3>The Color Wheel (4 Doctrines &amp; 2 Stances)</h3>
          <p>
            Deck legality is determined strictly by Aspect icons. Faction titles (The
            Drop-Foundries, The Steward Grid, The Audit, The Blindspot) serve purely as narrative
            classification.
          </p>
          <div className="rules-table-wrap">
            <table className="rules-table">
              <thead>
                <tr>
                  <th>Doctrine / Stance</th>
                  <th>Identity / Code</th>
                  <th>Strategic Mechanics &amp; Focus</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong>Kinetic</strong>
                  </td>
                  <td>
                    <code>K</code> (Red)
                  </td>
                  <td>
                    High ATK, <code>Salvo</code>, direct arena burns, tempo removal.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Logistics</strong>
                  </td>
                  <td>
                    <code>L</code> (Green)
                  </td>
                  <td>
                    Resource ramp, Colony repairs, <code>Triage</code>, high baseline HP.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Cybernetics</strong>
                  </td>
                  <td>
                    <code>C</code> (Blue)
                  </td>
                  <td>
                    <code>Shielded</code>, card draw/selection, <code>Intercept</code>/
                    <code>Armor</code>, sweeper wipes.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Subversion</strong>
                  </td>
                  <td>
                    <code>S</code> (Yellow)
                  </td>
                  <td>
                    <code>Bypass</code>, cost taxation, resource manipulation, <code>Elusive</code>{" "}
                    disruption.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Dominion</strong>
                  </td>
                  <td>
                    <code>Dom</code>
                  </td>
                  <td>Offensive scaling, sacrifice triggers, Colony direct-assault modifiers.</td>
                </tr>
                <tr>
                  <td>
                    <strong>Symbiosis</strong>
                  </td>
                  <td>
                    <code>Sym</code>
                  </td>
                  <td>Defensive parity, regenerative triggers, token engines, counter-scaling.</td>
                </tr>
                <tr>
                  <td>
                    <strong>Neutral</strong>
                  </td>
                  <td>
                    <code>—</code>
                  </td>
                  <td>Aspect-free. Can be included in any deck with zero Aspect surcharge.</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>
            Asymmetric Aspect Penalty Math (<code>+2</code> Doctrine / <code>+1</code> Stance)
          </h3>
          <p>Your deck&apos;s Aspect Pool is composed of exactly 3 icons:</p>
          <ul>
            <li>
              <strong>Colony:</strong> 1 Doctrine Aspect.
            </li>
            <li>
              <strong>Director:</strong> 1 Doctrine Aspect + 1 Stance Aspect.
            </li>
          </ul>
          <p>
            Any card from <em>Zero Margin</em> can be included in any deck. When casting a card, any
            Aspect icon on that card that cannot be mapped 1-to-1 to an available icon in your Aspect
            Pool incurs an unpreventable resource surcharge (matched greedily to minimize total
            penalty):
          </p>
          <ul>
            <li>
              <strong><code>+2</code> resources</strong> for each unmatched{" "}
              <strong>Doctrine</strong> icon (<code>K</code>, <code>L</code>, <code>C</code>,{" "}
              <code>S</code>).
            </li>
            <li>
              <strong><code>+1</code> resource</strong> for each unmatched <strong>Stance</strong>{" "}
              icon (<code>Dom</code>, <code>Sym</code>).
            </li>
          </ul>

          <div className="rules-callout">
            <h4 className="rules-callout-title">
              Worked Examples (Aspect Pool: <code>{`{K, K, Dom}`}</code>)
            </h4>
            <p style={{ marginTop: "4px" }}>
              Assume Colony <CardChip id="COL-01" /> (<code>K</code>) and Director{" "}
              <CardChip id="DIR-01" /> (<code>K</code>, <code>Dom</code>):
            </p>
            <ol style={{ marginBottom: 0 }}>
              <li>
                <strong>
                  Playing <CardChip id="KIN-15" />
                </strong>{" "}
                (Base Cost <code>2</code>, Aspects <code>{`{K, Sym}`}</code>): <code>K</code> is
                covered; <code>Sym</code> is unmatched (<code>+1</code>) →{" "}
                <strong>Total Cost: 3</strong>.
              </li>
              <li>
                <strong>
                  Playing <CardChip id="CYB-07" />
                </strong>{" "}
                (Base Cost <code>2</code>, Aspects <code>{`{C}`}</code>): <code>C</code> is
                unmatched (<code>+2</code>) → <strong>Total Cost: 4</strong>.
              </li>
              <li>
                <strong>
                  Playing <CardChip id="CYB-19" />
                </strong>{" "}
                (Base Cost <code>3</code>, Aspects <code>{`{C, Sym}`}</code>): <code>C</code> (
                <code>+2</code>) and <code>Sym</code> (<code>+1</code>) are unmatched →{" "}
                <strong>Total Cost: 6</strong>.
              </li>
              <li>
                <strong>
                  Playing <CardChip id="KIN-20" />
                </strong>{" "}
                (Base Cost <code>6</code>, Aspects <code>{`{K, K}`}</code>): Both <code>K</code>{" "}
                icons are covered by <code>{`{K, K, Dom}`}</code> → <strong>Total Cost: 6</strong>.
              </li>
            </ol>
          </div>

          <h3>Formats</h3>
          <ul>
            <li>
              <strong>Set Constructed:</strong> 1 Colony + 1 Director,{" "}
              <strong>40 to 50 cards</strong> in the main deck, maximum <strong>3 copies</strong> of
              any single card ID. All Rated play operates under Open Decklists.
            </li>
            <li>
              <strong>Set Draft (Limited):</strong> 1 Colony (universal access to the 4 baseline
              vanilla Colonies <CardChip id="COL-01" />–<CardChip id="COL-04" />), 1 pre-drafted
              Director (from a Director pack or 3 dealt options),{" "}
              <strong>30-card minimum</strong> main deck, no 3-copy limit if more are drafted. Pack
              structure: 3 packs of 14 cards (9 Common, 4 Uncommon, 1 Rare). Supports 8-player pods,
              2-player <strong>Grid Draft</strong>, and 2-player <strong>Winston Draft</strong>.
            </li>
          </ul>
        </section>

        {/* Section 8 */}
        <section id="competitive" className="panel">
          <h2>8. Competitive Play, Clocks, &amp; Endgame Terminology</h2>

          <h3>Digital Telemetry Clocks (Simple Delay + Reserve Bank)</h3>
          <p>
            Rated play enforces a <strong>Simple Delay</strong> clock system. Each action grants a
            window of free seconds; completing your action within the delay consumes zero reserve
            time. Actions exceeding the delay drain the Reserve Bank second-for-second:
          </p>
          <div className="rules-table-wrap">
            <table className="rules-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Reserve Bank</th>
                  <th>Free Delay / Action</th>
                  <th>Rated Enforcement</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong>Blitz</strong>
                  </td>
                  <td>3:00</td>
                  <td>5 seconds</td>
                  <td>Official Rated Tier</td>
                </tr>
                <tr>
                  <td>
                    <strong>Rapid</strong>
                  </td>
                  <td>5:00</td>
                  <td>10 seconds</td>
                  <td>Official Rated Tier</td>
                </tr>
                <tr>
                  <td>
                    <strong>Standard</strong>
                  </td>
                  <td>10:00</td>
                  <td>15 seconds</td>
                  <td>Official Rated Tier / Tournament Finals</td>
                </tr>
                <tr>
                  <td>
                    <strong>Untimed</strong>
                  </td>
                  <td>None</td>
                  <td>None</td>
                  <td>Strictly Unrated / Custom Rooms</td>
                </tr>
              </tbody>
            </table>
          </div>
          <ul>
            <li>
              <strong>Setup Grace Period:</strong> The Turn-0 Decklist Reveal, Partial Mulligan, and
              Initial 2-Resource Manifest steps use an independent 45-second countdown so match
              loading never drains your Reserve Bank.
            </li>
            <li>
              <strong>Hard Flag:</strong> If a player&apos;s Reserve Bank hits <code>0:00</code>,
              that player immediately loses the match via timeout, regardless of board state or
              Colony HP.
            </li>
          </ul>

          <h3>Open Decklists, Ladders, &amp; Immutable Sets</h3>
          <ul>
            <li>
              <strong>Unified Lobby:</strong> All Rated queues run Open Decklists, assisted
              in-client by the auto-decrementing <strong>Opponent Manifest</strong> widget and{" "}
              <strong>Pre-Mulligan Briefing</strong>. Unrated games default to Open Decklists on the
              shared lobby board; custom matches without public lists carry an explicit{" "}
              <code>Hidden List</code> badge.
            </li>
            <li>
              <strong>Ladder Architecture:</strong> The competitive{" "}
              <strong>Human Rated Ladder</strong> is strictly decoupled from automated agents. Bots
              operate in an isolated <strong>Open Bot Arena</strong> with an immutable{" "}
              <code>[BOT]</code> badge. Player ratings track globally and optionally per-Director (8
              buckets in <em>Zero Margin</em>), alongside a public <strong>Deck Arena</strong>{" "}
              leaderboard.
            </li>
            <li>
              <strong>
                Immutable Sets (<code>formatHash</code>):
              </strong>{" "}
              Every card set release is frozen as a cryptographically hashed JSON schema. Clients,
              servers, and replay viewers verify <code>formatHash</code> before Action 1 to
              guarantee zero desyncs.
            </li>
          </ul>

          <h3>Endgame Analysis Terminology</h3>
          <ul>
            <li>
              <strong>Ballistic Lock:</strong> A verified game state where an attacking player has a
              mathematically guaranteed line of play that reduces the enemy Colony to{" "}
              <code>&lt;= 0 HP</code> across <strong>all possible legal card sequences</strong>{" "}
              remaining in the opponent&apos;s declared decklist (or closed set in{" "}
              <code>Hidden List</code> play), accounting for public-zone copy counts, ready
              resources, Capacitor state, Delta-V availability, and off-aspect penalties.
            </li>
            <li>
              <strong>Point of No Return:</strong> In post-game replay telemetry, the earliest
              consecutive ply before match end where the victorious player established an unbroken{" "}
              <strong>Ballistic Lock</strong> from which no legal defense existed.
            </li>
            <li>
              <strong>Missed Ballistic Lock:</strong> An analytical flag raised in replay review
              when a player held a verifiable forced lethal sequence against every remaining
              opposing hand, but chose an alternate action that surrendered the lock.
            </li>
          </ul>
        </section>
      </article>
    </div>
  );
}
