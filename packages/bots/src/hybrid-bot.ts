import { ZERO_MARGIN_FORMAT } from "@game/cards";
import {
  getLegalActions,
  nextInt,
  nextUint32,
  seedPrng,
  step,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type PlayerId,
  type PlayerObservation,
  type TargetRef,
} from "@game/engine";
import { proveBallisticLock } from "./ballisticLockProver.js";
import { determinizeObservation } from "./determinize.js";
import { evaluateState } from "./evaluator.js";
import { chooseEpsilonGreedyAction, chooseSetupOrRegroupAction } from "./greedy-bot.js";
import type { BotAgent, BotBudget, BotManifest } from "./types.js";

const FORCED_TERMINAL_BASE = 1000;
const FORCED_THRESHOLD = 900;
const ALPHA_BETA_DEPTH = 4;
const ALPHA_BETA_MAX_NODES = 1800;
const ISMCTS_EXPLORATION_C = 0.5;
const ISMCTS_MAX_ROLLOUT_ROUNDS = 2;
const ISMCTS_MAX_ROLLOUT_PLIES = 12;

function nowMs(): number {
  const perf = (globalThis as unknown as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

function serializeTargets(targets?: readonly TargetRef[]): string {
  if (!targets || targets.length === 0) return "";
  let out = "";
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    if (i > 0) out += ",";
    if (t.kind === "UNIT") out += `U${t.uid}`;
    else if (t.kind === "COLONY") out += `C${t.player}`;
    else out += "R";
  }
  return out;
}

/**
 * Produces a deterministic canonical string key for a GameAction so
 * information-set tree edges match across determinizations.
 */
function actionKey(action: GameAction): string {
  switch (action.type) {
    case "KEEP_HAND":
    case "MULLIGAN":
    case "DEPLOY_DIRECTOR":
    case "CLAIM_PRIORITY":
    case "PASS":
    case "SKIP_AMBUSH":
    case "SKIP_RESOURCE":
      return action.type;
    case "SETUP_RESOURCE":
      return `SR:${action.cardIndices[0]},${action.cardIndices[1]}`;
    case "DISCARD_CARD":
      return `DC:${action.handIndex}`;
    case "REGROUP_RESOURCE":
      return `RR:${action.handIndex}`;
    case "PLAY_CARD":
      return `PC:${action.handIndex}:${serializeTargets(action.targets)}:${action.optionalCostUid ?? ""}`;
    case "ATTACK":
      return `AT:${action.attackerUid}:${action.defender.kind === "COLONY" ? "C" : `U${action.defender.uid}`}:${serializeTargets(action.targets)}:${action.optionalCostUid ?? ""}:${action.takeOptional ? 1 : 0}`;
    case "AMBUSH_ATTACK":
      return `AA:${action.defenderUid}:${serializeTargets(action.targets)}:${action.optionalCostUid ?? ""}:${action.takeOptional ? 1 : 0}`;
    case "ACTIVATE_DIRECTOR":
      return `AD:${serializeTargets(action.targets)}:${action.optionalCostUid ?? ""}`;
  }
}

function tacticalMoveOrder(action: GameAction): number {
  switch (action.type) {
    case "ATTACK":
      return action.defender.kind === "COLONY" ? 10 : 8;
    case "AMBUSH_ATTACK":
      return 9;
    case "PLAY_CARD":
      return 7;
    case "DEPLOY_DIRECTOR":
      return 6;
    case "ACTIVATE_DIRECTOR":
      return 5;
    case "CLAIM_PRIORITY":
      return 2;
    case "PASS":
    case "SKIP_AMBUSH":
      return 1;
    default:
      return 0;
  }
}

interface SearchContext {
  viewer: PlayerId;
  startRound: number;
  format: CompiledFormat;
  nodes: number;
  maxNodes: number;
  deadlineMs: number;
  aborted: boolean;
}

function isRoundBoundary(state: GameState, startRound: number): boolean {
  return (
    state.round > startRound ||
    state.phase === "REGROUP_DISCARD" ||
    state.phase === "REGROUP_RESOURCE"
  );
}

/**
 * 4-ply Alpha-Beta search over the visible board (opponent hand empty)
 * to detect forced current-round lethal lines and forced survival blocks.
 */
function alphaBeta(
  state: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if (ctx.nodes >= ctx.maxNodes || (ctx.nodes & 63) === 0 && nowMs() >= ctx.deadlineMs) {
    if (ctx.nodes >= ctx.maxNodes || nowMs() >= ctx.deadlineMs) {
      ctx.aborted = true;
      return evaluateState(state, ctx.viewer, ctx.format);
    }
  }

  if (state.winner !== null) {
    return state.winner === ctx.viewer
      ? FORCED_TERMINAL_BASE + depth
      : -(FORCED_TERMINAL_BASE + depth);
  }

  if (depth <= 0 || isRoundBoundary(state, ctx.startRound)) {
    return evaluateState(state, ctx.viewer, ctx.format);
  }

  const legal = getLegalActions(state, ctx.format);
  if (legal.length === 0) {
    return evaluateState(state, ctx.viewer, ctx.format);
  }

  // Sort moves for stronger Alpha-Beta cutoffs
  const ordered =
    legal.length > 1
      ? legal.slice().sort((a, b) => tacticalMoveOrder(b) - tacticalMoveOrder(a))
      : legal;

  const isMaximizing = state.activePlayer === ctx.viewer;

  if (isMaximizing) {
    let best = -Infinity;
    for (let i = 0; i < ordered.length; i++) {
      const next = step(state, ordered[i]!, ctx.format);
      // Do not consume depth for immediate Ambush sub-step of the same play
      const nextDepth = next.phase === "PENDING_AMBUSH" ? depth : depth - 1;
      const val = alphaBeta(next, nextDepth, alpha, beta, ctx);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha || ctx.aborted) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (let i = 0; i < ordered.length; i++) {
      const next = step(state, ordered[i]!, ctx.format);
      const nextDepth = next.phase === "PENDING_AMBUSH" ? depth : depth - 1;
      const val = alphaBeta(next, nextDepth, alpha, beta, ctx);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha || ctx.aborted) break;
    }
    return best;
  }
}

