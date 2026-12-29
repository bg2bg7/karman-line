import type { AtomicEffectAST, CardMech } from "@game/cards";
import {
  canAffordCost,
  cloneState,
  computeEffectiveCost,
  getCardMech,
  getLegalActions,
  step,
  unitHasKeyword,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type PlayerId,
  type PlayerObservation,
} from "@game/engine";
import { determinizeObservation } from "./determinize.js";

export interface BallisticLockOptions {
  /** Maximum action plies to search (default: 6). */
  maxPlies?: number;
  /** Hard time budget in milliseconds (default: 150). */
  maxMs?: number;
}

export interface BallisticLockResult {
  isBallisticLock: boolean;
  winningLine: GameAction[];
  nodesSearched: number;
  timedOut: boolean;
}

function nowMs(): number {
  const perf = (globalThis as unknown as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

/**
 * Checks whether an effect AST contains any effect that can legally disrupt a
 * lethal line (removal/damage, exhaust, bounce, heal, Shield/Armor grant, Event tax).
 */
function effectsCanDisrupt(effects: readonly AtomicEffectAST[]): boolean {
  for (let i = 0; i < effects.length; i++) {
    const eff = effects[i]!;
    switch (eff.op) {
      case "DEAL_DAMAGE":
      case "DEFEAT_UNIT":
      case "EXHAUST_UNITS":
      case "BOUNCE_UNIT":
      case "HEAL_DAMAGE":
      case "GRANT_SHIELD":
      case "EXHAUST_ENEMY_RES":
        return true;
      case "MODIFY_TEMP_STATS":
        if (eff.hpDelta > 0) return true;
        break;
      case "GRANT_TEMP_KEYWORD":
        if (eff.keyword === "ARMOR_1") return true;
        break;
      case "ADD_COUNTERS":
        if (eff.count > 0) return true;
        break;
      case "DRAW_CARDS":
        if (eff.taxOpponentEvents !== undefined && eff.taxOpponentEvents > 0) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

/**
 * Determines if a card can legally disrupt an attacker's lethal line:
 * Intercept (SENTINEL), Hot-Drop (AMBUSH), removal/damage, exhaust, bounce,
 * heal, Shield/Armor grant, or Event tax (SUB-14).
 */
export function isInteractiveDisruptor(card: CardMech): boolean {
  if (card.id === "SUB-14") return true;
  if (card.cardType === "UNIT") {
    for (let i = 0; i < card.primitives.length; i++) {
      const p = card.primitives[i];
      if (p === "SENTINEL" || p === "AMBUSH") return true;
    }
    if (card.trigger && card.trigger.timing === "ON_PLAY") {
      if (effectsCanDisrupt(card.trigger.effects)) return true;
    }
    return false;
  }
  if (card.cardType === "EVENT") {
    return effectsCanDisrupt(card.ability.effects);
  }
  return false;
}

/**
 * Builds the remaining-copy vector of interactive disruptor cards for the defender
 * using Dual Mode:
 * - Exact-Decklist Mode when `obs.opponentDecklist` is present (Open Decklists)
 * - Set-Exhaustive Mode (3-copy cap across the frozen format catalog) when absent (Hidden List)
 * Subtracts all copies visible across defender's board, discard, and face-up Public Manifest.
 */
export function buildVirtualInteractivePool(
  obs: PlayerObservation,
  format: CompiledFormat,
): { remainingCopies: Int32Array; interactiveCardNumIds: number[] } {
  const numCards = format.cardsByNumId.length;
  const remainingCopies = new Int32Array(numCards);

  if (obs.opponentDecklist && obs.opponentDecklist.length > 0) {
    // Exact-Decklist Mode
    for (let i = 0; i < obs.opponentDecklist.length; i++) {
      const id = obs.opponentDecklist[i]!;
      if (id >= 0 && id < numCards) {
        remainingCopies[id] = (remainingCopies[id] ?? 0) + 1;
      }
    }
  } else {
    // Set-Exhaustive Mode (Hidden List fallback: 3-copy cap across entire catalog)
    for (let id = 0; id < numCards; id++) {
      const card = format.cardsByNumId[id]!;
      if (card.cardType === "UNIT" || card.cardType === "EVENT") {
        remainingCopies[id] = 3;
      }
    }
  }

  // Subtract publicly visible copies: board (surface + orbital), discard, and face-up Public Manifest
  const subtract = (id: number): void => {
    if (id >= 0 && id < numCards && (remainingCopies[id] ?? 0) > 0) {
      remainingCopies[id] = remainingCopies[id]! - 1;
    }
  };

  for (let i = 0; i < obs.opponent.surface.length; i++) {
    subtract(obs.opponent.surface[i]!.cardNumId);
  }
  for (let i = 0; i < obs.opponent.orbital.length; i++) {
    subtract(obs.opponent.orbital[i]!.cardNumId);
  }
  for (let i = 0; i < obs.opponent.discard.length; i++) {
    subtract(obs.opponent.discard[i]!);
  }
  for (let i = 0; i < obs.opponent.resourcedCardNumIds.length; i++) {
    subtract(obs.opponent.resourcedCardNumIds[i]!);
  }

  const interactiveCardNumIds: number[] = [];
  for (let id = 0; id < numCards; id++) {
    if ((remainingCopies[id] ?? 0) <= 0) continue;
    const card = format.cardsByNumId[id]!;
    if (isInteractiveDisruptor(card)) {
      interactiveCardNumIds.push(id);
    }
  }

  return { remainingCopies, interactiveCardNumIds };
}

function attackerActionPriority(
  state: GameState,
  action: GameAction,
  format: CompiledFormat,
): number {
  switch (action.type) {
    case "ATTACK": {
      const active = state.players[state.activePlayer];
      const u =
        active.surface.find((x) => x.uid === action.attackerUid) ??
        active.orbital.find((x) => x.uid === action.attackerUid);
      let score = action.defender.kind === "COLONY" ? 50 : 35;
      if (u) {
        // Order Bypass (SABOTEUR) and Breach (OVERWHELM) lines high
        if (unitHasKeyword(u, "SABOTEUR", format)) score += 18;
        if (unitHasKeyword(u, "OVERWHELM", format)) score += 12;
      }
      return score;
    }
    case "AMBUSH_ATTACK":
      return 45;
    case "PLAY_CARD": {
      const p = state.players[state.activePlayer];
      const cardNumId = p.hand[action.handIndex];
      if (cardNumId !== undefined) {
        const card = getCardMech(cardNumId, format);
        if (card.cardType === "EVENT") return 42;
        if (card.cardType === "UNIT" && card.primitives.includes("AMBUSH")) return 40;
      }
      return 28;
    }
    case "DEPLOY_DIRECTOR":
      return 34;
    case "ACTIVATE_DIRECTOR":
      return 30;
    case "CLAIM_PRIORITY":
      return 22;
    case "PASS":
    case "SKIP_AMBUSH":
      return 5;
    default:
      return 0;
  }
}

function defenderActionPriority(action: GameAction): number {
  switch (action.type) {
    case "PLAY_CARD":
      return 50; // Conjured disruptors / heals / removal first for fastest refutation
    case "AMBUSH_ATTACK":
      return 45;
    case "ATTACK":
      return action.defender.kind === "COLONY" ? 42 : 35;
    case "ACTIVATE_DIRECTOR":
      return 30;
    case "DEPLOY_DIRECTOR":
      return 25;
    case "CLAIM_PRIORITY":
      return 20;
    case "PASS":
    case "SKIP_AMBUSH":
      return 1;
    default:
      return 0;
  }
}

interface ProverContext {
  attacker: PlayerId;
  defender: PlayerId;
  format: CompiledFormat;
  interactiveCardNumIds: readonly number[];
  deadlineMs: number;
  nodesSearched: number;
  timedOut: boolean;
}

/**
 * Fast-forwards deterministic Regroup / Discard sub-phases if a line crosses a
 * round boundary (e.g. Priority Race Lock). Never draws random unknown cards for
 * the attacker (keeps attacker hand deterministic) and grants the defender +2
 * virtual hand cards on Regroup draw.
 */
function advanceThroughRegroup(
  state: GameState,
  defenderVirtualHand: number,
  ctx: ProverContext,
): { state: GameState; defenderVirtualHand: number } {
  let cur = state;
  let virtHand = defenderVirtualHand;
  let guard = 0;

  while (
    (cur.phase === "REGROUP_DISCARD" ||
      cur.phase === "REGROUP_RESOURCE" ||
      cur.phase === "PENDING_DISCARD") &&
    guard < 16
  ) {
    guard++;
    if (cur.phase === "REGROUP_RESOURCE") {
      // Skip optional resourcing during Regroup fast-forward
      cur = step(cur, { type: "SKIP_RESOURCE" }, ctx.format);
      if (cur.phase === "ACTION") {
        // Defender drew 2 virtual cards on round transition (capped at maxHandSize)
        virtHand = Math.min(ctx.format.rulesFlags.maxHandSize, virtHand + 2);
        // Clear any real placeholder cards drawn into defender's engine hand
        cur = cloneState(cur);
        cur.players[ctx.defender].hand = [];
      }
    } else {
      const legal = getLegalActions(cur, ctx.format);
      if (legal.length === 0) break;
      cur = step(cur, legal[0]!, ctx.format);
    }
  }

  return { state: cur, defenderVirtualHand: virtHand };
}

interface SearchOutcome {
  locked: boolean;
  line: GameAction[];
}

function searchBallisticLock(
  state: GameState,
  pliesLeft: number,
  defenderVirtualHand: number,
  remainingCopies: Int32Array,
  ctx: ProverContext,
): SearchOutcome {
  ctx.nodesSearched += 1;
  if ((ctx.nodesSearched & 31) === 0 && nowMs() >= ctx.deadlineMs) {
    ctx.timedOut = true;
    return { locked: false, line: [] };
  }

  if (state.phase === "GAME_OVER" || state.winner !== null) {
    return { locked: state.winner === ctx.attacker, line: [] };
  }

  if (pliesLeft <= 0) {
    return { locked: false, line: [] };
  }

  if (
    state.phase === "REGROUP_DISCARD" ||
    state.phase === "REGROUP_RESOURCE" ||
    state.phase === "PENDING_DISCARD"
  ) {
    const advanced = advanceThroughRegroup(state, defenderVirtualHand, ctx);
    return searchBallisticLock(
      advanced.state,
      pliesLeft,
      advanced.defenderVirtualHand,
      remainingCopies,
      ctx,
    );
  }

  const isAttackerTurn = state.activePlayer === ctx.attacker;

  if (isAttackerTurn) {
    // MAX node: Attacker needs AT LEAST ONE legal action that forces Ballistic Lock
    const legal = getLegalActions(state, ctx.format);
    if (legal.length === 0) {
      return { locked: false, line: [] };
    }

    // Fast 1-ply immediate lethal check
    for (let i = 0; i < legal.length; i++) {
      const act = legal[i]!;
      const next = step(state, act, ctx.format);
      if (next.winner === ctx.attacker) {
        return { locked: true, line: [act] };
      }
    }

    if (pliesLeft <= 1) {
      return { locked: false, line: [] };
    }

    const ordered =
      legal.length > 1
        ? legal
            .slice()
            .sort(
              (a, b) =>
                attackerActionPriority(state, b, ctx.format) -
                attackerActionPriority(state, a, ctx.format),
            )
        : legal;

    for (let i = 0; i < ordered.length; i++) {
      if (ctx.timedOut) return { locked: false, line: [] };
      const act = ordered[i]!;
      const next = step(state, act, ctx.format);
      const nextPlies = next.phase === "PENDING_AMBUSH" ? pliesLeft : pliesLeft - 1;
      const res = searchBallisticLock(
        next,
        nextPlies,
        defenderVirtualHand,
        remainingCopies,
        ctx,
      );
      if (ctx.timedOut) return { locked: false, line: [] };
      if (res.locked) {
        return { locked: true, line: [act, ...res.line] };
      }
    }

    return { locked: false, line: [] };
  } else {
    // MIN node (Paranoid Adversary): EVERY legal defender action — including conjuring
    // any affordable interactive disruptor from the virtual out-set — MUST still lose!
    const defPlayer = state.players[ctx.defender];

    // 1. Conjured virtual out-set actions (tested FIRST for fast fail-low refutation!)
    if (state.phase === "ACTION" && defenderVirtualHand > 0) {
      for (let i = 0; i < ctx.interactiveCardNumIds.length; i++) {
        if (ctx.timedOut) return { locked: false, line: [] };
        const cardNumId = ctx.interactiveCardNumIds[i]!;
        if ((remainingCopies[cardNumId] ?? 0) <= 0) continue;

        const card = getCardMech(cardNumId, ctx.format);
        const effCost = computeEffectiveCost(state, ctx.defender, cardNumId, ctx.format);
        if (!canAffordCost(defPlayer, effCost, card.cardType === "EVENT")) continue;

        // Temporarily place this single card in defender's hand and enumerate legal PLAY_CARD actions
        const conjuredState = cloneState(state);
        conjuredState.players[ctx.defender].hand = [cardNumId];
        const allConjuredLegal = getLegalActions(conjuredState, ctx.format);

        for (let a = 0; a < allConjuredLegal.length; a++) {
          const act = allConjuredLegal[a]!;
          if (act.type !== "PLAY_CARD") continue;
          if (ctx.timedOut) return { locked: false, line: [] };

          const next = step(conjuredState, act, ctx.format);
          remainingCopies[cardNumId] = remainingCopies[cardNumId]! - 1;
          const nextPlies = next.phase === "PENDING_AMBUSH" ? pliesLeft : pliesLeft - 1;
          const res = searchBallisticLock(
            next,
            nextPlies,
            defenderVirtualHand - 1,
            remainingCopies,
            ctx,
          );
          remainingCopies[cardNumId] = remainingCopies[cardNumId]! + 1;

          if (ctx.timedOut || !res.locked) {
            return { locked: false, line: [] };
          }
        }
      }
    }

    // 2. Defender's real board / Director / Priority / Pass actions
    const realState = defPlayer.hand.length === 0 ? state : cloneState(state);
    if (realState !== state) {
      realState.players[ctx.defender].hand = [];
    }
    const realLegal = getLegalActions(realState, ctx.format);
    if (realLegal.length === 0) {
      return { locked: false, line: [] };
    }

    const orderedReal =
      realLegal.length > 1
        ? realLegal.slice().sort((a, b) => defenderActionPriority(b) - defenderActionPriority(a))
        : realLegal;

    let longestWinningContinuation: GameAction[] = [];

    for (let i = 0; i < orderedReal.length; i++) {
      if (ctx.timedOut) return { locked: false, line: [] };
      const act = orderedReal[i]!;
      const next = step(realState, act, ctx.format);
      const nextPlies = next.phase === "PENDING_AMBUSH" ? pliesLeft : pliesLeft - 1;
      const res = searchBallisticLock(
        next,
        nextPlies,
        defenderVirtualHand,
        remainingCopies,
        ctx,
      );
      if (ctx.timedOut || !res.locked) {
        return { locked: false, line: [] };
      }
      if (res.line.length >= longestWinningContinuation.length) {
        longestWinningContinuation = [act, ...res.line];
      }
    }

    return { locked: true, line: longestWinningContinuation };
  }
}

/**
 * Sound Paranoid Worst-Case Ballistic Lock Prover (Section 17.2).
 * Proves whether `obs.viewer` has a forced winning line within `maxPlies` against
 * EVERY legally possible opponent hand (using exact `obs.opponentDecklist` when
 * Open Decklists are active, or the full 3-copy format catalog in Hidden List mode).
 * Never returns a false positive on timeout.
 */
export function proveBallisticLock(
  obs: PlayerObservation,
  format: CompiledFormat,
  opts?: BallisticLockOptions,
): BallisticLockResult {
  const maxPlies = opts?.maxPlies ?? 6;
  const maxMs = opts?.maxMs ?? 150;

  if (obs.phase === "GAME_OVER" || obs.winner !== null) {
    return {
      isBallisticLock: obs.winner === obs.viewer,
      winningLine: [],
      nodesSearched: 1,
      timedOut: false,
    };
  }

  if (obs.phase !== "ACTION" && obs.phase !== "PENDING_AMBUSH") {
    return {
      isBallisticLock: false,
      winningLine: [],
      nodesSearched: 0,
      timedOut: false,
    };
  }

  const attacker = obs.viewer;
  const defender = (1 - attacker) as PlayerId;

  // Build base state with empty defender hand (defender conjures from virtual out-set)
  const baseState = determinizeObservation(obs, format, 0xba11157c, {
    emptyOpponentHand: true,
  });

  const { remainingCopies, interactiveCardNumIds } = buildVirtualInteractivePool(obs, format);

  const ctx: ProverContext = {
    attacker,
    defender,
    format,
    interactiveCardNumIds,
    deadlineMs: nowMs() + Math.max(1, maxMs),
    nodesSearched: 0,
    timedOut: false,
  };

  for (let depth = 1; depth <= maxPlies; depth++) {
    const outcome = searchBallisticLock(
      baseState,
      depth,
      obs.opponent.handCount,
      remainingCopies,
      ctx,
    );

    if (ctx.timedOut) {
      return {
        isBallisticLock: false,
        winningLine: [],
        nodesSearched: ctx.nodesSearched,
        timedOut: true,
      };
    }

    if (outcome.locked) {
      return {
        isBallisticLock: true,
        winningLine: outcome.line,
        nodesSearched: ctx.nodesSearched,
        timedOut: false,
      };
    }
  }

  return {
    isBallisticLock: false,
    winningLine: [],
    nodesSearched: ctx.nodesSearched,
    timedOut: false,
  };
}
