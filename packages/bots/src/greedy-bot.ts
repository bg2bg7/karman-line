import { ZERO_MARGIN_FORMAT } from "@game/cards";
import {
  computeEffectiveCost,
  getCardMech,
  nextInt,
  nextUint32,
  step,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type RngState,
  type PlayerObservation,
} from "@game/engine";
import { determinizeObservation } from "./determinize.js";
import { evaluateState } from "./evaluator.js";
import type { BotAgent, BotBudget, BotManifest } from "./types.js";

/**
 * Computes how desirable it is to turn a card in hand into a resource
 * (or discard it). Higher score = more desirable to resource/discard.
 */
function cardResourceDesirability(
  state: GameState,
  cardNumId: number,
  format: CompiledFormat,
): number {
  const active = state.activePlayer;
  const player = state.players[active];
  const card = getCardMech(cardNumId, format);
  const effCost = computeEffectiveCost(state, active, cardNumId, format);

  if (state.phase === "SETUP_RESOURCES") {
    let score = effCost * 2.0;
    // Strongly prefer keeping turn-1 / turn-2 units (cost <= 2)
    if (card.cardType === "UNIT" && effCost <= 2) {
      score -= 5.0;
    } else if (card.cardType === "UNIT" && effCost === 3) {
      score -= 2.0;
    } else if (card.cardType === "EVENT" && effCost >= 3) {
      score += 1.5;
    }
    return score;
  }

  // In Regroup or Discard: pitch cards we cannot play soon, but keep on-curve threats over low-impact filler
  const nextResources = player.totalResources + 1;
  if (effCost > nextResources + 2) {
    return effCost * 2.0 + 3.0;
  }
  if (effCost > nextResources) {
    return effCost * 1.4 + 1.0;
  }
  // Playable next turn: prefer keeping impactful on-curve units over excess cheap filler in mid/late game
  let score = Math.max(0, nextResources - effCost) * 0.55;
  if (card.cardType === "UNIT") {
    score -= 1.5;
  }
  return score;
}

/**
 * Fast, curve-aware heuristic for setup, regroup, and discard phases.
 * Returns null for ACTION and PENDING_AMBUSH phases.
 */
export function chooseSetupOrRegroupAction(
  state: GameState,
  legalActions: GameAction[],
  format: CompiledFormat,
): GameAction | null {
  const active = state.activePlayer;
  const player = state.players[active];

  switch (state.phase) {
    case "SETUP_MULLIGAN": {
      // Lightweight curve heuristic: keep low-cost units/answers (<= 3), toss clunky late-game cards (>= 5, or >= 4 if lacking early plays)
      let earlyUnits = 0;
      const effCosts: number[] = [];
      for (let i = 0; i < player.hand.length; i++) {
        const cardNumId = player.hand[i]!;
        const card = getCardMech(cardNumId, format);
        const effCost = computeEffectiveCost(state, active, cardNumId, format);
        effCosts.push(effCost);
        if (effCost <= 2 && card.cardType === "UNIT") earlyUnits++;
      }

      const tossIndices: number[] = [];
      for (let i = 0; i < player.hand.length; i++) {
        const card = getCardMech(player.hand[i]!, format);
        const effCost = effCosts[i]!;
        const isHighCost = effCost >= 5 || (earlyUnits === 0 && effCost >= 4);
        const isClunkyEvent = earlyUnits === 0 && card.cardType === "EVENT" && effCost >= 3;
        if (isHighCost || isClunkyEvent) {
          tossIndices.push(i);
        }
      }

      if (tossIndices.length === 0) {
        return { type: "KEEP_HAND" };
      }
      return { type: "MULLIGAN", cardIndices: tossIndices };
    }

    case "SETUP_RESOURCES": {
      const scores = new Float64Array(player.hand.length);
      for (let i = 0; i < player.hand.length; i++) {
        scores[i] = cardResourceDesirability(state, player.hand[i]!, format);
      }

      let bestAction = legalActions[0]!;
      let bestScore = -Infinity;
      for (let k = 0; k < legalActions.length; k++) {
        const act = legalActions[k]!;
        if (act.type !== "SETUP_RESOURCE") continue;
        const [i, j] = act.cardIndices;
        const pairScore = (scores[i] ?? 0) + (scores[j] ?? 0);
        if (pairScore > bestScore) {
          bestScore = pairScore;
          bestAction = act;
        }
      }
      return bestAction;
    }

    case "REGROUP_RESOURCE": {
      // Resource reliably up to 7 resources; above 7 only resource expensive excess cards
      const shouldResource =
        player.hand.length > 0 &&
        (player.totalResources < 7 ||
          (player.totalResources < 9 && player.hand.length >= 4));

      if (!shouldResource) {
        for (let i = 0; i < legalActions.length; i++) {
          if (legalActions[i]!.type === "SKIP_RESOURCE") return legalActions[i]!;
        }
      }

      let bestAction: GameAction | null = null;
      let bestScore = -Infinity;
      for (let k = 0; k < legalActions.length; k++) {
        const act = legalActions[k]!;
        if (act.type !== "REGROUP_RESOURCE") continue;
        const cardNumId = player.hand[act.handIndex]!;
        const s = cardResourceDesirability(state, cardNumId, format);
        if (s > bestScore) {
          bestScore = s;
          bestAction = act;
        }
      }
      return bestAction ?? legalActions[0]!;
    }

    case "PENDING_DISCARD":
    case "REGROUP_DISCARD": {
      let bestAction = legalActions[0]!;
      let bestScore = -Infinity;
      for (let k = 0; k < legalActions.length; k++) {
        const act = legalActions[k]!;
        if (act.type !== "DISCARD_CARD") continue;
        const cardNumId = player.hand[act.handIndex]!;
        const s = cardResourceDesirability(state, cardNumId, format);
        if (s > bestScore) {
          bestScore = s;
          bestAction = act;
        }
      }
      return bestAction;
    }

    default:
      return null;
  }
}