interface TacticalPreCheckResult {
  forcedWinAction: GameAction | null;
  survivingActions: GameAction[];
  rootScores: Map<string, number>;
}

/**
 * Step A — Tactical Lethal & Survival Pre-Check.
 * Evaluates root actions on the open board (opponent hand = []) with 4-ply Alpha-Beta.
 */
function runTacticalPreCheck(
  obs: PlayerObservation,
  legalActions: GameAction[],
  format: CompiledFormat,
  seed: number,
  deadlineMs: number,
): TacticalPreCheckResult {
  const openState = determinizeObservation(obs, format, seed, { emptyOpponentHand: true });
  const viewer = obs.viewer;
  const rootScores = new Map<string, number>();

  // 1-ply immediate lethal fast-path
  for (let i = 0; i < legalActions.length; i++) {
    const action = legalActions[i]!;
    const next = step(openState, action, format);
    if (next.winner === viewer) {
      rootScores.set(actionKey(action), FORCED_TERMINAL_BASE + ALPHA_BETA_DEPTH);
      return {
        forcedWinAction: action,
        survivingActions: [action],
        rootScores,
      };
    }
  }

  const ordered = legalActions
    .slice()
    .sort((a, b) => tacticalMoveOrder(b) - tacticalMoveOrder(a));

  const ctx: SearchContext = {
    viewer,
    startRound: obs.round,
    format,
    nodes: 0,
    maxNodes: ALPHA_BETA_MAX_NODES,
    deadlineMs,
    aborted: false,
  };

  let bestWinAction: GameAction | null = null;
  let bestWinScore = -Infinity;
  const surviving: GameAction[] = [];
  let sawForcedLoss = false;

  for (let i = 0; i < ordered.length; i++) {
    const action = ordered[i]!;
    const key = actionKey(action);
    const next = step(openState, action, format);

    const nextDepth =
      next.phase === "PENDING_AMBUSH" ? ALPHA_BETA_DEPTH : ALPHA_BETA_DEPTH - 1;
    const score = alphaBeta(next, nextDepth, -Infinity, Infinity, ctx);
    rootScores.set(key, score);

    if (score >= FORCED_THRESHOLD && score > bestWinScore) {
      bestWinScore = score;
      bestWinAction = action;
      // Exact forced win found; return immediately!
      if (!ctx.aborted) {
        return {
          forcedWinAction: bestWinAction,
          survivingActions: [bestWinAction],
          rootScores,
        };
      }
    }

    if (score <= -FORCED_THRESHOLD) {
      sawForcedLoss = true;
    } else {
      surviving.push(action);
    }

    if (ctx.aborted) {
      // If search timed out mid-root, keep remaining unchecked actions as surviving
      for (let j = i + 1; j < ordered.length; j++) {
        surviving.push(ordered[j]!);
      }
      break;
    }
  }

  if (bestWinAction !== null) {
    return {
      forcedWinAction: bestWinAction,
      survivingActions: [bestWinAction],
      rootScores,
    };
  }

  // If enemy has open-board lethal against some moves, restrict to surviving moves
  const finalCandidates =
    sawForcedLoss && surviving.length > 0 ? surviving : legalActions;

  return {
    forcedWinAction: null,
    survivingActions: finalCandidates,
    rootScores,
  };
}

