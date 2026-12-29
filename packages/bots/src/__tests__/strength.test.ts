import { STARTER_DECKS, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import {
  compileFormat,
  createMatch,
  getLegalActions,
  makeUnitInstance,
  redactStateForPlayer,
  step,
  type CompiledFormat,
  type GameState,
  type PlayerId,
} from "@game/engine";
import { describe, expect, it } from "vitest";
import { determinizeObservation } from "../determinize.js";
import { evaluateState } from "../evaluator.js";
import { runGauntlet } from "../gauntlet.js";
import { GreedyHeuristicBot } from "../greedy-bot.js";
import { HybridIsmctsBot } from "../hybrid-bot.js";
import { RandomBot } from "../random-bot.js";

const FORMAT: CompiledFormat = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

function numId(cardId: string): number {
  const id = FORMAT.idToNumId[cardId];
  if (id === undefined) {
    throw new Error(`Unknown cardId in test: ${cardId}`);
  }
  return id;
}

/**
 * Helper to construct a clean ACTION-phase board puzzle state.
 */
function makePuzzleState(opts: {
  p0Colony?: string;
  p0Director?: string;
  p1Colony?: string;
  p1Director?: string;
  p0Damage?: number;
  p1Damage?: number;
  p0Resources?: number;
  p1Resources?: number;
  p0Hand?: string[];
  p1Hand?: string[];
  priorityPlayer?: PlayerId;
  activePlayer?: PlayerId;
  round?: number;
}): GameState {
  const d0 = STARTER_DECKS[0]!;
  const d1 = STARTER_DECKS[2]!;
  const state = createMatch(FORMAT, {
    seed: 42,
    players: [
      {
        name: "P0",
        isBot: true,
        colonyId: opts.p0Colony ?? d0.colonyId,
        directorId: opts.p0Director ?? d0.directorId,
        mainDeck: d0.mainDeck,
      },
      {
        name: "P1",
        isBot: true,
        colonyId: opts.p1Colony ?? d1.colonyId,
        directorId: opts.p1Director ?? d1.directorId,
        mainDeck: d1.mainDeck,
      },
    ],
  });

  state.round = opts.round ?? 5;
  state.phase = "ACTION";
  state.priorityPlayer = opts.priorityPlayer ?? 0;
  state.activePlayer = opts.activePlayer ?? 0;
  state.priorityClaimedBy = null;
  state.passedConsecutively = 0;
  state.setupPendingPlayers = [];
  state.nextUid = 10;

  const p0 = state.players[0];
  const p1 = state.players[1];

  p0.colonyDamage = opts.p0Damage ?? 0;
  p1.colonyDamage = opts.p1Damage ?? 0;
  p0.totalResources = opts.p0Resources ?? 5;
  p0.readyResources = opts.p0Resources ?? 5;
  p1.totalResources = opts.p1Resources ?? 5;
  p1.readyResources = opts.p1Resources ?? 5;
  p0.hand = (opts.p0Hand ?? []).map(numId);
  p1.hand = (opts.p1Hand ?? []).map(numId);
  p0.surface = [];
  p0.orbital = [];
  p1.surface = [];
  p1.orbital = [];
  // Exhaust directors by default so puzzle lines stay focused on the board units/events
  p0.directorExhausted = true;
  p0.directorDeployedOnce = true;
  p1.directorExhausted = true;
  p1.directorDeployedOnce = true;

  return state;
}

describe("Gate 4 — Evaluator & Determinizer Invariants", () => {
  it("evaluateState returns exact ±1 only for terminal states and is anti-symmetric", () => {
    const state = makePuzzleState({ p0Damage: 10, p1Damage: 20 });
    const s0 = evaluateState(state, 0, FORMAT);
    const s1 = evaluateState(state, 1, FORMAT);

    expect(s0).toBeGreaterThan(0);
    expect(s0).toBeLessThan(1);
    expect(s1).toBeGreaterThan(-1);
    expect(s1).toBeLessThan(0);
    expect(Math.abs(s0 + s1)).toBeLessThan(1e-12);

    state.winner = 0;
    state.phase = "GAME_OVER";
    expect(evaluateState(state, 0, FORMAT)).toBe(1);
    expect(evaluateState(state, 1, FORMAT)).toBe(-1);
  });

  it("determinizeObservation reconstructs valid GameState respecting 3-copy limit and aspect weights", () => {
    const state = makePuzzleState({
      p0Colony: "COL-01",
      p0Director: "DIR-01",
      p1Colony: "COL-03",
      p1Director: "DIR-05",
      p1Hand: ["CYB-01", "CYB-02", "CYB-03", "CYB-04"],
    });
    // Put 3 copies of CYB-01 in opponent discard so determinizer must not sample any more CYB-01
    const cyb01 = numId("CYB-01");
    state.players[1].discard = [cyb01, cyb01, cyb01];

    const obs = redactStateForPlayer(state, 0);
    const det = determinizeObservation(obs, FORMAT, 1337);

    expect(det.players[1].hand.length).toBe(obs.opponent.handCount);
    expect(det.players[1].deck.length).toBe(obs.opponent.deckCount);
    expect(det.players[0].deck.length).toBe(obs.self.deckCount);

    // CYB-01 already has 3 visible copies in discard, so 0 copies may appear in sampled hand/deck
    const oppSampledCyb01 = [...det.players[1].hand, ...det.players[1].deck].filter(
      (id) => id === cyb01,
    ).length;
    expect(oppSampledCyb01).toBe(0);

    // Legal actions on determinized state should succeed without throwing
    const legal = getLegalActions(det, FORMAT);
    expect(legal.length).toBeGreaterThan(0);
  });
});

describe("Gate 4 — HybridIsmctsBot Tactical Forced-Lethal & Survival Puzzles", () => {
  const hybrid = new HybridIsmctsBot();
  const puzzleBudget = { maxIterations: 64, maxMs: 120, seed: 777 };

  it("Puzzle 1: Saboteur strips Shielded & clears Sentinel to unlock 3-ply lethal", () => {
    // Opponent Colony at 5 HP remaining (25 dmg).
    // Opponent has CYB-04 (2/3 ORBITAL, SENTINEL + SHIELDED, exhausted).
    // P0 has SUB-12 (4/4 ORBITAL, SABOTEUR, ready) + KIN-13 (5/5 ORBITAL, OVERWHELM, ready).
    // Only winning line: SUB-12 attacks CYB-04 first (strips shield & defeats sentinel),
    // then KIN-13 attacks Colony for 5 lethal damage!
    const state = makePuzzleState({ p1Damage: 25, p0Resources: 0, p1Resources: 0 });
    const saboteur = makeUnitInstance(10, numId("SUB-12"), 4, FORMAT, false);
    const finisher = makeUnitInstance(11, numId("KIN-13"), 4, FORMAT, false);
    const sentinel = makeUnitInstance(12, numId("CYB-04"), 4, FORMAT, true);

    state.players[0].orbital.push(saboteur, finisher);
    state.players[1].orbital.push(sentinel);

    const obs1 = redactStateForPlayer(state, 0);
    const legal1 = getLegalActions(state, FORMAT);
    const move1 = hybrid.chooseAction(obs1, legal1, puzzleBudget, FORMAT);

    expect(move1.type).toBe("ATTACK");
    if (move1.type === "ATTACK") {
      expect(move1.attackerUid).toBe(saboteur.uid);
      expect(move1.defender).toEqual({ kind: "UNIT", uid: sentinel.uid });
    }

    // Play out the forced 3-ply sequence
    const s2 = step(state, move1, FORMAT);
    expect(s2.players[1].orbital.length).toBe(0); // Sentinel defeated through shield!
    const s3 = step(s2, { type: "PASS" }, FORMAT); // Opponent has no defense
    const obs3 = redactStateForPlayer(s3, 0);
    const legal3 = getLegalActions(s3, FORMAT);
    const move3 = hybrid.chooseAction(obs3, legal3, puzzleBudget, FORMAT);
    const s4 = step(s3, move3, FORMAT);

    expect(s4.phase).toBe("GAME_OVER");
    expect(s4.winner).toBe(0);
  });

  it("Puzzle 2: Overwhelm lethal carry-over math (correct attacker order & 0-armor target)", () => {
    // Opponent Colony at 4 HP remaining (26 dmg).
    // Opponent has TWO Surface Sentinels:
    //   - CYB-01 (0/4, 0 armor, SENTINEL, exhausted)
    //   - CYB-03 (2/4, 1 armor, SENTINEL, exhausted)
    // P0 has KIN-03 (3/2 OVERWHELM, ready) and LOG-06 (6/7 OVERWHELM, ready).
    // Only winning line: KIN-03 attacks CYB-01 first (drops it to 1 HP),
    // then LOG-06 attacks CYB-01 for 6 - 1 = 5 Overwhelm lethal damage!
    const state = makePuzzleState({ p1Damage: 26, p0Resources: 0, p1Resources: 0 });
    const chip = makeUnitInstance(20, numId("KIN-03"), 4, FORMAT, false);
    const crusher = makeUnitInstance(21, numId("LOG-06"), 4, FORMAT, false);
    const zeroArmorSentinel = makeUnitInstance(22, numId("CYB-01"), 4, FORMAT, true);
    const armoredSentinel = makeUnitInstance(23, numId("CYB-03"), 4, FORMAT, true);

    state.players[0].surface.push(chip, crusher);
    state.players[1].surface.push(zeroArmorSentinel, armoredSentinel);

    const obs1 = redactStateForPlayer(state, 0);
    const legal1 = getLegalActions(state, FORMAT);
    const move1 = hybrid.chooseAction(obs1, legal1, puzzleBudget, FORMAT);

    expect(move1.type).toBe("ATTACK");
    if (move1.type === "ATTACK") {
      expect(move1.attackerUid).toBe(chip.uid);
      expect(move1.defender).toEqual({ kind: "UNIT", uid: zeroArmorSentinel.uid });
    }

    const s2 = step(state, move1, FORMAT);
    const s3 = step(s2, { type: "PASS" }, FORMAT);
    const obs3 = redactStateForPlayer(s3, 0);
    const legal3 = getLegalActions(s3, FORMAT);
    const move3 = hybrid.chooseAction(obs3, legal3, puzzleBudget, FORMAT);
    const s4 = step(s3, move3, FORMAT);

    expect(s4.phase).toBe("GAME_OVER");
    expect(s4.winner).toBe(0);
  });

  it("Puzzle 3a: Multi-action 3-ply buff event + Overwhelm attack lethal combo", () => {
    // Opponent Colony at 4 HP remaining (26 dmg).
    // Opponent has CYB-01 (0/4, SURFACE, SENTINEL, exhausted).
    // P0 has LOG-06 (6/7, SURFACE, OVERWHELM, ready), 1 ready resource, and KIN-08 (+2/+0 & Overwhelm, cost 1) in hand.
    // Attacking without buff deals only 6 - 4 = 2 Overwhelm (not lethal).
    // Winning line: PLAY_CARD KIN-08 on LOG-06 -> Opp passes -> LOG-06 attacks CYB-01 for 8 - 4 = 4 lethal!
    const state = makePuzzleState({
      p0Colony: "COL-01",
      p0Director: "DIR-01",
      p1Damage: 26,
      p0Resources: 1,
      p1Resources: 0,
      p0Hand: ["KIN-08"],
    });
    const crusher = makeUnitInstance(30, numId("LOG-06"), 4, FORMAT, false);
    const sentinel = makeUnitInstance(31, numId("CYB-01"), 4, FORMAT, true);

    state.players[0].surface.push(crusher);
    state.players[1].surface.push(sentinel);

    const obs1 = redactStateForPlayer(state, 0);
    const legal1 = getLegalActions(state, FORMAT);
    const move1 = hybrid.chooseAction(obs1, legal1, puzzleBudget, FORMAT);

    expect(move1.type).toBe("PLAY_CARD");

    const s2 = step(state, move1, FORMAT);
    const s3 = step(s2, { type: "PASS" }, FORMAT);
    const obs3 = redactStateForPlayer(s3, 0);
    const legal3 = getLegalActions(s3, FORMAT);
    const move3 = hybrid.chooseAction(obs3, legal3, puzzleBudget, FORMAT);
    const s4 = step(s3, move3, FORMAT);

    expect(s4.phase).toBe("GAME_OVER");
    expect(s4.winner).toBe(0);
  });

  it("Puzzle 3b: Priority claim timing wins next-round race", () => {
    // Both Colonies at 4 HP remaining (26 dmg), both hands empty, 0 ready resources.
    // Both players have an exhausted 5/5 Orbital unit (KIN-13).
    // Opponent currently holds Priority (priorityPlayer = 1, priorityClaimedBy = null).
    // P0 must CLAIM_PRIORITY so P0 attacks first next round for lethal instead of passing and dying!
    const state = makePuzzleState({
      p0Damage: 26,
      p1Damage: 26,
      p0Resources: 0,
      p1Resources: 0,
      priorityPlayer: 1,
      activePlayer: 0,
    });
    state.players[0].orbital.push(makeUnitInstance(40, numId("KIN-13"), 4, FORMAT, true));
    state.players[1].orbital.push(makeUnitInstance(41, numId("KIN-13"), 4, FORMAT, true));

    const obs = redactStateForPlayer(state, 0);
    const legal = getLegalActions(state, FORMAT);
    const move = hybrid.chooseAction(obs, legal, puzzleBudget, FORMAT);

    expect(move.type).toBe("CLAIM_PRIORITY");
  });

  it("Puzzle 4: Forced survival block when opponent threatens open-board lethal", () => {
    // P0 Colony at 5 HP remaining (25 dmg), Opponent Colony at 12 HP remaining (18 dmg).
    // Opponent has ready LOG-06 (6/7 SURFACE OVERWHELM) threatening immediate 6-dmg lethal!
    // P0 has 1 ready resource, CYB-01 (0/4 cost 1 SURFACE SENTINEL) in hand,
    // and a ready KIN-02 (1/2 ORBITAL) on board.
    // Any action other than playing CYB-01 lets opponent kill P0 immediately.
    const state = makePuzzleState({
      p0Colony: "COL-03",
      p0Director: "DIR-05",
      p0Damage: 25,
      p1Damage: 18,
      p0Resources: 1,
      p1Resources: 0,
      p0Hand: ["CYB-01"],
    });
    state.players[0].orbital.push(makeUnitInstance(50, numId("KIN-02"), 4, FORMAT, false));
    state.players[1].surface.push(makeUnitInstance(51, numId("LOG-06"), 4, FORMAT, false));

    const obs = redactStateForPlayer(state, 0);
    const legal = getLegalActions(state, FORMAT);
    const move = hybrid.chooseAction(obs, legal, puzzleBudget, FORMAT);

    expect(move.type).toBe("PLAY_CARD");
    if (move.type === "PLAY_CARD") {
      expect(move.handIndex).toBe(0);
    }
  });
});

describe("Gate 4 — Paired-Seed Bot Strength Hierarchy", () => {
  it("GreedyHeuristicBot decisively defeats RandomBot (> 65% win rate, 0 anomalies)", () => {
    const greedy = new GreedyHeuristicBot();
    const random = new RandomBot();
    const seeds = [101, 102, 103, 104, 105, 106];

    const report = runGauntlet({
      botA: greedy,
      botB: random,
      format: FORMAT,
      decks: STARTER_DECKS,
      seeds,
      budgetA: { maxIterations: 1, maxMs: 20 },
      budgetB: { maxIterations: 1, maxMs: 20 },
    });

    expect(report.anomaliesCount).toBe(0);
    expect(report.totalGames).toBe(seeds.length * 2);
    expect(report.winRateA).toBeGreaterThan(0.65);
  });

  it("HybridIsmctsBot outperforms GreedyHeuristicBot (> 50% win rate in paired-seed matches)", () => {
    const hybrid = new HybridIsmctsBot();
    const greedy = new GreedyHeuristicBot();
    const seeds = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012];

    const report = runGauntlet({
      botA: hybrid,
      botB: greedy,
      format: FORMAT,
      decks: STARTER_DECKS,
      seeds,
      budgetA: { maxIterations: 48, maxMs: 45 },
      budgetB: { maxIterations: 1, maxMs: 45 },
    });

    expect(report.anomaliesCount).toBe(0);
    expect(report.totalGames).toBe(seeds.length * 2);
    expect(report.winRateA).toBeGreaterThan(0.5);
  }, 30_000);
});