/**
 * Priority rank for action ordering when sub-sampling very wide action lists in rollouts.
 */
function rolloutActionPriority(action: GameAction): number {
  switch (action.type) {
    case "ATTACK":
      return action.defender.kind === "COLONY" ? 5 : 4;
    case "AMBUSH_ATTACK":
      return 4;
    case "DEPLOY_DIRECTOR":
      return 4;
    case "PLAY_CARD":
      return 3;
    case "ACTIVATE_DIRECTOR":
      return 2;
    case "CLAIM_PRIORITY":
      return 1;
    default:
      return 0;
  }
}

/**
 * Fast ε-greedy rollout policy used inside ISMCTS simulations.
 * With probability `epsilon`, picks a uniformly random legal action;
 * otherwise evaluates candidate 1-ply outcomes using `evaluateState`.
 */
export function chooseEpsilonGreedyAction(
  state: GameState,
  legalActions: GameAction[],
  format: CompiledFormat,
  rng: RngState,
  epsilon = 0.15,
): GameAction {
  if (legalActions.length === 0) {
    throw new Error("chooseEpsilonGreedyAction received empty legalActions");
  }
  if (legalActions.length === 1) {
    return legalActions[0]!;
  }

  // Fast heuristic for setup/regroup/discard phases
  const setupOrRegroup = chooseSetupOrRegroupAction(state, legalActions, format);
  if (setupOrRegroup !== null) {
    return setupOrRegroup;
  }

  // ε-exploration
  if (epsilon > 0 && nextUint32(rng) / 0x100000000 < epsilon) {
    return legalActions[nextInt(rng, legalActions.length)]!;
  }

  const active = state.activePlayer;

  // Cap 1-ply evaluation width in rollouts if branching factor is unusually high
  let candidates = legalActions;
  if (legalActions.length > 14) {
    const sorted = legalActions.slice().sort(
      (a, b) => rolloutActionPriority(b) - rolloutActionPriority(a),
    );
    candidates = sorted.slice(0, 14);
  }

  let bestAction = candidates[0]!;
  let bestScore = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const action = candidates[i]!;
    const next = step(state, action, format);
    if (next.winner === active) {
      return action;
    }
    const score = evaluateState(next, active, format);
    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}

/**
 * Tier 2 Reference Bot: Determinizes observation once and selects the action
 * maximizing 1-ply `evaluateState(step(detState, action), viewer, format)`.
 */
export class GreedyHeuristicBot implements BotAgent {
  readonly manifest: BotManifest;

  constructor(supportedFormatHashes: string[] = [ZERO_MARGIN_FORMAT.formatHash]) {
    this.manifest = {
      id: "greedy-v1",
      name: "GreedyHeuristicBot",
      engineRange: ">=0.1.0 <0.2.0",
      supportedFormatHashes: supportedFormatHashes.slice(),
    };
  }

  chooseAction(
    obs: PlayerObservation,
    legalActions: GameAction[],
    budget: BotBudget,
    format: CompiledFormat,
  ): GameAction {
    if (legalActions.length === 0) {
      throw new Error("GreedyHeuristicBot received empty legalActions");
    }
    if (legalActions.length === 1) {
      return legalActions[0]!;
    }

    const detState = determinizeObservation(obs, format, budget.seed);

    const setupOrRegroup = chooseSetupOrRegroupAction(detState, legalActions, format);
    if (setupOrRegroup !== null) {
      return setupOrRegroup;
    }

    const viewer = obs.viewer;
    let bestAction = legalActions[0]!;
    let bestScore = -Infinity;

    for (let i = 0; i < legalActions.length; i++) {
      const action = legalActions[i]!;
      const next = step(detState, action, format);
      if (next.winner === viewer) {
        return action;
      }
      const score = evaluateState(next, viewer, format);
      if (score > bestScore) {
        bestScore = score;
        bestAction = action;
      }
    }

    return bestAction;
  }
}