interface IsmctsNode {
  visits: number;
  totalReward: number;
  availCount: number;
  children: Map<string, IsmctsNode>;
}

function createIsmctsNode(): IsmctsNode {
  return {
    visits: 0,
    totalReward: 0,
    availCount: 0,
    children: new Map<string, IsmctsNode>(),
  };
}

/**
 * Tier 3 Reference Bot: Hybrid Tactical Alpha-Beta + Aspect-Aware Determinized
 * Single-Observer ISMCTS with 2-round truncated ε-greedy rollouts (Section 17.1).
 */
export class HybridIsmctsBot implements BotAgent {
  readonly manifest: BotManifest;

  constructor(supportedFormatHashes: string[] = [ZERO_MARGIN_FORMAT.formatHash]) {
    this.manifest = {
      id: "hybrid-ismcts-v1",
      name: "HybridIsmctsBot",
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
      throw new Error("HybridIsmctsBot received empty legalActions");
    }
    if (legalActions.length === 1) {
      return legalActions[0]!;
    }

    const startTime = nowMs();
    const hardDeadline = startTime + Math.max(1, budget.maxMs);

    // Handle setup/regroup/discard phases directly with fast curve-aware heuristic
    if (obs.phase !== "ACTION" && obs.phase !== "PENDING_AMBUSH") {
      const detState = determinizeObservation(obs, format, budget.seed);
      const picked = chooseSetupOrRegroupAction(detState, legalActions, format);
      return picked ?? legalActions[0]!;
    }

    // Step A-1: Sound Ballistic Lock Prover (bounded budget slice, maxPlies: 6)
    if (obs.phase === "ACTION") {
      const oppColony = format.cardsByNumId[obs.opponent.colonyCardNumId];
      const oppColonyHp =
        (oppColony && oppColony.cardType === "COLONY" ? oppColony.hp : 30) -
        obs.opponent.colonyDamage;
      let boardAtk = 0;
      for (const u of obs.self.surface) {
        const m = format.cardsByNumId[u.cardNumId];
        boardAtk +=
          (m && (m.cardType === "UNIT" || m.cardType === "DIRECTOR") ? m.atk : 0) +
          u.plusOneCounters +
          u.tempAtkMod;
      }
      for (const u of obs.self.orbital) {
        const m = format.cardsByNumId[u.cardNumId];
        boardAtk +=
          (m && (m.cardType === "UNIT" || m.cardType === "DIRECTOR") ? m.atk : 0) +
          u.plusOneCounters +
          u.tempAtkMod;
      }

      if (oppColonyHp <= 12 || oppColonyHp <= boardAtk * 2 + 4) {
        const lockBudgetMs = Math.max(5, Math.min(120, Math.floor(budget.maxMs * 0.25)));
        const lockResult = proveBallisticLock(obs, format, {
          maxPlies: 6,
          maxMs: lockBudgetMs,
        });
        if (lockResult.isBallisticLock && lockResult.winningLine.length > 0) {
          const lockKey = actionKey(lockResult.winningLine[0]!);
          const matched = legalActions.find((a) => actionKey(a) === lockKey);
          if (matched) {
            return matched;
          }
          return lockResult.winningLine[0]!;
        }
      }
    }

    // Step A-2: Tactical Lethal & Survival Pre-Check (4-ply Alpha-Beta on open board)
    const remainingForPreCheck = Math.max(4, Math.min(budget.maxMs * 0.25, 35, hardDeadline - nowMs()));
    const preCheckDeadline = nowMs() + remainingForPreCheck;
    const preCheck = runTacticalPreCheck(
      obs,
      legalActions,
      format,
      budget.seed,
      preCheckDeadline,
    );

    if (preCheck.forcedWinAction !== null) {
      return preCheck.forcedWinAction;
    }

    const candidateActions = preCheck.survivingActions.slice().sort((a, b) => {
      const sa = preCheck.rootScores.get(actionKey(a)) ?? -Infinity;
      const sb = preCheck.rootScores.get(actionKey(b)) ?? -Infinity;
      return sb - sa;
    });
    if (candidateActions.length === 1) {
      return candidateActions[0]!;
    }

    // Step B & C: Single-Observer ISMCTS with Aspect-Aware Determinization & Truncated Rollouts
    const root = createIsmctsNode();
    const masterRng = seedPrng(budget.seed ^ 0x51f15e53);
    const maxRound = obs.round + ISMCTS_MAX_ROLLOUT_ROUNDS;
    const maxIters = Math.max(1, budget.maxIterations);

    for (let iter = 0; iter < maxIters; iter++) {
      if (iter > 0 && nowMs() >= hardDeadline) {
        break;
      }

      const iterSeed = nextUint32(masterRng);
      let state = determinizeObservation(obs, format, iterSeed);
      const iterRng = seedPrng(iterSeed ^ 0x9e3779b9);

      const path: Array<{ node: IsmctsNode; actingPlayer: PlayerId }> = [];
      let node = root;

      // 1. Selection & Expansion within the information-set tree
      while (state.phase !== "GAME_OVER" && state.round <= maxRound) {
        const legal = node === root ? candidateActions : getLegalActions(state, format);
        if (legal.length === 0) break;

        // Collect untried legal actions
        const untried: GameAction[] = [];
        for (let i = 0; i < legal.length; i++) {
          const act = legal[i]!;
          if (!node.children.has(actionKey(act))) {
            untried.push(act);
          }
        }

        const actingPlayer = state.activePlayer;

        if (untried.length > 0) {
          // At root, expand in Step A tactical priority order; deeper in tree, sample uniformly
          const chosen =
            node === root ? untried[0]! : untried[nextInt(iterRng, untried.length)]!;
          const key = actionKey(chosen);
          const child = createIsmctsNode();
          child.availCount = 1;
          node.children.set(key, child);

          state = step(state, chosen, format);
          path.push({ node: child, actingPlayer });
          break;
        }

        // All legal actions in this determinization have been expanded: select via UCB1 with N_avail
        let bestAction = legal[0]!;
        let bestChild = node.children.get(actionKey(bestAction))!;
        let bestUcb = -Infinity;

        for (let i = 0; i < legal.length; i++) {
          const act = legal[i]!;
          const child = node.children.get(actionKey(act))!;
          child.availCount += 1;

          const mean = child.visits > 0 ? child.totalReward / child.visits : 0;
          const explore =
            child.visits > 0
              ? ISMCTS_EXPLORATION_C * Math.sqrt(Math.log(child.availCount) / child.visits)
              : 10;
          const ucb = mean + explore;
          if (ucb > bestUcb) {
            bestUcb = ucb;
            bestAction = act;
            bestChild = child;
          }
        }

        state = step(state, bestAction, format);
        path.push({ node: bestChild, actingPlayer });
        node = bestChild;
      }

      // 2. Truncated Rollout (at most 2 full rounds, capped at ISMCTS_MAX_ROLLOUT_PLIES)
      let rolloutPlies = 0;
      while (
        state.phase !== "GAME_OVER" &&
        state.round <= maxRound &&
        rolloutPlies < ISMCTS_MAX_ROLLOUT_PLIES
      ) {
        const legal = getLegalActions(state, format);
        if (legal.length === 0) break;
        const rolloutAction = chooseEpsilonGreedyAction(state, legal, format, iterRng, 0.15);
        state = step(state, rolloutAction, format);
        rolloutPlies++;
      }

      // 3. Leaf Evaluation & Backpropagation
      const rewardP0 = evaluateState(state, 0, format);
      root.visits += 1;
      for (let i = 0; i < path.length; i++) {
        const entry = path[i]!;
        entry.node.visits += 1;
        entry.node.totalReward += entry.actingPlayer === 0 ? rewardP0 : -rewardP0;
      }
    }

    // Select robust child (highest visits, tie-break by mean reward, then Step A score)
    let bestAction = candidateActions[0]!;
    let bestVisits = -1;
    let bestMean = -Infinity;
    let bestPreScore = -Infinity;

    for (let i = 0; i < candidateActions.length; i++) {
      const action = candidateActions[i]!;
      const key = actionKey(action);
      const child = root.children.get(key);
      const visits = child ? child.visits : 0;
      const mean = child && child.visits > 0 ? child.totalReward / child.visits : -Infinity;
      const preScore = preCheck.rootScores.get(key) ?? -Infinity;

      if (
        visits > bestVisits ||
        (visits === bestVisits && mean > bestMean) ||
        (visits === bestVisits && mean === bestMean && preScore > bestPreScore)
      ) {
        bestVisits = visits;
        bestMean = mean;
        bestPreScore = preScore;
        bestAction = action;
      }
    }

    return bestAction;
  }
}
