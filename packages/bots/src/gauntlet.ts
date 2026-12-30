import {
  createMatch,
  findUnitByUid,
  getCardMech,
  getColonyMaxHp,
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

export type DeckPairingMode = "cycle" | "all-pairs" | "all-pairs-with-mirrors";

export interface GauntletOptions {
  botA: BotAgent;
  botB: BotAgent;
  format: CompiledFormat;
  decks: readonly GauntletDeckSpec[];
  seeds: readonly number[];
  deckPairing?: DeckPairingMode;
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
  deck0Id: string;
  deck1Id: string;
  reason: string;
  replay: MatchReplay;
}

export type LethalSource =
  | "SURFACE_ATTACK"
  | "ORBITAL_ATTACK"
  | "AMBUSH_ATTACK"
  | "PLAY_CARD"
  | "DIRECTOR_ABILITY"
  | "FATIGUE_OR_REGROUP"
  | "OTHER";

export interface GauntletMatchTelemetry {
  winnerSlot: PlayerId | null;
  winnerDeckId: string | null;
  loserDeckId: string | null;
  winnerColonyHp: number;
  loserColonyHp: number;
  winnerMinColonyHp: number;
  winnerMaxHpDeficit: number;
  lethalSource: LethalSource;
  lethalCardId: string | null;
  mulliganed: [boolean, boolean];
  mulliganCount: [number, number];
  directorDeployedRound: [number | null, number | null];
  directorActivations: [number, number];
  priorityClaims: [number, number];
  deltaVCellUsed: [boolean, boolean];
  finalResources: [number, number];
  cardsPlayed: [number, number];
  surfaceUnitsPlayed: [number, number];
  orbitalUnitsPlayed: [number, number];
  eventsPlayed: [number, number];
  attacksOnColony: [number, number];
  attacksOnUnits: [number, number];
  regroupResourcesSkipped: [number, number];
  deckedOut: [boolean, boolean];
  finalHandSize: [number, number];
  finalDeckSize: [number, number];
}

export interface GauntletMatchResult {
  seed: number;
  swapped: boolean;
  deck0Id: string;
  deck1Id: string;
  winner: "A" | "B" | "ANOMALY";
  rounds: number;
  actions: number;
  telemetry?: GauntletMatchTelemetry;
}

export interface DistributionStats {
  min: number;
  median: number;
  mean: number;
  p90: number;
  max: number;
}

export interface DeckTelemetryStats {
  deckId: string;
  deckName: string;
  games: number;
  wins: number;
  winRate: number;
  wilson95: WilsonCI;
  firstPlayerGames: number;
  firstPlayerWins: number;
  firstPlayerWinRate: number;
  secondPlayerGames: number;
  secondPlayerWins: number;
  secondPlayerWinRate: number;
  avgRounds: number;
  avgWinColonyHp: number;
  directorDeployRate: number;
  avgDirectorDeployRound: number | null;
}

export interface DeckMatchupStats {
  deckAId: string;
  deckBId: string;
  games: number;
  winsDeckA: number;
  winsDeckB: number;
  winRateDeckA: number;
  wilson95DeckA: WilsonCI;
  avgRounds: number;
}

export interface CardTelemetryStats {
  cardId: string;
  timesPlayed: number;
  gamesPlayedIn: number;
  winsWhenPlayed: number;
  winRateWhenPlayed: number;
  timesResourced: number;
  timesMulliganed: number;
  timesInOpeningHand: number;
  winsWhenInOpeningHand: number;
  winRateWhenInOpeningHand: number;
  lethalBlows: number;
}

export interface NotableGameSummary {
  label: string;
  seed: number;
  deck0Id: string;
  deck1Id: string;
  winnerDeckId: string | null;
  winnerSlot: PlayerId | null;
  rounds: number;
  actions: number;
  winnerColonyHp: number;
  winnerMinColonyHp: number;
  winnerMaxHpDeficit: number;
  lethalSource: LethalSource;
  lethalCardId: string | null;
}

export interface GauntletTelemetrySummary {
  completedGames: number;
  firstPlayerWins: number;
  secondPlayerWins: number;
  firstPlayerWinRate: number;
  firstPlayerWilson95: WilsonCI;
  rounds: DistributionStats;
  actions: DistributionStats;
  avgWinnerColonyHp: number;
  closeGames: number;
  nailBiters: number;
  blowouts: number;
  comebackWins: number;
  lethalSources: Record<LethalSource, number>;
  mulliganRate: number;
  avgMulliganCards: number;
  directorDeployRate: number;
  avgDirectorDeployRound: number | null;
  winRateWhenDirectorDeployed: number;
  winRateWhenDirectorNotDeployed: number;
  avgDirectorActivationsPerGame: number;
  avgPriorityClaimsPerGame: number;
  deltaVCellUsageRate: number;
  avgFinalResources: number;
  avgWinnerFinalResources: number;
  avgLoserFinalResources: number;
  regroupResourceSkipRate: number;
  deckedOutGames: number;
  arena: {
    surfaceUnitsPlayed: number;
    orbitalUnitsPlayed: number;
    eventsPlayed: number;
    attacksOnColony: number;
    attacksOnUnits: number;
  };
  deckStats: DeckTelemetryStats[];
  deckMatchups: DeckMatchupStats[];
  cardStats: CardTelemetryStats[];
  notableGames: {
    fastest: NotableGameSummary | null;
    longest: NotableGameSummary | null;
    closest: NotableGameSummary | null;
    biggestComeback: NotableGameSummary | null;
  };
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
  telemetry: GauntletTelemetrySummary;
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

function computeDistribution(values: number[]): DistributionStats {
  if (values.length === 0) {
    return { min: 0, median: 0, mean: 0, p90: 0, max: 0 };
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const p90Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9));
  return {
    min: sorted[0]!,
    median,
    mean: sum / sorted.length,
    p90: sorted[p90Idx]!,
    max: sorted[sorted.length - 1]!,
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

interface ScheduledGame {
  seed: number;
  deck0: GauntletDeckSpec;
  deck1: GauntletDeckSpec;
  swapped: boolean;
}

function buildSchedule(
  decks: readonly GauntletDeckSpec[],
  seeds: readonly number[],
  deckPairing: DeckPairingMode,
  sameBot: boolean,
): ScheduledGame[] {
  const schedule: ScheduledGame[] = [];

  if (deckPairing === "cycle") {
    for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
      const seed = seeds[sIdx]!;
      const deck0 = decks[sIdx % decks.length]!;
      const deck1 = decks[(sIdx + 1) % decks.length]!;
      schedule.push({ seed, deck0, deck1, swapped: false });
      schedule.push({ seed, deck0, deck1, swapped: true });
    }
    return schedule;
  }

  const includeMirrors = deckPairing === "all-pairs-with-mirrors";
  for (let i = 0; i < decks.length; i++) {
    for (let j = 0; j < decks.length; j++) {
      if (!includeMirrors && i === j) continue;
      const deck0 = decks[i]!;
      const deck1 = decks[j]!;
      for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
        const seed = seeds[sIdx]!;
        schedule.push({ seed, deck0, deck1, swapped: false });
        if (!sameBot) {
          schedule.push({ seed, deck0, deck1, swapped: true });
        }
      }
    }
  }
  return schedule;
}

interface MutableCardAccum {
  timesPlayed: number;
  gamesPlayedIn: number;
  winsWhenPlayed: number;
  timesResourced: number;
  timesMulliganed: number;
  timesInOpeningHand: number;
  winsWhenInOpeningHand: number;
  lethalBlows: number;
}

function getOrCreateCardAccum(
  map: Map<string, MutableCardAccum>,
  cardId: string,
): MutableCardAccum {
  let acc = map.get(cardId);
  if (!acc) {
    acc = {
      timesPlayed: 0,
      gamesPlayedIn: 0,
      winsWhenPlayed: 0,
      timesResourced: 0,
      timesMulliganed: 0,
      timesInOpeningHand: 0,
      winsWhenInOpeningHand: 0,
      lethalBlows: 0,
    };
    map.set(cardId, acc);
  }
  return acc;
}

/**
 * Executes a paired-seed gauntlet between botA and botB.
 * On every seed (in "cycle" mode), plays two games with Player 0 and Player 1 swapped (using
 * identical deck slots and RNG seed) to cancel first-player and opening-draw variance.
 * In "all-pairs" / "all-pairs-with-mirrors" modes, plays every ordered deck pair across all seeds.
 */
export function runGauntlet(options: GauntletOptions): GauntletReport {
  const {
    botA,
    botB,
    format,
    decks,
    seeds,
    deckPairing = "cycle",
    budgetA = { maxIterations: 48, maxMs: 50 },
    budgetB = { maxIterations: 48, maxMs: 50 },
    maxRounds = 100,
    maxActions = 1000,
    collectReplays = false,
  } = options;

  if (decks.length === 0) {
    throw new Error("runGauntlet requires at least one deck");
  }

  const sameBot = botA.manifest.id === botB.manifest.id;
  const schedule = buildSchedule(decks, seeds, deckPairing, sameBot);

  let winsA = 0;
  let winsB = 0;
  let totalTimeMsA = 0;
  let totalCallsA = 0;
  let totalTimeMsB = 0;
  let totalCallsB = 0;

  const matches: GauntletMatchResult[] = [];
  const anomalies: GauntletAnomaly[] = [];
  const replays: MatchReplay[] = [];

  const cardAccumMap = new Map<string, MutableCardAccum>();
  const deckNameById = new Map<string, string>(decks.map((d) => [d.id, d.name]));

  // Aggregate accumulators for completed games
  let firstPlayerWins = 0;
  let secondPlayerWins = 0;
  const completedRounds: number[] = [];
  const completedActions: number[] = [];
  let sumWinnerColonyHp = 0;
  let closeGames = 0;
  let nailBiters = 0;
  let blowouts = 0;
  let comebackWins = 0;
  const lethalSources: Record<LethalSource, number> = {
    SURFACE_ATTACK: 0,
    ORBITAL_ATTACK: 0,
    AMBUSH_ATTACK: 0,
    PLAY_CARD: 0,
    DIRECTOR_ABILITY: 0,
    FATIGUE_OR_REGROUP: 0,
    OTHER: 0,
  };
  let mulliganPlayerGames = 0;
  let totalMulliganCards = 0;
  let directorDeployedPlayerGames = 0;
  let directorDeployedWins = 0;
  let directorNotDeployedPlayerGames = 0;
  let directorNotDeployedWins = 0;
  let sumDirectorDeployRound = 0;
  let totalDirectorActivations = 0;
  let totalPriorityClaims = 0;
  let p1DeltaVUsedCount = 0;
  let sumFinalResources = 0;
  let sumWinnerFinalResources = 0;
  let sumLoserFinalResources = 0;
  let totalRegroupResourceDecisions = 0;
  let totalRegroupResourceSkips = 0;
  let deckedOutGames = 0;
  let totalSurfaceUnits = 0;
  let totalOrbitalUnits = 0;
  let totalEvents = 0;
  let totalAttacksOnColony = 0;
  let totalAttacksOnUnits = 0;

  let fastestGame: NotableGameSummary | null = null;
  let longestGame: NotableGameSummary | null = null;
  let closestGame: NotableGameSummary | null = null;
  let biggestComeback: NotableGameSummary | null = null;

  for (const item of schedule) {
    const { seed, deck0, deck1, swapped } = item;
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

    // Per-match telemetry trackers
    const openingHandCards: [Set<string>, Set<string>] = [new Set(), new Set()];
    const playedCardsInGame: [Set<string>, Set<string>] = [new Set(), new Set()];
    const mulliganed: [boolean, boolean] = [false, false];
    const mulliganCount: [number, number] = [0, 0];
    const directorDeployedRound: [number | null, number | null] = [null, null];
    const directorActivations: [number, number] = [0, 0];
    const priorityClaims: [number, number] = [0, 0];
    const deltaVCellUsed: [boolean, boolean] = [false, false];
    const cardsPlayed: [number, number] = [0, 0];
    const surfaceUnitsPlayed: [number, number] = [0, 0];
    const orbitalUnitsPlayed: [number, number] = [0, 0];
    const eventsPlayed: [number, number] = [0, 0];
    const attacksOnColony: [number, number] = [0, 0];
    const attacksOnUnits: [number, number] = [0, 0];
    const regroupResourcesSkipped: [number, number] = [0, 0];
    const regroupResourcesTaken: [number, number] = [0, 0];
    const deckedOut: [boolean, boolean] = [false, false];

    // Record initial opening hands (after setup mulligan resolves, or initial dealt hand)
    const openingHandRecorded: [boolean, boolean] = [false, false];
    const minColonyHp: [number, number] = [
      getColonyMaxHp(state.players[0], format),
      getColonyMaxHp(state.players[1], format),
    ];
    const maxHpDeficit: [number, number] = [0, 0];

    let lethalSource: LethalSource = "OTHER";
    let lethalCardId: string | null = null;

    // Per-game card event buffers (only committed to cardAccumMap on completed games)
    const gameCardPlayedCounts: Array<{ cardId: string; player: PlayerId }> = [];
    const gameCardResourcedCounts: string[] = [];
    const gameCardMulliganedCounts: string[] = [];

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

        const actionSeed =
          ((seed * 2654435761) ^ (state.ply * 2246822519) ^ (active + 1)) >>> 0;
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

        // Capture pre-step telemetry context
        const prePlayer = state.players[active];
        const preHadDeltaV: [boolean, boolean] = [
          state.players[0].hasDeltaVCell,
          state.players[1].hasDeltaVCell,
        ];
        const prePhase = state.phase;
        let actionLethalSource: LethalSource = "OTHER";
        let actionLethalCardId: string | null = null;

        if (chosen.type === "MULLIGAN") {
          mulliganed[active] = true;
          const indices = chosen.cardIndices ?? prePlayer.hand.map((_, idx) => idx);
          mulliganCount[active] += indices.length;
          for (const idx of indices) {
            const cNum = prePlayer.hand[idx];
            if (cNum !== undefined) {
              gameCardMulliganedCounts.push(getCardMech(cNum, format).id);
            }
          }
        } else if (chosen.type === "SETUP_RESOURCE") {
          // Record post-mulligan opening hand right before setup resourcing
          if (!openingHandRecorded[active]) {
            openingHandRecorded[active] = true;
            for (const cNum of prePlayer.hand) {
              openingHandCards[active].add(getCardMech(cNum, format).id);
            }
          }
          for (const idx of chosen.cardIndices) {
            const cNum = prePlayer.hand[idx];
            if (cNum !== undefined) {
              gameCardResourcedCounts.push(getCardMech(cNum, format).id);
            }
          }
        } else if (chosen.type === "REGROUP_RESOURCE") {
          regroupResourcesTaken[active] += 1;
          const cNum = prePlayer.hand[chosen.handIndex];
          if (cNum !== undefined) {
            gameCardResourcedCounts.push(getCardMech(cNum, format).id);
          }
          actionLethalSource = "FATIGUE_OR_REGROUP";
        } else if (chosen.type === "SKIP_RESOURCE") {
          regroupResourcesSkipped[active] += 1;
          actionLethalSource = "FATIGUE_OR_REGROUP";
        } else if (chosen.type === "PLAY_CARD") {
          const cNum = prePlayer.hand[chosen.handIndex];
          if (cNum !== undefined) {
            const mech = getCardMech(cNum, format);
            cardsPlayed[active] += 1;
            playedCardsInGame[active].add(mech.id);
            gameCardPlayedCounts.push({ cardId: mech.id, player: active });
            if (mech.cardType === "EVENT") {
              eventsPlayed[active] += 1;
            } else if (mech.cardType === "UNIT") {
              if (mech.arena === "SURFACE") surfaceUnitsPlayed[active] += 1;
              else orbitalUnitsPlayed[active] += 1;
            }
            actionLethalSource = "PLAY_CARD";
            actionLethalCardId = mech.id;
          }
        } else if (chosen.type === "ATTACK") {
          if (chosen.defender.kind === "COLONY") attacksOnColony[active] += 1;
          else attacksOnUnits[active] += 1;
          const found = findUnitByUid(state, chosen.attackerUid);
          if (found) {
            actionLethalSource =
              found.arena === "SURFACE" ? "SURFACE_ATTACK" : "ORBITAL_ATTACK";
            actionLethalCardId = getCardMech(found.unit.cardNumId, format).id;
          }
        } else if (chosen.type === "AMBUSH_ATTACK") {
          attacksOnUnits[active] += 1;
          actionLethalSource = "AMBUSH_ATTACK";
          if (state.pendingAmbushUnitUid !== null) {
            const found = findUnitByUid(state, state.pendingAmbushUnitUid);
            if (found) {
              actionLethalCardId = getCardMech(found.unit.cardNumId, format).id;
            }
          }
        } else if (chosen.type === "DEPLOY_DIRECTOR") {
          if (directorDeployedRound[active] === null) {
            directorDeployedRound[active] = state.round;
          }
          actionLethalSource = "DIRECTOR_ABILITY";
          actionLethalCardId = getCardMech(prePlayer.directorCardNumId, format).id;
        } else if (chosen.type === "ACTIVATE_DIRECTOR") {
          directorActivations[active] += 1;
          actionLethalSource = "DIRECTOR_ABILITY";
          actionLethalCardId = getCardMech(prePlayer.directorCardNumId, format).id;
        } else if (chosen.type === "CLAIM_PRIORITY") {
          priorityClaims[active] += 1;
          actionLethalSource = "FATIGUE_OR_REGROUP";
        } else if (chosen.type === "PASS" || prePhase === "REGROUP_DISCARD") {
          actionLethalSource = "FATIGUE_OR_REGROUP";
        }

        recordedActions.push(chosen);
        state = step(state, chosen, format);

        // Post-step tracking
        for (const pid of [0, 1] as const) {
          if (preHadDeltaV[pid] && !state.players[pid].hasDeltaVCell) {
            deltaVCellUsed[pid] = true;
          }
          if (state.players[pid].deck.length === 0) {
            deckedOut[pid] = true;
          }
        }

        const hp0 = getColonyMaxHp(state.players[0], format) - state.players[0].colonyDamage;
        const hp1 = getColonyMaxHp(state.players[1], format) - state.players[1].colonyDamage;
        if (hp0 < minColonyHp[0]) minColonyHp[0] = hp0;
        if (hp1 < minColonyHp[1]) minColonyHp[1] = hp1;
        if (hp1 - hp0 > maxHpDeficit[0]) maxHpDeficit[0] = hp1 - hp0;
        if (hp0 - hp1 > maxHpDeficit[1]) maxHpDeficit[1] = hp0 - hp1;

        if (state.phase === "GAME_OVER") {
          lethalSource = actionLethalSource;
          lethalCardId = actionLethalCardId;
        }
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
      anomalies.push({ seed, swapped, deck0Id: deck0.id, deck1Id: deck1.id, reason, replay });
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
      const winnerSlot = state.winner;
      const loserSlot: PlayerId = winnerSlot === 0 ? 1 : 0;
      const winnerIsA = (winnerSlot === 0 && !swapped) || (winnerSlot === 1 && swapped);
      if (winnerIsA) {
        winsA += 1;
      } else {
        winsB += 1;
      }

      const winnerDeckId = winnerSlot === 0 ? deck0.id : deck1.id;
      const loserDeckId = loserSlot === 0 ? deck0.id : deck1.id;
      const winnerColonyHp =
        getColonyMaxHp(state.players[winnerSlot], format) -
        state.players[winnerSlot].colonyDamage;
      const loserColonyHp =
        getColonyMaxHp(state.players[loserSlot], format) -
        state.players[loserSlot].colonyDamage;

      const matchTelemetry: GauntletMatchTelemetry = {
        winnerSlot,
        winnerDeckId,
        loserDeckId,
        winnerColonyHp,
        loserColonyHp,
        winnerMinColonyHp: minColonyHp[winnerSlot],
        winnerMaxHpDeficit: maxHpDeficit[winnerSlot],
        lethalSource,
        lethalCardId,
        mulliganed,
        mulliganCount,
        directorDeployedRound,
        directorActivations,
        priorityClaims,
        deltaVCellUsed,
        finalResources: [state.players[0].totalResources, state.players[1].totalResources],
        cardsPlayed,
        surfaceUnitsPlayed,
        orbitalUnitsPlayed,
        eventsPlayed,
        attacksOnColony,
        attacksOnUnits,
        regroupResourcesSkipped,
        deckedOut,
        finalHandSize: [state.players[0].hand.length, state.players[1].hand.length],
        finalDeckSize: [state.players[0].deck.length, state.players[1].deck.length],
      };

      matches.push({
        seed,
        swapped,
        deck0Id: deck0.id,
        deck1Id: deck1.id,
        winner: winnerIsA ? "A" : "B",
        rounds: state.round,
        actions: recordedActions.length,
        telemetry: matchTelemetry,
      });

      // Accumulate aggregate telemetry
      if (winnerSlot === 0) firstPlayerWins += 1;
      else secondPlayerWins += 1;

      completedRounds.push(state.round);
      completedActions.push(recordedActions.length);
      sumWinnerColonyHp += winnerColonyHp;
      if (winnerColonyHp <= 5) closeGames += 1;
      if (winnerColonyHp <= 2) nailBiters += 1;
      if (winnerColonyHp >= 20) blowouts += 1;
      if (matchTelemetry.winnerMaxHpDeficit >= 8 || matchTelemetry.winnerMinColonyHp <= 5) {
        comebackWins += 1;
      }
      lethalSources[lethalSource] += 1;

      for (const pid of [0, 1] as const) {
        if (mulliganed[pid]) mulliganPlayerGames += 1;
        totalMulliganCards += mulliganCount[pid];
        if (directorDeployedRound[pid] !== null) {
          directorDeployedPlayerGames += 1;
          sumDirectorDeployRound += directorDeployedRound[pid]!;
          if (pid === winnerSlot) directorDeployedWins += 1;
        } else {
          directorNotDeployedPlayerGames += 1;
          if (pid === winnerSlot) directorNotDeployedWins += 1;
        }
        totalDirectorActivations += directorActivations[pid];
        totalPriorityClaims += priorityClaims[pid];
        sumFinalResources += state.players[pid].totalResources;
        totalRegroupResourceSkips += regroupResourcesSkipped[pid];
        totalRegroupResourceDecisions +=
          regroupResourcesSkipped[pid] + regroupResourcesTaken[pid];
        totalSurfaceUnits += surfaceUnitsPlayed[pid];
        totalOrbitalUnits += orbitalUnitsPlayed[pid];
        totalEvents += eventsPlayed[pid];
        totalAttacksOnColony += attacksOnColony[pid];
        totalAttacksOnUnits += attacksOnUnits[pid];
      }
      if (deltaVCellUsed[1]) p1DeltaVUsedCount += 1;
      sumWinnerFinalResources += state.players[winnerSlot].totalResources;
      sumLoserFinalResources += state.players[loserSlot].totalResources;
      if (deckedOut[0] || deckedOut[1]) deckedOutGames += 1;

      // Commit card-level accumulators
      for (const { cardId } of gameCardPlayedCounts) {
        getOrCreateCardAccum(cardAccumMap, cardId).timesPlayed += 1;
      }
      for (const pid of [0, 1] as const) {
        const won = pid === winnerSlot;
        for (const cardId of playedCardsInGame[pid]) {
          const acc = getOrCreateCardAccum(cardAccumMap, cardId);
          acc.gamesPlayedIn += 1;
          if (won) acc.winsWhenPlayed += 1;
        }
        for (const cardId of openingHandCards[pid]) {
          const acc = getOrCreateCardAccum(cardAccumMap, cardId);
          acc.timesInOpeningHand += 1;
          if (won) acc.winsWhenInOpeningHand += 1;
        }
      }
      for (const cardId of gameCardResourcedCounts) {
        getOrCreateCardAccum(cardAccumMap, cardId).timesResourced += 1;
      }
      for (const cardId of gameCardMulliganedCounts) {
        getOrCreateCardAccum(cardAccumMap, cardId).timesMulliganed += 1;
      }
      if (lethalCardId !== null) {
        getOrCreateCardAccum(cardAccumMap, lethalCardId).lethalBlows += 1;
      }

      // Track notable highlight games
      const summaryBase = (label: string): NotableGameSummary => ({
        label,
        seed,
        deck0Id: deck0.id,
        deck1Id: deck1.id,
        winnerDeckId,
        winnerSlot,
        rounds: state.round,
        actions: recordedActions.length,
        winnerColonyHp,
        winnerMinColonyHp: matchTelemetry.winnerMinColonyHp,
        winnerMaxHpDeficit: matchTelemetry.winnerMaxHpDeficit,
        lethalSource,
        lethalCardId,
      });

      if (
        fastestGame === null ||
        state.round < fastestGame.rounds ||
        (state.round === fastestGame.rounds && recordedActions.length < fastestGame.actions)
      ) {
        fastestGame = summaryBase("Fastest Game");
      }
      if (
        longestGame === null ||
        state.round > longestGame.rounds ||
        (state.round === longestGame.rounds && recordedActions.length > longestGame.actions)
      ) {
        longestGame = summaryBase("Longest Game");
      }
      if (
        closestGame === null ||
        winnerColonyHp < closestGame.winnerColonyHp ||
        (winnerColonyHp === closestGame.winnerColonyHp && state.round > closestGame.rounds)
      ) {
        closestGame = summaryBase("Closest Finish");
      }
      if (
        biggestComeback === null ||
        matchTelemetry.winnerMaxHpDeficit > biggestComeback.winnerMaxHpDeficit ||
        (matchTelemetry.winnerMaxHpDeficit === biggestComeback.winnerMaxHpDeficit &&
          matchTelemetry.winnerMinColonyHp < biggestComeback.winnerMinColonyHp)
      ) {
        biggestComeback = summaryBase("Biggest Comeback");
      }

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

  const completedGames = winsA + winsB;
  const totalGames = matches.length;
  const playerGames = completedGames * 2;

  // Build per-deck stats & head-to-head matrix
  const deckStatsMap = new Map<
    string,
    {
      games: number;
      wins: number;
      p0Games: number;
      p0Wins: number;
      p1Games: number;
      p1Wins: number;
      sumRounds: number;
      sumWinHp: number;
      directorDeploys: number;
      sumDirectorRound: number;
    }
  >();

  for (const d of decks) {
    deckStatsMap.set(d.id, {
      games: 0,
      wins: 0,
      p0Games: 0,
      p0Wins: 0,
      p1Games: 0,
      p1Wins: 0,
      sumRounds: 0,
      sumWinHp: 0,
      directorDeploys: 0,
      sumDirectorRound: 0,
    });
  }

  const matchupMap = new Map<
    string,
    { deckAId: string; deckBId: string; games: number; winsA: number; winsB: number; sumRounds: number }
  >();

  for (const m of matches) {
    if (m.winner === "ANOMALY" || !m.telemetry) continue;
    const t = m.telemetry;
    const s0 = deckStatsMap.get(m.deck0Id);
    const s1 = deckStatsMap.get(m.deck1Id);
    if (s0) {
      s0.games += 1;
      s0.p0Games += 1;
      s0.sumRounds += m.rounds;
      if (t.winnerSlot === 0) {
        s0.wins += 1;
        s0.p0Wins += 1;
        s0.sumWinHp += t.winnerColonyHp;
      }
      if (t.directorDeployedRound[0] !== null) {
        s0.directorDeploys += 1;
        s0.sumDirectorRound += t.directorDeployedRound[0]!;
      }
    }
    if (s1) {
      s1.games += 1;
      s1.p1Games += 1;
      s1.sumRounds += m.rounds;
      if (t.winnerSlot === 1) {
        s1.wins += 1;
        s1.p1Wins += 1;
        s1.sumWinHp += t.winnerColonyHp;
      }
      if (t.directorDeployedRound[1] !== null) {
        s1.directorDeploys += 1;
        s1.sumDirectorRound += t.directorDeployedRound[1]!;
      }
    }

    // Canonical unordered pair key for cross-deck matchups (or mirror)
    const [aId, bId] =
      m.deck0Id <= m.deck1Id ? [m.deck0Id, m.deck1Id] : [m.deck1Id, m.deck0Id];
    const key = `${aId}__VS__${bId}`;
    let entry = matchupMap.get(key);
    if (!entry) {
      entry = { deckAId: aId, deckBId: bId, games: 0, winsA: 0, winsB: 0, sumRounds: 0 };
      matchupMap.set(key, entry);
    }
    entry.games += 1;
    entry.sumRounds += m.rounds;
    if (aId === bId) {
      // Mirror: winsA = P0 wins, winsB = P1 wins
      if (t.winnerSlot === 0) entry.winsA += 1;
      else entry.winsB += 1;
    } else if (t.winnerDeckId === aId) {
      entry.winsA += 1;
    } else {
      entry.winsB += 1;
    }
  }

  const deckStats: DeckTelemetryStats[] = Array.from(deckStatsMap.entries())
    .filter(([, s]) => s.games > 0)
    .map(([deckId, s]) => ({
      deckId,
      deckName: deckNameById.get(deckId) ?? deckId,
      games: s.games,
      wins: s.wins,
      winRate: s.games > 0 ? s.wins / s.games : 0,
      wilson95: wilsonConfidenceInterval(s.wins, s.games),
      firstPlayerGames: s.p0Games,
      firstPlayerWins: s.p0Wins,
      firstPlayerWinRate: s.p0Games > 0 ? s.p0Wins / s.p0Games : 0,
      secondPlayerGames: s.p1Games,
      secondPlayerWins: s.p1Wins,
      secondPlayerWinRate: s.p1Games > 0 ? s.p1Wins / s.p1Games : 0,
      avgRounds: s.games > 0 ? s.sumRounds / s.games : 0,
      avgWinColonyHp: s.wins > 0 ? s.sumWinHp / s.wins : 0,
      directorDeployRate: s.games > 0 ? s.directorDeploys / s.games : 0,
      avgDirectorDeployRound:
        s.directorDeploys > 0 ? s.sumDirectorRound / s.directorDeploys : null,
    }))
    .sort((a, b) => b.winRate - a.winRate);

  const deckMatchups: DeckMatchupStats[] = Array.from(matchupMap.values()).map((m) => ({
    deckAId: m.deckAId,
    deckBId: m.deckBId,
    games: m.games,
    winsDeckA: m.winsA,
    winsDeckB: m.winsB,
    winRateDeckA: m.games > 0 ? m.winsA / m.games : 0,
    wilson95DeckA: wilsonConfidenceInterval(m.winsA, m.games),
    avgRounds: m.games > 0 ? m.sumRounds / m.games : 0,
  }));

  const cardStats: CardTelemetryStats[] = Array.from(cardAccumMap.entries())
    .map(([cardId, acc]) => ({
      cardId,
      timesPlayed: acc.timesPlayed,
      gamesPlayedIn: acc.gamesPlayedIn,
      winsWhenPlayed: acc.winsWhenPlayed,
      winRateWhenPlayed:
        acc.gamesPlayedIn > 0 ? acc.winsWhenPlayed / acc.gamesPlayedIn : 0,
      timesResourced: acc.timesResourced,
      timesMulliganed: acc.timesMulliganed,
      timesInOpeningHand: acc.timesInOpeningHand,
      winsWhenInOpeningHand: acc.winsWhenInOpeningHand,
      winRateWhenInOpeningHand:
        acc.timesInOpeningHand > 0 ? acc.winsWhenInOpeningHand / acc.timesInOpeningHand : 0,
      lethalBlows: acc.lethalBlows,
    }))
    .sort((a, b) => b.timesPlayed - a.timesPlayed);

  const telemetry: GauntletTelemetrySummary = {
    completedGames,
    firstPlayerWins,
    secondPlayerWins,
    firstPlayerWinRate: completedGames > 0 ? firstPlayerWins / completedGames : 0,
    firstPlayerWilson95: wilsonConfidenceInterval(firstPlayerWins, completedGames),
    rounds: computeDistribution(completedRounds),
    actions: computeDistribution(completedActions),
    avgWinnerColonyHp: completedGames > 0 ? sumWinnerColonyHp / completedGames : 0,
    closeGames,
    nailBiters,
    blowouts,
    comebackWins,
    lethalSources,
    mulliganRate: playerGames > 0 ? mulliganPlayerGames / playerGames : 0,
    avgMulliganCards: playerGames > 0 ? totalMulliganCards / playerGames : 0,
    directorDeployRate: playerGames > 0 ? directorDeployedPlayerGames / playerGames : 0,
    avgDirectorDeployRound:
      directorDeployedPlayerGames > 0
        ? sumDirectorDeployRound / directorDeployedPlayerGames
        : null,
    winRateWhenDirectorDeployed:
      directorDeployedPlayerGames > 0
        ? directorDeployedWins / directorDeployedPlayerGames
        : 0,
    winRateWhenDirectorNotDeployed:
      directorNotDeployedPlayerGames > 0
        ? directorNotDeployedWins / directorNotDeployedPlayerGames
        : 0,
    avgDirectorActivationsPerGame:
      completedGames > 0 ? totalDirectorActivations / completedGames : 0,
    avgPriorityClaimsPerGame:
      completedGames > 0 ? totalPriorityClaims / completedGames : 0,
    deltaVCellUsageRate: completedGames > 0 ? p1DeltaVUsedCount / completedGames : 0,
    avgFinalResources: playerGames > 0 ? sumFinalResources / playerGames : 0,
    avgWinnerFinalResources:
      completedGames > 0 ? sumWinnerFinalResources / completedGames : 0,
    avgLoserFinalResources:
      completedGames > 0 ? sumLoserFinalResources / completedGames : 0,
    regroupResourceSkipRate:
      totalRegroupResourceDecisions > 0
        ? totalRegroupResourceSkips / totalRegroupResourceDecisions
        : 0,
    deckedOutGames,
    arena: {
      surfaceUnitsPlayed: totalSurfaceUnits,
      orbitalUnitsPlayed: totalOrbitalUnits,
      eventsPlayed: totalEvents,
      attacksOnColony: totalAttacksOnColony,
      attacksOnUnits: totalAttacksOnUnits,
    },
    deckStats,
    deckMatchups,
    cardStats,
    notableGames: {
      fastest: fastestGame,
      longest: longestGame,
      closest: closestGame,
      biggestComeback,
    },
  };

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
    telemetry,
    ...(collectReplays ? { replays } : {}),
  };
}
