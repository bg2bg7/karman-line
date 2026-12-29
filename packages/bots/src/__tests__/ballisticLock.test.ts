import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STARTER_DECKS, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import {
  compileFormat,
  createMatch,
  getLegalActions,
  hashGameState,
  makeUnitInstance,
  redactStateForPlayer,
  step,
  type CompiledFormat,
  type GameAction,
  type MatchReplay,
} from "@game/engine";
import { describe, expect, it } from "vitest";
import { proveBallisticLock } from "../ballisticLockProver.js";
import { GreedyHeuristicBot } from "../greedy-bot.js";
import { analyzeReplayBallisticLock } from "../retrogradeAnalyzer.js";
import type { CuratedPuzzleSuite } from "../verify-puzzles.js";

const FORMAT: CompiledFormat = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

function numId(cardId: string): number {
  const id = FORMAT.idToNumId[cardId];
  if (id === undefined) throw new Error(`Unknown card: ${cardId}`);
  return id;
}

describe("Ballistic Lock Prover & Retrograde Analyzer", () => {
  it("verifies all curated puzzles and negative-control refutation fixture with formatHash parity", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const suite = JSON.parse(
      readFileSync(resolve(here, "../puzzles/zero-margin-puzzles.json"), "utf8"),
    ) as CuratedPuzzleSuite;

    expect(suite.formatHash).toBe(FORMAT.formatHash);
    expect(suite.puzzles.length).toBe(5);

    for (const puzzle of suite.puzzles) {
      const res = proveBallisticLock(puzzle.observation, FORMAT, {
        maxPlies: Math.max(6, puzzle.maxActions),
        maxMs: 2000,
      });
      expect(res.isBallisticLock, `Puzzle ${puzzle.id}`).toBe(puzzle.expectedBallisticLock);
      if (puzzle.expectedBallisticLock) {
        expect(res.timedOut).toBe(false);
        expect(res.winningLine.length).toBeGreaterThan(0);
      }
    }
  });

  it("distinguishes Exact-Decklist Mode (Open Decklists) from Set-Exhaustive Mode (Hidden List)", () => {
    // Opponent Colony at 5 HP remaining (25 dmg), 1 ready resource, 1 card in hand.
    // Opponent's declared decklist contains NO NEU-15 (Emergency Patch-Kit) and NO affordable disruptors.
    // P0 has KIN-03 (3/2) + KIN-01 (2/2) = exact 5 damage over 2 attacks (3 plies).
    // In Exact-Decklist Mode (openDecklists = true): opponent has 0 interactive outs -> isBallisticLock = true.
    // In Set-Exhaustive Mode (openDecklists = false, Hidden List): opponent COULD hold NEU-15 (cost 1 Neutral, heal 2) -> isBallisticLock = false!
    const d0 = STARTER_DECKS[0]!;
    const vanillaDeck = Array.from({ length: 40 }, () => "KIN-02");
    const state = createMatch(FORMAT, {
      seed: 99,
      openDecklists: true,
      players: [
        { name: "P0", isBot: true, colonyId: "COL-01", directorId: "DIR-01", mainDeck: d0.mainDeck },
        { name: "P1", isBot: true, colonyId: "COL-01", directorId: "DIR-01", mainDeck: vanillaDeck },
      ],
    });
    state.round = 5;
    state.phase = "ACTION";
    state.priorityPlayer = 0;
    state.activePlayer = 0;
    state.setupPendingPlayers = [];
    state.players[0].surface = [
      makeUnitInstance(10, numId("KIN-03"), 4, FORMAT, false),
      makeUnitInstance(11, numId("KIN-01"), 4, FORMAT, false),
    ];
    state.players[0].orbital = [];
    state.players[1].surface = [];
    state.players[1].orbital = [];
    state.players[1].colonyDamage = 25;
    state.players[1].totalResources = 1;
    state.players[1].readyResources = 1;
    state.players[1].hand = [numId("KIN-02")];
    state.players[0].directorExhausted = true;
    state.players[0].directorDeployedOnce = true;
    state.players[1].directorExhausted = true;
    state.players[1].directorDeployedOnce = true;

    const openObs = redactStateForPlayer(state, 0, true);
    const hiddenObs = redactStateForPlayer(state, 0, false);

    expect(openObs.opponentDecklist).toBeDefined();
    expect(hiddenObs.opponentDecklist).toBeUndefined();

    const openResult = proveBallisticLock(openObs, FORMAT, { maxPlies: 6, maxMs: 500 });
    const hiddenResult = proveBallisticLock(hiddenObs, FORMAT, { maxPlies: 6, maxMs: 500 });

    expect(openResult.isBallisticLock).toBe(true);
    expect(openResult.timedOut).toBe(false);
    expect(hiddenResult.isBallisticLock).toBe(false);
  });

  it("never returns a false positive when the prover times out", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const suite = JSON.parse(
      readFileSync(resolve(here, "../puzzles/zero-margin-puzzles.json"), "utf8"),
    ) as CuratedPuzzleSuite;
    const refutable = suite.puzzles.find((p) => !p.expectedBallisticLock)!;

    const res = proveBallisticLock(refutable.observation, FORMAT, { maxPlies: 6, maxMs: 0 });
    expect(res.isBallisticLock).toBe(false);
  });

  it("analyzeReplayBallisticLock identifies Point of No Return on a completed match replay", () => {
    const bot = new GreedyHeuristicBot();
    const d0 = STARTER_DECKS[0]!;
    const d1 = STARTER_DECKS[1]!;
    const players = [
      { name: d0.name, isBot: true, botId: bot.manifest.id, colonyId: d0.colonyId, directorId: d0.directorId, mainDeck: d0.mainDeck },
      { name: d1.name, isBot: true, botId: bot.manifest.id, colonyId: d1.colonyId, directorId: d1.directorId, mainDeck: d1.mainDeck },
    ] as const;

    let state = createMatch(FORMAT, {
      seed: 2026,
      openDecklists: true,
      players: [players[0], players[1]],
    });
    const actions: GameAction[] = [];
    while (state.phase !== "GAME_OVER" && actions.length < 400) {
      const obs = redactStateForPlayer(state, state.activePlayer, true);
      const legal = getLegalActions(state, FORMAT);
      const action = bot.chooseAction(obs, legal, { maxIterations: 1, maxMs: 20, seed: 2026 + actions.length }, FORMAT);
      actions.push(action);
      state = step(state, action, FORMAT);
    }

    expect(state.phase).toBe("GAME_OVER");
    expect(state.winner).not.toBeNull();

    const replay: MatchReplay = {
      v: 1,
      engineSemver: FORMAT.engineSemver,
      formatId: FORMAT.formatId,
      formatHash: FORMAT.formatHash,
      seed: 2026,
      openDecklists: true,
      players: [players[0], players[1]],
      actions,
      terminalStateHash: hashGameState(state),
    };

    const analysis = analyzeReplayBallisticLock(replay, FORMAT, {
      maxPlies: 6,
      maxMsPerPly: 60,
      fullScan: false,
    });

    expect(analysis.winner).toBe(state.winner);
    expect(analysis.totalPlies).toBe(actions.length);
    expect(analysis.pointOfNoReturnPly).not.toBeNull();
    expect(analysis.pointOfNoReturnPly!).toBeLessThan(actions.length);
    expect(analysis.winningLineAtPointOfNoReturn.length).toBeGreaterThan(0);
  }, 15_000);
});
