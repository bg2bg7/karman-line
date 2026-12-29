import {
  createMatch,
  getLegalActions,
  hashGameState,
  redactStateForPlayer,
  step,
  type CompiledFormat,
  type GameAction,
  type MatchDeckConfig,
  type MatchReplay,
  type PlayerId,
} from "@game/engine";
import type { BotAgent, BotBudget } from "./types.js";

export interface GauntletDeckSpec {
  id: string;
  name: string;
  colonyId: string;
  directorId: string;
  mainDeck: string[];
}

export interface GauntletOptions {
  botA: BotAgent;
  botB: BotAgent;
  format: CompiledFormat;
  decks: readonly GauntletDeckSpec[];
  seeds: readonly number[];
  budgetA?: Omit<BotBudget, "seed">;
  budgetB?: Omit<BotBudget, "seed">;
  maxRounds?: number;
  maxActions?: number;
  collectReplays?: boolean;
}

export interface WilsonCI {
  lower: number;
  upper: number;
}

export interface GauntletAnomaly {
  seed: number;
  swapped: boolean;
  reason: string;
  replay: MatchReplay;
}

export interface GauntletMatchResult {
  seed: number;
  swapped: boolean;
  deck0Id: string;
  deck1Id: string;
  winner: "A" | "B" | "ANOMALY";
  rounds: number;
  actions: number;
}

export interface GauntletReport {
  botAId: string;
  botBId: string;
  totalGames: number;
  winsA: number;
  winsB: number;
  anomaliesCount: number;
  winRateA: number;
  winRateB: number;
  wilson95A: WilsonCI;
  wilson95B: WilsonCI;
  avgLatencyMsA: number;
  avgLatencyMsB: number;
  matches: GauntletMatchResult[];
  anomalies: GauntletAnomaly[];
  replays?: MatchReplay[];
}

