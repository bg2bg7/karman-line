import {
  canonicalJsonStringify,
  createMatch,
  redactStateForPlayer,
  step,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type MatchReplay,
  type PlayerId,
  type PlayerObservation,
} from "@game/engine";
import { proveBallisticLock } from "./ballisticLockProver.js";

export interface MissedBallisticLock {
  ply: number;
  round: number;
  player: PlayerId;
  chosenAction: GameAction;
  winningLine: GameAction[];
  pliesToLock: number;
}

export interface RetrogradeAnalysis {
  winner: PlayerId | null;
  totalPlies: number;
  pliesAnalyzed: number;
  /** Earliest consecutive ply before match end where the winner held an unbroken Ballistic Lock */
  pointOfNoReturnPly: number | null;
  /** Winning line proved at pointOfNoReturnPly (if found) */
  winningLineAtPointOfNoReturn: GameAction[];
  /** Earlier plies (when fullScan: true) where either player had a forced Ballistic Lock and played a different move */
  missedBallisticLocks: MissedBallisticLock[];
}

export interface RetrogradeOptions {
  /** Maximum plies per proveBallisticLock call (default: 6) */
  maxPlies?: number;
  /** Time budget in ms per ply (default: 80) */
  maxMsPerPly?: number;
  /** Scan all ACTION plies to detect missed Ballistic Locks (default: false; stops after 3 consecutive non-locked plies) */
  fullScan?: boolean;
}

export interface TacticalPuzzle {
  id: string;
  title: string;
  description: string;
  category: string;
  formatHash: string;
  maxPlies: number;
  expectBallisticLock: boolean;
  observation: PlayerObservation;
  expectedFirstActionType?: GameAction["type"];
  solutionHint?: string;
}

/**
 * Reconstructs every state along a MatchReplay and walks backwards from the
 * terminal ply through `proveBallisticLock` to locate:
 * 1. `pointOfNoReturnPly`: earliest consecutive ply before match end where the
 *    winner held an unbroken forced Ballistic Lock against every legal opponent hand.
 * 2. `missedBallisticLocks`: (when `fullScan: true`) earlier plies where either
 *    player had a forced Ballistic Lock and chose a non-winning action.
 */
