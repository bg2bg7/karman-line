import { CardChip } from "../components/CardChip";
import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MANIFEST } from "../lib/cards";

export function RulesPage() {
  return (
    <div className="rules-layout">
      <aside className="panel rules-toc">
        <div className="panel-header">
          <h2 className="panel-title">Field Manual v0.1</h2>
        </div>
        <nav aria-label="Rulebook sections">
          <a href="#pillars">1. Core Pillars</a>
          <a href="#director-colony">2. Director &amp; Colony</a>
          <a href="#turn-loop">3. Alternating Actions</a>
          <a href="#dual-arenas">4. Dual Arenas</a>
          <a href="#aspects">5. Doctrines &amp; Stances</a>
          <a href="#primitives">6. Core Primitives</a>
          <a href="#combat">7. 7-Step Combat Pipeline</a>
          <a href="#deterministic-db">8. Deterministic Card DB</a>
        </nav>
      </aside>

      <article className="rules-content">
        <section id="pillars" className="panel">
          <h2>1. Core Pillars — Zero-Margin Orbital Warfare</h2>
          <p>
            <strong>Karman Line</strong> is a deterministic, dual-arena tactical card game set
            along the 100-kilometer boundary separating planetary gravity wells from low orbit.
            Every match is a tense resource-conversion duel: there are no dedicated land or energy
            cards — any card in your hand can be placed face-down as a permanent Resource.
          </p>
          <div className="rules-grid-2">
            <div className="sub-card">
              <h3>Zero-Margin Economy</h3>
              <p>
                Draw <strong>2 cards</strong> every Regroup Phase and optionally convert{" "}
                <strong>1 card</strong> from hand into a permanent Resource. You must constantly
                balance tactical tempo against long-term economic curve.
              </p>
            </div>
            <div className="sub-card">
              <h3>Zero Stack, Zero Instant Interrupts</h3>
              <p>
                All actions resolve atomically and synchronously. Players alternate taking{" "}
                <strong>1 single action</strong> at a time, eliminating hidden counterspell deadlocks
                and enabling crisp, deterministic simulation in both browsers and AI search trees.
              </p>
            </div>
          </div>
        </section>

        <section id="director-colony" className="panel">
          <h2>2. Director &amp; Colony</h2>
          <p>
            Every deck starts the game with two face-up identity cards on the flanks of the table: a{" "}
            <strong>Colony</strong> (your life total and 1 Doctrine aspect) and a{" "}
            <strong>Director</strong> (your Command Zone officer providing 1 Doctrine + 1 Stance
            aspect).
          </p>
          <ul>
            <li>
              <strong>Colony Victory Condition:</strong> Reduce the enemy Colony&apos;s remaining HP
              to 0 (e.g. <CardChip id="COL-01" /> or <CardChip id="COL-03" />). If both Colonies
              reach 0 simultaneously, the player holding the <strong>Priority Token</strong> wins.
            </li>
            <li>
              <strong>Command Action:</strong> While in the Command Zone, your Director can execute
              their repeatable Command Action (for example, <CardChip id="DIR-01" /> or{" "}
              <CardChip id="DIR-03" />).
            </li>
            <li>
              <strong>Deploy Director:</strong> Once you control at least{" "}
              <code>deployCost</code> total resources, you may deploy your Director as a free
              action directly into their designated Arena as a combat unit.
            </li>
            <li>
              <strong>Return on Defeat:</strong> When a deployed Director is defeated, they return
              exhausted to the Command Zone (never to the discard pile) and can still use their
              Command Action in subsequent rounds, though each Director may only be deployed once
              per match.
            </li>
          </ul>
        </section>

        <section id="turn-loop" className="panel">
          <h2>3. Alternating Single Actions &amp; Round Structure</h2>
          <p>
            Matches open with a 6-card hand, an optional one-time full <strong>Mulligan</strong>,
            and selecting <strong>2 cards</strong> face-up into your Public Manifest as starting
            Resources.
          </p>
          <ol>
            <li>
              <strong>Action Phase:</strong> Starting with the Priority holder, players alternate
              performing <em>one</em> action: <code>PLAY_CARD</code>, <code>ATTACK</code>,{" "}
              <code>ACTIVATE_DIRECTOR</code>, <code>DEPLOY_DIRECTOR</code>,{" "}
              <code>CLAIM_PRIORITY</code>, or <code>PASS</code>.
            </li>
            <li>
              <strong>Claim Priority:</strong> The first player to Claim Priority takes the
              Priority Token for the next round and automatically passes for the remainder of the
              current Action Phase.
            </li>
            <li>
              <strong>Regroup Phase:</strong> After both players pass consecutively, each player
              draws 2 cards (taking <strong>3 fatigue damage</strong> to their Colony for each card
              drawn from an empty deck), discards down to the 7-card hand cap, optionally places 1
              card face-down as a Resource, and readies all units, resources, and Directors.
            </li>
          </ol>
        </section>

        <section id="dual-arenas" className="panel">
          <h2>4. Dual Arenas — Surface &amp; Orbital</h2>
          <p>
            The battlefield is split horizontally into two isolated combat theaters — the{" "}
            <strong>Orbital Arena</strong> (top lane) and the <strong>Surface Arena</strong> (bottom
            lane). Each arena holds up to 6 units per player.
          </p>
          <div className="rules-grid-2">
            <div className="sub-card">
              <h3>Orbital Arena</h3>
              <p>
                Orbital units like <CardChip id="CYB-01" /> and <CardChip id="SUB-04" /> can only
                attack opposing Orbital units or the enemy Colony. Surface Intercept units cannot
                block Orbital attacks.
              </p>
            </div>
            <div className="sub-card">
              <h3>Surface Arena</h3>
              <p>
                Surface units like <CardChip id="KIN-06" /> and <CardChip id="LOG-04" /> contest
                planetary garrisons and can only attack opposing Surface units or the enemy Colony.
                Events such as <CardChip id="NEU-15" /> bridge both arenas.
              </p>
            </div>
          </div>
        </section>

        <section id="aspects" className="panel">
          <h2>5. Four Doctrines, Two Stances &amp; Aspect Penalties</h2>
          <p>
            Your Colony (1 aspect) and Director (2 aspects) establish 3 active aspect icons. Any
            card in the 120-card pool may be included in your 40–50 card deck, but each unmatched
            card aspect incurs an asymmetric penalty:{" "}
            <span className="badge badge-amber">+2 PER UNMATCHED DOCTRINE</span> and{" "}
            <span className="badge badge-amber">+1 PER UNMATCHED STANCE</span>.
          </p>
          <div className="rules-grid-2">
            <div className="sub-card">
              <h3>Doctrines</h3>
              <ul>
                <li>
                  <strong>Kinetic</strong> (Drop-Foundries): Direct damage, Salvo, Breach —{" "}
                  <CardChip id="KIN-06" />
                </li>
                <li>
                  <strong>Logistics</strong> (Steward Grid): Ramp, Triage, Shields, Armor —{" "}
                  <CardChip id="LOG-04" />
                </li>
                <li>
                  <strong>Cybernetics</strong> (The Audit): Exhaustion, Reticles, Orbital control —{" "}
                  <CardChip id="CYB-01" />
                </li>
                <li>
                  <strong>Subversion</strong> (The Blindspot): Bypass, Hot-Drop, Elusive, Bounce —{" "}
                  <CardChip id="SUB-04" />
                </li>
              </ul>
            </div>
            <div className="sub-card">
              <h3>Stances &amp; Neutral Baseline</h3>
              <ul>
                <li>
                  <strong>Dominion:</strong> Aggressive tempo, ruthless sacrifices, high-pressure
                  closers — <CardChip id="STN-01" />
                </li>
                <li>
                  <strong>Symbiosis:</strong> Resilient synergies, healing, protective shields —{" "}
                  <CardChip id="STN-04" />
                </li>
                <li>
                  <strong>Colonial Baseline (Neutral):</strong> Aspect-free utilitarian staples with
                  zero penalty in any deck — <CardChip id="NEU-15" />
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section id="primitives" className="panel">
          <h2>6. Core Primitives &amp; Keywords</h2>
          <div className="rules-grid-2">
            <div className="sub-card">
              <h3>Static Combat Keywords</h3>
              <ul>
                <li>
                  <strong>INTERCEPT:</strong> Opposing units in the same arena must attack an
                  Intercept unit before attacking non-Intercept units or the Colony.
                </li>
                <li>
                  <strong>SHIELDED:</strong> Enters play with a Shield token that absorbs the next
                  source of damage completely.
                </li>
                <li>
                  <strong>BREACH:</strong> Excess combat damage beyond a defending unit&apos;s
                  remaining HP carries over to the enemy Colony.
                </li>
                <li>
                  <strong>HOT-DROP:</strong> Upon entering play, may immediately attack an enemy
                  unit in the same arena (even while exhausted).
                </li>
                <li>
                  <strong>BYPASS:</strong> Ignores Intercept when declaring attacks and strips
                  Shield tokens from the defender before damage is dealt.
                </li>
                <li>
                  <strong>ELUSIVE:</strong> Cannot be targeted by opponent Events or non-combat
                  abilities.
                </li>
              </ul>
            </div>
            <div className="sub-card">
              <h3>Numeric Modifiers</h3>
              <ul>
                <li>
                  <strong>ARMOR X:</strong> Reduces every incoming damage instance by X (minimum
                  0).
                </li>
                <li>
                  <strong>SALVO X:</strong> Gains +X Attack while attacking.
                </li>
                <li>
                  <strong>TRIAGE X:</strong> Heals your Colony for X damage whenever this unit
                  declares an attack.
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section id="combat" className="panel">
          <h2>7. 7-Step Deterministic Combat Pipeline</h2>
          <ol>
            <li>
              <strong>Declare &amp; Exhaust:</strong> Exhaust the ready attacker and choose a legal
              target in the same arena (obeying Intercept unless attacker has Bypass).
            </li>
            <li>
              <strong>On-Attack Triggers &amp; Triage:</strong> Apply Triage X to the attacking
              Colony and resolve any <code>ON_ATTACK</code> AST effects.
            </li>
            <li>
              <strong>Bypass Shield Strip:</strong> If the attacker has Bypass and the defender
              is a Shielded unit, remove the defender&apos;s Shield before damage calculation.
            </li>
            <li>
              <strong>Compute Effective Damage:</strong> Attacker deals{" "}
              <code>ATK + Salvo</code>; defending unit simultaneously deals its <code>ATK</code>{" "}
              back (Colonies do not deal counter-damage).
            </li>
            <li>
              <strong>Shield &amp; Armor Mitigation:</strong> Shields absorb an entire positive
              damage instance; otherwise Armor X reduces damage before it is marked.
            </li>
            <li>
              <strong>Breach Carry-Through:</strong> If the attacker has Breach and destroys a
              defending unit, excess damage beyond its remaining HP is dealt to the enemy Colony.
            </li>
            <li>
              <strong>Defeat &amp; On-Defeat Cleanup:</strong> Units with{" "}
              <code>damage &gt;= maxHp</code> are defeated (Directors return to Command Zone and
              may redeploy once more at <code>deployCost + 2</code>; Tokens vanish; other units move
              to Discard) and any <code>ON_DEFEAT</code> triggers resolve.
            </li>
          </ol>
        </section>

        <section id="deterministic-db" className="panel">
          <h2>8. Deterministic Card DB &amp; Hash Verification</h2>
          <p>
            Every card&apos;s mechanical definition is compiled into an RFC 8785 JCS canonical JSON
            blob and hashed with SHA-256. Replays encode only the seed, decks, and action list, and
            verify both <code>formatHash</code> and <code>terminalStateHash</code> directly in the
            browser.
          </p>
          <div className="sub-card mono" style={{ fontSize: "12px", overflowX: "auto" }}>
            <div>
              <strong>SET_ID:</strong> {ZERO_MARGIN_MANIFEST.setId} ({ZERO_MARGIN_MANIFEST.cardCount}{" "}
              cards)
            </div>
            <div>
              <strong>MECH_HASH:</strong> {ZERO_MARGIN_MANIFEST.mechHash}
            </div>
            <div>
              <strong>FORMAT_ID:</strong> {ZERO_MARGIN_FORMAT.formatId}
            </div>
            <div>
              <strong>FORMAT_HASH:</strong> {ZERO_MARGIN_FORMAT.formatHash}
            </div>
          </div>
        </section>
      </article>
    </div>
  );
}