function nowMs(): number {
  const perf = (globalThis as unknown as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

/**
 * Computes the Wilson score confidence interval (default 95%, z = 1.959964).
 */
export function wilsonConfidenceInterval(
  wins: number,
  total: number,
  z = 1.959963984540054,
): WilsonCI {
  if (total <= 0) {
    return { lower: 0, upper: 1 };
  }
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
  };
}

function toMatchDeckConfig(deck: GauntletDeckSpec, bot: BotAgent): MatchDeckConfig {
  return {
    name: deck.name,
    isBot: true,
    botId: bot.manifest.id,
    colonyId: deck.colonyId,
    directorId: deck.directorId,
    mainDeck: deck.mainDeck.slice(),
  };
}

/**
 * Executes a paired-seed gauntlet between botA and botB.
 * On every seed, plays two games with Player 0 and Player 1 swapped (using identical
 * deck slots and RNG seed) to cancel first-player and opening-draw variance.
 */
export function runGauntlet(options: GauntletOptions): GauntletReport {
  const {
    botA,
    botB,
    format,
    decks,
    seeds,
    budgetA = { maxIterations: 48, maxMs: 50 },
    budgetB = { maxIterations: 48, maxMs: 50 },
    maxRounds = 100,
    maxActions = 1000,
    collectReplays = false,
  } = options;

  if (decks.length === 0) {
    throw new Error("runGauntlet requires at least one deck");
  }

  let winsA = 0;
  let winsB = 0;
  let totalTimeMsA = 0;
  let totalCallsA = 0;
  let totalTimeMsB = 0;
  let totalCallsB = 0;

  const matches: GauntletMatchResult[] = [];
  const anomalies: GauntletAnomaly[] = [];
  const replays: MatchReplay[] = [];

  for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
    const seed = seeds[sIdx]!;
    const deck0 = decks[sIdx % decks.length]!;
    const deck1 = decks[(sIdx + 1) % decks.length]!;

    for (const swapped of [false, true]) {
      const bot0 = swapped ? botB : botA;
      const bot1 = swapped ? botA : botB;
      const budget0 = swapped ? budgetB : budgetA;
      const budget1 = swapped ? budgetA : budgetB;

      const playerConfigs: [MatchDeckConfig, MatchDeckConfig] = [
        toMatchDeckConfig(deck0, bot0),
        toMatchDeckConfig(deck1, bot1),
      ];

      let state = createMatch(format, { seed, players: playerConfigs });
      const recordedActions: GameAction[] = [];
      let anomalyReason: string | null = null;

      try {
        while (state.phase !== "GAME_OVER") {
          if (state.round > maxRounds) {
            anomalyReason = `Exceeded maxRounds (${maxRounds})`;
            break;
          }
          if (recordedActions.length >= maxActions) {
            anomalyReason = `Exceeded maxActions (${maxActions})`;
            break;
          }

          const active: PlayerId = state.activePlayer;
          const obs = redactStateForPlayer(state, active);
          const legalActions = getLegalActions(state, format);
          if (legalActions.length === 0) {
            anomalyReason = `Deadlock: 0 legal actions in phase ${state.phase}`;
            break;
          }

          const isPlayer0 = active === 0;
          const activeBot = isPlayer0 ? bot0 : bot1;
          const activeBudgetBase = isPlayer0 ? budget0 : budget1;
          const isBotA = (isPlayer0 && !swapped) || (!isPlayer0 && swapped);

          const actionSeed = ((seed * 2654435761) ^ (state.ply * 2246822519) ^ (active + 1)) >>> 0;
          const t0 = nowMs();
          const chosen = activeBot.chooseAction(
            obs,
            legalActions,
            {
              maxIterations: activeBudgetBase.maxIterations,
              maxMs: activeBudgetBase.maxMs,
              seed: actionSeed,
            },
            format,
          );
          const dt = nowMs() - t0;

          if (isBotA) {
            totalTimeMsA += dt;
            totalCallsA += 1;
          } else {
            totalTimeMsB += dt;
            totalCallsB += 1;
          }

          recordedActions.push(chosen);
          state = step(state, chosen, format);
        }
      } catch (err) {
        anomalyReason = err instanceof Error ? err.message : String(err);
      }

      if (anomalyReason !== null || state.winner === null) {
        const reason = anomalyReason ?? "Match ended without winner";
        const replay: MatchReplay = {
          v: 1,
          engineSemver: format.engineSemver,
          formatId: format.formatId,
          formatHash: format.formatHash,
          seed,
          players: playerConfigs,
          actions: recordedActions,
          terminalStateHash: hashGameState(state),
        };
        anomalies.push({ seed, swapped, reason, replay });
        matches.push({
          seed,
          swapped,
          deck0Id: deck0.id,
          deck1Id: deck1.id,
          winner: "ANOMALY",
          rounds: state.round,
          actions: recordedActions.length,
        });
      } else {
        const winnerIsA = (state.winner === 0 && !swapped) || (state.winner === 1 && swapped);
        if (winnerIsA) {
          winsA += 1;
        } else {
          winsB += 1;
        }
        matches.push({
          seed,
          swapped,
          deck0Id: deck0.id,
          deck1Id: deck1.id,
          winner: winnerIsA ? "A" : "B",
          rounds: state.round,
          actions: recordedActions.length,
        });
        if (collectReplays) {
          replays.push({
            v: 1,
            engineSemver: format.engineSemver,
            formatId: format.formatId,
            formatHash: format.formatHash,
            seed,
            openDecklists: state.openDecklists,
            players: playerConfigs,
            actions: recordedActions,
            terminalStateHash: hashGameState(state),
          });
        }
      }
    }
  }

  const completedGames = winsA + winsB;
  const totalGames = matches.length;

  return {
    botAId: botA.manifest.id,
    botBId: botB.manifest.id,
    totalGames,
    winsA,
    winsB,
    anomaliesCount: anomalies.length,
    winRateA: completedGames > 0 ? winsA / completedGames : 0,
    winRateB: completedGames > 0 ? winsB / completedGames : 0,
    wilson95A: wilsonConfidenceInterval(winsA, completedGames),
    wilson95B: wilsonConfidenceInterval(winsB, completedGames),
    avgLatencyMsA: totalCallsA > 0 ? totalTimeMsA / totalCallsA : 0,
    avgLatencyMsB: totalCallsB > 0 ? totalTimeMsB / totalCallsB : 0,
    matches,
    anomalies,
    ...(collectReplays ? { replays } : {}),
  };
}