export function analyzeReplayBallisticLock(
  replay: MatchReplay,
  format: CompiledFormat,
  opts?: RetrogradeOptions,
): RetrogradeAnalysis {
  const maxPlies = opts?.maxPlies ?? 6;
  const maxMsPerPly = opts?.maxMsPerPly ?? 80;
  const fullScan = opts?.fullScan ?? false;

  const states: GameState[] = [];
  let cur = createMatch(format, {
    seed: replay.seed,
    players: replay.players,
    ...(replay.openDecklists !== undefined ? { openDecklists: replay.openDecklists } : {}),
  });
  states.push(cur);

  for (let i = 0; i < replay.actions.length; i++) {
    cur = step(cur, replay.actions[i]!, format);
    states.push(cur);
  }

  const finalState = states[states.length - 1]!;
  const winner = finalState.winner;
  const totalPlies = replay.actions.length;

  let pointOfNoReturnPly: number | null = null;
  let winningLineAtPointOfNoReturn: GameAction[] = [];
  const missedBallisticLocks: MissedBallisticLock[] = [];
  let pliesAnalyzed = 0;

  // Walk backwards from the last action ply (totalPlies - 1) down to 0
  let consecutiveNonLocked = 0;
  let stillInTerminalLockRun = true;

  for (let ply = totalPlies - 1; ply >= 0; ply--) {
    const st = states[ply]!;
    if (st.phase !== "ACTION") continue;

    const actingPlayer = st.activePlayer;
    const obs = redactStateForPlayer(st, actingPlayer, st.openDecklists);

    // During the terminal streak, check from the winner's perspective
    if (stillInTerminalLockRun && winner !== null) {
      if (actingPlayer === winner) {
        pliesAnalyzed++;
        const res = proveBallisticLock(obs, format, { maxPlies, maxMs: maxMsPerPly });
        if (res.isBallisticLock) {
          pointOfNoReturnPly = ply;
          winningLineAtPointOfNoReturn = res.winningLine;
          consecutiveNonLocked = 0;
        } else {
          consecutiveNonLocked++;
          if (pointOfNoReturnPly !== null) {
            stillInTerminalLockRun = false;
          }
          if (!fullScan && consecutiveNonLocked >= 3) {
            break;
          }
        }
        continue;
      } else if (!fullScan) {
        // Non-winner ply inside terminal streak: skip in fast mode
        continue;
      }
    }

    if (!fullScan) {
      if (consecutiveNonLocked >= 3) break;
      continue;
    }

    // Full-scan mode: check whether the acting player had a forced Ballistic Lock
    pliesAnalyzed++;
    const res = proveBallisticLock(obs, format, { maxPlies, maxMs: maxMsPerPly });
    if (res.isBallisticLock && res.winningLine.length > 0) {
      const chosen = replay.actions[ply]!;
      const chosenKey = canonicalJsonStringify(chosen);
      const provedKey = canonicalJsonStringify(res.winningLine[0]!);
      // Verify whether the chosen action itself led to a Ballistic Lock (or if they missed it)
      if (chosenKey !== provedKey) {
        const nextSt = states[ply + 1]!;
        let chosenStillLocked = nextSt.winner === actingPlayer;
        if (!chosenStillLocked && nextSt.phase === "ACTION") {
          const nextObs = redactStateForPlayer(nextSt, actingPlayer, nextSt.openDecklists);
          const nextRes = proveBallisticLock(nextObs, format, {
            maxPlies: Math.max(1, maxPlies - 1),
            maxMs: Math.min(40, maxMsPerPly),
          });
          chosenStillLocked = nextRes.isBallisticLock;
        }
        if (!chosenStillLocked) {
          missedBallisticLocks.push({
            ply,
            round: st.round,
            player: actingPlayer,
            chosenAction: chosen,
            winningLine: res.winningLine,
            pliesToLock: res.winningLine.length,
          });
        }
      }
    }
  }

  missedBallisticLocks.reverse();

  return {
    winner,
    totalPlies,
    pliesAnalyzed,
    pointOfNoReturnPly,
    winningLineAtPointOfNoReturn,
    missedBallisticLocks,
  };
}

/**
 * Mines clean 3-6 ply Ballistic Lock candidate puzzles from a completed MatchReplay.
 */
export function minePuzzlesFromReplay(
  replay: MatchReplay,
  format: CompiledFormat,
  idPrefix: string,
  opts?: RetrogradeOptions,
): TacticalPuzzle[] {
  const analysis = analyzeReplayBallisticLock(replay, format, opts);
  const candidates: TacticalPuzzle[] = [];

  if (
    analysis.pointOfNoReturnPly !== null &&
    analysis.winningLineAtPointOfNoReturn.length >= 3 &&
    analysis.winningLineAtPointOfNoReturn.length <= 6
  ) {
    let cur = createMatch(format, {
      seed: replay.seed,
      players: replay.players,
      ...(replay.openDecklists !== undefined ? { openDecklists: replay.openDecklists } : {}),
    });
    for (let i = 0; i < analysis.pointOfNoReturnPly; i++) {
      cur = step(cur, replay.actions[i]!, format);
    }
    const obs = redactStateForPlayer(cur, cur.activePlayer, cur.openDecklists);
    candidates.push({
      id: `${idPrefix}-ply${analysis.pointOfNoReturnPly}`,
      title: `Mined Ballistic Lock (Round ${cur.round})`,
      description: `Forced Ballistic Lock in ${analysis.winningLineAtPointOfNoReturn.length} actions mined from seed ${replay.seed}.`,
      category: "Mined Endgame",
      formatHash: format.formatHash,
      maxPlies: analysis.winningLineAtPointOfNoReturn.length,
      expectBallisticLock: true,
      observation: obs,
      expectedFirstActionType: analysis.winningLineAtPointOfNoReturn[0]!.type,
    });
  }

  return candidates;
}
