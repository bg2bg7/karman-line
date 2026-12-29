import { describe, expect, it } from "vitest";
import type { CardMech, ColonyCardMech, DirectorCardMech, EventCardMech, UnitCardMech } from "@game/cards";
import {
  DEFAULT_RULES_FLAGS,
  ENGINE_SEMVER,
  cloneState,
  compileFormat,
  computeEffectiveCost,
  createMatch,
  decodeReplayFromBase64Url,
  encodeReplayToBase64Url,
  getLegalActions,
  getUnitArmor,
  getUnitAtk,
  getUnitMaxHp,
  getUnitRemainingHp,
  getUnitRestore,
  hashGameState,
  nextInt,
  nextUint32,
  redactStateForPlayer,
  seedPrng,
  sha256Hex,
  shuffleInPlace,
  step,
  unitHasKeyword,
  verifyReplay,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type MatchReplay,
  type MatchSetupConfig,
  type PlayerId,
} from "../index.js";

function buildFixtureCards(): CardMech[] {
  const colK: ColonyCardMech = { id: "COL-K", cardType: "COLONY", aspects: ["KINETIC"], hp: 30 };
  const colC: ColonyCardMech = { id: "COL-C", cardType: "COLONY", aspects: ["CYBERNETICS"], hp: 30 };

  const dirKDom: DirectorCardMech = {
    id: "DIR-KDOM",
    cardType: "DIRECTOR",
    aspects: ["KINETIC", "DOMINION"],
    deployCost: 4,
    arena: "SURFACE",
    atk: 4,
    hp: 4,
    primitives: ["RAID_1"],
    commandAction: {
      timing: "COMMAND_ACTION",
      cost: { resourceCost: 1, exhaustDirector: true },
      targetSlots: [{ slot: 0, scope: "FRIENDLY_UNIT" }],
      effects: [{ op: "MODIFY_TEMP_STATS", atkDelta: 1, hpDelta: 0, target: { kind: "SLOT", slot: 0 } }],
    },
    onAttack: {
      timing: "ON_ATTACK",
      effects: [{ op: "DEAL_DAMAGE", amount: 1, target: { kind: "ENEMY_COLONY" } }],
    },
  };

  const dirCSym: DirectorCardMech = {
    id: "DIR-CSYM",
    cardType: "DIRECTOR",
    aspects: ["CYBERNETICS", "SYMBIOSIS"],
    deployCost: 5,
    arena: "SURFACE",
    atk: 4,
    hp: 6,
    primitives: ["ARMOR_1"],
    commandAction: {
      timing: "COMMAND_ACTION",
      condition: { op: "CONTROLS_UNIT", keyword: "SHIELDED" },
      cost: { resourceCost: 1, exhaustDirector: true },
      effects: [{ op: "DRAW_CARDS", count: 1, thenDiscard: 1 }],
    },
    onAttack: {
      timing: "ON_ATTACK",
      targetSlots: [{ slot: 0, scope: "FRIENDLY_UNIT", filter: { excludeDirector: true } }],
      effects: [{ op: "GRANT_SHIELD", target: { kind: "SLOT", slot: 0 } }],
    },
  };

  const units: UnitCardMech[] = [
    {
      id: "U-VANILLA",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 2,
      hp: 2,
      primitives: [],
    },
    {
      id: "U-ORBITAL",
      cardType: "UNIT",
      cost: 1,
      aspects: ["KINETIC"],
      arena: "ORBITAL",
      atk: 2,
      hp: 2,
      primitives: [],
    },
    {
      id: "U-SENTINEL",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 1,
      hp: 4,
      primitives: ["SENTINEL"],
    },
    {
      id: "U-SHIELD",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 2,
      hp: 2,
      primitives: ["SHIELDED"],
    },
    {
      id: "U-OVERWHELM",
      cardType: "UNIT",
      cost: 2,
      aspects: ["KINETIC"],
      arena: "SURFACE",
      atk: 5,
      hp: 3,
      primitives: ["OVERWHELM"],
    },
    {
      id: "U-AMBUSH",
      cardType: "UNIT",
      cost: 2,
      aspects: ["KINETIC"],
      arena: "SURFACE",
      atk: 3,
      hp: 2,
      primitives: ["AMBUSH"],
    },
    {
      id: "U-SABOTEUR",
      cardType: "UNIT",
      cost: 2,
      aspects: ["KINETIC"],
      arena: "SURFACE",
      atk: 3,
      hp: 3,
      primitives: ["SABOTEUR"],
    },
    {
      id: "U-ELUSIVE",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 2,
      hp: 2,
      primitives: ["ELUSIVE"],
    },
    {
      id: "U-ELUSIVE-SENTINEL",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "SURFACE",
      atk: 1,
      hp: 3,
      primitives: ["ELUSIVE", "SENTINEL"],
    },
    {
      id: "U-ARMOR2",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "SURFACE",
      atk: 2,
      hp: 4,
      primitives: ["ARMOR_2"],
    },
    {
      id: "U-RAID-RESTORE",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "SURFACE",
      atk: 2,
      hp: 3,
      primitives: ["RAID_1", "RESTORE_2"],
    },
    {
      id: "U-ONDEFEAT-BURN",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 1,
      hp: 1,
      primitives: [],
      trigger: {
        timing: "ON_DEFEAT",
        effects: [{ op: "DEAL_DAMAGE", amount: 2, target: { kind: "ENEMY_COLONY" } }],
      },
    },
    {
      id: "U-ONDEFEAT-ORB",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "ORBITAL",
      atk: 1,
      hp: 1,
      primitives: [],
      trigger: {
        timing: "ON_DEFEAT",
        effects: [{ op: "DEAL_DAMAGE", amount: 5, target: { kind: "ENEMY_COLONY" } }],
      },
    },
    {
      id: "U-ONATTACK-KILL",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "SURFACE",
      atk: 3,
      hp: 3,
      primitives: [],
      trigger: {
        timing: "ON_ATTACK",
        targetSlots: [{ slot: 0, scope: "ENEMY_UNIT" }],
        effects: [{ op: "DEFEAT_UNIT", target: { kind: "SLOT", slot: 0 } }],
      },
    },
    {
      id: "U-TOKEN-MAKER",
      cardType: "UNIT",
      cost: 1,
      aspects: [],
      arena: "SURFACE",
      atk: 1,
      hp: 1,
      primitives: [],
      trigger: {
        timing: "ON_PLAY",
        effects: [
          { op: "CREATE_TOKENS", token: "DRONE", count: 3 },
          { op: "CREATE_TOKENS", token: "MICROSAT", count: 2 },
        ],
      },
    },
    {
      id: "U-SUB20",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "ORBITAL",
      atk: 3,
      hp: 3,
      primitives: ["SABOTEUR"],
      trigger: {
        timing: "ON_ATTACK",
        targetSlots: [{ slot: 0, scope: "ENEMY_UNIT_OR_RESOURCE", filter: { maxCost: 3 } }],
        effects: [{ op: "EXHAUST_UNITS", target: { kind: "SLOT", slot: 0 } }],
      },
    },
    {
      id: "U-OPT-SAC",
      cardType: "UNIT",
      cost: 2,
      aspects: [],
      arena: "SURFACE",
      atk: 3,
      hp: 4,
      primitives: [],
      trigger: {
        timing: "ON_ATTACK",
        optional: true,
        condition: { op: "OPTIONAL_COST_PAID", costKind: "DEFEAT_FRIENDLY_UNIT", filter: { isDrone: true } },
        cost: { optionalCost: { kind: "DEFEAT_FRIENDLY_UNIT", filter: { isDrone: true } } },
        effects: [{ op: "MODIFY_TEMP_STATS", atkDelta: 2, hpDelta: 2, target: { kind: "SELF" } }],
      },
    },
    {
      id: "U-ASPECT-HEAVY",
      cardType: "UNIT",
      cost: 2,
      aspects: ["KINETIC", "KINETIC", "SUBVERSION"],
      arena: "SURFACE",
      atk: 4,
      hp: 4,
      primitives: [],
    },
  ];

  const events: EventCardMech[] = [
    {
      id: "E-PING",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [{ slot: 0, scope: "ANY_UNIT" }],
        effects: [
          {
            op: "DEAL_DAMAGE",
            amount: 2,
            arenaBonus: { arena: "ORBITAL", amount: 2 },
            target: { kind: "SLOT", slot: 0 },
          },
        ],
      },
    },
    {
      id: "E-PATCH",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [{ slot: 0, scope: "ANY_UNIT_OR_FRIENDLY_COLONY" }],
        effects: [
          { op: "HEAL_DAMAGE", amount: 3, colonyAmount: 2, target: { kind: "SLOT", slot: 0 } },
        ],
      },
    },
    {
      id: "E-BULLDOZE",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [
          { slot: 0, scope: "FRIENDLY_UNIT", filter: { arena: "SURFACE" } },
          { slot: 1, scope: "ENEMY_UNIT", filter: { arena: "SURFACE" } },
        ],
        effects: [
          { op: "DEAL_DAMAGE", amount: "SOURCE_ATK", sourceSlot: 0, target: { kind: "SLOT", slot: 1 } },
        ],
      },
    },
    {
      id: "E-BLACKOUT",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [
          { slot: 0, scope: "ENEMY_UNIT", minCount: 0, maxCount: 2, filter: { sameArenaGroup: true } },
        ],
        effects: [{ op: "EXHAUST_UNITS", target: { kind: "SLOT", slot: 0 } }],
      },
    },
    {
      id: "E-BOUNCE",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [{ slot: 0, scope: "ANY_UNIT" }],
        effects: [{ op: "BOUNCE_UNIT", target: { kind: "SLOT", slot: 0 }, costDiscountThisRound: 1 }],
      },
    },
    {
      id: "E-TAX-DRAW",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        effects: [{ op: "DRAW_CARDS", count: 1, taxOpponentEvents: 2 }],
      },
    },
    {
      id: "E-RAMP-READY-EXHAUST",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        effects: [
          { op: "RAMP_TOP_DECK", exhausted: true },
          { op: "READY_RESOURCES", count: 1 },
          { op: "EXHAUST_ENEMY_RES", count: 1 },
        ],
      },
    },
    {
      id: "E-BUFF-TEMP",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [{ slot: 0, scope: "FRIENDLY_UNIT" }],
        effects: [
          { op: "MODIFY_TEMP_STATS", atkDelta: 2, hpDelta: 1, target: { kind: "SLOT", slot: 0 } },
          { op: "GRANT_TEMP_KEYWORD", keyword: "OVERWHELM", target: { kind: "SLOT", slot: 0 } },
          { op: "GRANT_TEMP_KEYWORD", keyword: "ARMOR_1", target: { kind: "SLOT", slot: 0 } },
          { op: "ADD_COUNTERS", count: 1, target: { kind: "SLOT", slot: 0 } },
        ],
      },
    },
    {
      id: "E-BOTH-ARENAS",
      cardType: "EVENT",
      cost: 1,
      aspects: [],
      ability: {
        timing: "EVENT",
        targetSlots: [{ slot: 0, scope: "ENEMY_UNIT" }],
        effects: [
          {
            op: "DEAL_DAMAGE",
            amount: 2,
            conditionalAmount: { condition: { op: "CONTROLS_BOTH_ARENAS" }, amount: 4 },
            target: { kind: "SLOT", slot: 0 },
          },
        ],
      },
    },
    {
      id: "E-BOTH-COLONIES",
      cardType: "EVENT",
      cost: 0,
      aspects: [],
      ability: {
        timing: "EVENT",
        effects: [
          { op: "DEAL_DAMAGE", amount: 30, target: { kind: "FRIENDLY_COLONY" } },
          { op: "DEAL_DAMAGE", amount: 30, target: { kind: "ENEMY_COLONY" } },
        ],
      },
    },
  ];

  return [colK, colC, dirKDom, dirCSym, ...units, ...events];
}

function makeTestFormat(): CompiledFormat {
  return compileFormat({
    formatId: "test-format",
    formatHash: "test-hash-0001",
    rulesFlags: DEFAULT_RULES_FLAGS,
    cards: buildFixtureCards(),
  });
}

function makeDefaultConfig(): MatchSetupConfig {
  const deck = Array.from({ length: 40 }, () => "U-VANILLA");
  return {
    seed: 42,
    players: [
      {
        name: "P0",
        isBot: true,
        colonyId: "COL-K",
        directorId: "DIR-KDOM",
        mainDeck: deck.slice(),
      },
      {
        name: "P1",
        isBot: true,
        colonyId: "COL-C",
        directorId: "DIR-CSYM",
        mainDeck: deck.slice(),
      },
    ],
  };
}

function skipSetup(state: GameState, format: CompiledFormat): GameState {
  let s = state;
  while (s.phase === "SETUP_MULLIGAN") {
    s = step(s, { type: "KEEP_HAND" }, format);
  }
  while (s.phase === "SETUP_RESOURCES") {
    s = step(s, { type: "SETUP_RESOURCE", cardIndices: [0, 1] }, format);
  }
  return s;
}

describe("PRNG & Format Compilation", () => {
  it("produces deterministic streams from sfc32 and unbiased shuffle", () => {
    const r1 = seedPrng(12345);
    const r2 = seedPrng(12345);
    for (let i = 0; i < 50; i++) {
      expect(nextUint32(r1)).toBe(nextUint32(r2));
    }
    for (let i = 0; i < 100; i++) {
      const v = nextInt(r1, 7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
    const a = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const b = a.slice();
    shuffleInPlace(seedPrng(99), a);
    shuffleInPlace(seedPrng(99), b);
    expect(a).toEqual(b);
    expect(a.slice().sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("compiles format lexicographically and appends DRONE and MICROSAT tokens", () => {
    const format = makeTestFormat();
    expect(format.engineSemver).toBe(ENGINE_SEMVER);
    const nonTokens = format.cardsByNumId.slice(0, format.droneNumId);
    for (let i = 1; i < nonTokens.length; i++) {
      expect(nonTokens[i - 1]!.id < nonTokens[i]!.id).toBe(true);
    }
    expect(format.cardsByNumId[format.droneNumId]!.id).toBe("DRONE");
    expect(format.cardsByNumId[format.microsatNumId]!.id).toBe("MICROSAT");
    expect(format.idToNumId["DRONE"]).toBe(format.droneNumId);
    expect(format.idToNumId["MICROSAT"]).toBe(format.microsatNumId);
  });
});

describe("Setup, Mulligan, Aspect Penalty Math, & Regroup", () => {
  it("runs SETUP_MULLIGAN and SETUP_RESOURCES into Round 1 ACTION", () => {
    const format = makeTestFormat();
    const s0 = createMatch(format, makeDefaultConfig());
    expect(s0.phase).toBe("SETUP_MULLIGAN");
    expect(s0.players[0].hand.length).toBe(6);
    expect(s0.players[1].hand.length).toBe(6);
    expect(s0.players[0].deck.length).toBe(34);

    // First player mulligans, second keeps
    const s1 = step(s0, { type: "MULLIGAN" }, format);
    expect(s1.players[s0.activePlayer].hand.length).toBe(6);
    expect(s1.players[s0.activePlayer].deck.length).toBe(34);
    const s2 = step(s1, { type: "KEEP_HAND" }, format);
    expect(s2.phase).toBe("SETUP_RESOURCES");
    expect(getLegalActions(s2, format).length).toBe(15); // C(6, 2)

    const s3 = step(s2, { type: "SETUP_RESOURCE", cardIndices: [0, 5] }, format);
    const s4 = step(s3, { type: "SETUP_RESOURCE", cardIndices: [1, 2] }, format);
    expect(s4.phase).toBe("ACTION");
    expect(s4.round).toBe(1);
    expect(s4.activePlayer).toBe(s4.priorityPlayer);
    expect(s4.players[0].totalResources).toBe(2);
    expect(s4.players[0].readyResources).toBe(2);
    expect(s4.players[0].hand.length).toBe(4);
    expect(s4.players[1].totalResources).toBe(2);
    expect(s4.players[1].hand.length).toBe(4);
  });

  it("computes greedy minimum-penalty aspect cost, discount, and event tax", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    // P0 has COL-K (K) + DIR-KDOM (K, Dom) => multiset { K, K, Dom }
    // U-ASPECT-HEAVY: cost 2, aspects [K, K, S] -> 2 matched K, 1 unmatched S (+2) = 4
    const heavyId = format.idToNumId["U-ASPECT-HEAVY"]!;
    expect(computeEffectiveCost(s, 0, heavyId, format)).toBe(4);

    // P1 has COL-C (C) + DIR-CSYM (C, Sym) => 0 matched out of [K, K, S] -> +6 = 8
    expect(computeEffectiveCost(s, 1, heavyId, format)).toBe(8);

    // Discount & Event tax (floored at 0)
    const s2 = cloneState(s);
    s2.players[0].nextPlayDiscount = { cardNumId: heavyId, amount: 10 };
    expect(computeEffectiveCost(s2, 0, heavyId, format)).toBe(0);

    const pingId = format.idToNumId["E-PING"]!;
    s2.players[0].eventCostTaxThisRound = 2;
    expect(computeEffectiveCost(s2, 0, pingId, format)).toBe(3);
  });

  it("enforces max hand size 7 in Regroup, resource step, and cleanup", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const pPrio = s.priorityPlayer;
    const pOther = (1 - pPrio) as PlayerId;
    // Give priority player 7 cards so drawing 2 puts them at 9 -> must discard 2
    const vanillaId = format.idToNumId["U-VANILLA"]!;
    s.players[pPrio].hand = [vanillaId, vanillaId, vanillaId, vanillaId, vanillaId, vanillaId, vanillaId];
    s.players[pOther].hand = [vanillaId];
    s.players[pPrio].eventCostTaxThisRound = 2;

    // Claim priority + pass -> enters REGROUP_DISCARD
    let cur = step(s, { type: "CLAIM_PRIORITY" }, format);
    cur = step(cur, { type: "PASS" }, format);
    expect(cur.phase).toBe("REGROUP_DISCARD");
    expect(cur.activePlayer).toBe(pPrio);
    expect(cur.pendingDiscardCount).toBe(2);

    cur = step(cur, { type: "DISCARD_CARD", handIndex: 0 }, format);
    expect(cur.phase).toBe("REGROUP_DISCARD");
    expect(cur.pendingDiscardCount).toBe(1);
    cur = step(cur, { type: "DISCARD_CARD", handIndex: 0 }, format);
    expect(cur.phase).toBe("REGROUP_RESOURCE");
    expect(cur.players[pPrio].hand.length).toBe(7);

    cur = step(cur, { type: "REGROUP_RESOURCE", handIndex: 0 }, format);
    cur = step(cur, { type: "SKIP_RESOURCE" }, format);
    expect(cur.phase).toBe("ACTION");
    expect(cur.round).toBe(2);
    expect(cur.players[pPrio].totalResources).toBe(3);
    expect(cur.players[pPrio].readyResources).toBe(3);
    expect(cur.players[pPrio].eventCostTaxThisRound).toBe(0);
    expect(cur.priorityPlayer).toBe(pPrio);
  });

  it("deals 3 fatigue damage per missing card on empty deck draw and uses Priority tiebreak on simultaneous lethal", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    s.players[0].deck = [];
    s.players[1].deck = [];
    s.players[0].colonyDamage = 25;
    s.players[1].colonyDamage = 25;

    // Two consecutive passes -> Regroup draws 2 cards each -> 6 fatigue damage each -> both >= 30
    let cur = step(s, { type: "PASS" }, format);
    cur = step(cur, { type: "PASS" }, format);
    expect(cur.phase).toBe("GAME_OVER");
    expect(cur.winner).toBe(s.priorityPlayer);
  });
});

describe("Combat Pipeline & All 9 Keywords", () => {
  it("enforces Sentinel, Saboteur Sentinel bypass & Shield strip, and Elusive protection", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const active = s.activePlayer;
    const opp = (1 - active) as PlayerId;

    const vanillaId = format.idToNumId["U-VANILLA"]!;
    const saboteurId = format.idToNumId["U-SABOTEUR"]!;
    const sentinelId = format.idToNumId["U-SENTINEL"]!;
    const shieldId = format.idToNumId["U-SHIELD"]!;
    const elusiveId = format.idToNumId["U-ELUSIVE"]!;
    const elusiveSentinelId = format.idToNumId["U-ELUSIVE-SENTINEL"]!;

    // Place attackers for active player
    s.players[active].surface.push(
      {
        uid: 100,
        cardNumId: vanillaId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 101,
        cardNumId: saboteurId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
    );

    // Place defenders for opponent: Sentinel (uid 200), Shielded (uid 201), same-round Elusive (uid 202), same-round Elusive+Sentinel (uid 203)
    s.players[opp].surface.push(
      {
        uid: 200,
        cardNumId: sentinelId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 201,
        cardNumId: shieldId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: true,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 202,
        cardNumId: elusiveId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: s.round, // Same round -> Elusive active!
      },
      {
        uid: 203,
        cardNumId: elusiveSentinelId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: s.round,
      },
    );

    const legal = getLegalActions(s, format);
    const vanillaAttacks = legal.filter((a) => a.type === "ATTACK" && a.attackerUid === 100);
    // Non-Saboteur MUST target non-Elusive Sentinel uid=200 only
    expect(vanillaAttacks).toEqual([
      { type: "ATTACK", attackerUid: 100, defender: { kind: "UNIT", uid: 200 } },
    ]);

    const saboteurAttacks = legal.filter((a) => a.type === "ATTACK" && a.attackerUid === 101);
    // Saboteur bypasses Sentinel, can hit 200, 201, Colony, but STILL cannot hit same-round Elusive 202 or 203!
    expect(saboteurAttacks).toEqual([
      { type: "ATTACK", attackerUid: 101, defender: { kind: "UNIT", uid: 200 } },
      { type: "ATTACK", attackerUid: 101, defender: { kind: "UNIT", uid: 201 } },
      { type: "ATTACK", attackerUid: 101, defender: { kind: "COLONY" } },
    ]);

    // Saboteur attacks Shielded 2/2 (uid 201): strips shield pre-combat, then deals 3 damage -> kills it!
    const afterSab = step(
      s,
      { type: "ATTACK", attackerUid: 101, defender: { kind: "UNIT", uid: 201 } },
      format,
    );
    expect(afterSab.players[opp].surface.find((u) => u.uid === 201)).toBeUndefined();
    expect(afterSab.players[opp].discard).toContain(shieldId);
  });

  it("handles Overwhelm carry-over, Shield blocking Overwhelm, Armor, Raid, and Restore", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const active = s.activePlayer;
    const opp = (1 - active) as PlayerId;

    const overwhelmId = format.idToNumId["U-OVERWHELM"]!; // 5/3 Overwhelm
    const vanillaId = format.idToNumId["U-VANILLA"]!; // 2/2
    const shieldId = format.idToNumId["U-SHIELD"]!; // 2/2 Shielded
    const armor2Id = format.idToNumId["U-ARMOR2"]!; // 2/4 Armor 2
    const raidRestoreId = format.idToNumId["U-RAID-RESTORE"]!; // 2/3 Raid 1 Restore 2

    s.players[active].colonyDamage = 1; // Restore 2 should cap at 0 damage (30 HP)
    s.players[active].surface.push(
      {
        uid: 10,
        cardNumId: overwhelmId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 11,
        cardNumId: raidRestoreId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
    );
    s.players[opp].surface.push(
      {
        uid: 20,
        cardNumId: vanillaId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 21,
        cardNumId: shieldId,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: true,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 22,
        cardNumId: armor2Id,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
    );

    // 1. Overwhelm 5/3 attacks 2/2 -> 3 excess damage to enemy Colony
    const s1 = step(
      s,
      { type: "ATTACK", attackerUid: 10, defender: { kind: "UNIT", uid: 20 } },
      format,
    );
    expect(s1.players[opp].colonyDamage).toBe(3);

    // 2. Overwhelm 5/3 attacks Shielded 2/2 -> Shield absorbs, 0 excess to Colony
    const s2 = step(
      s,
      { type: "ATTACK", attackerUid: 10, defender: { kind: "UNIT", uid: 21 } },
      format,
    );
    expect(s2.players[opp].colonyDamage).toBe(0);
    expect(s2.players[opp].surface.find((u) => u.uid === 21)?.hasShield).toBe(false);
    expect(s2.players[opp].surface.find((u) => u.uid === 21)?.damage).toBe(0);

    // 3. Raid 1 + Restore 2 (2/3 -> 3 atk attacking) attacks Armor 2 (2/4) -> deals 3-2=1 dmg, heals colony to 0
    expect(getUnitAtk(s.players[active].surface[1]!, format, true)).toBe(3);
    expect(getUnitAtk(s.players[active].surface[1]!, format, false)).toBe(2);
    expect(getUnitRestore(s.players[active].surface[1]!, format)).toBe(2);
    expect(getUnitArmor(s.players[opp].surface[2]!, format)).toBe(2);

    const s3 = step(
      s,
      { type: "ATTACK", attackerUid: 11, defender: { kind: "UNIT", uid: 22 } },
      format,
    );
    expect(s3.players[active].colonyDamage).toBe(0);
    expect(s3.players[opp].surface.find((u) => u.uid === 22)?.damage).toBe(1);
    expect(s3.enemyUnitDamagedThisRound[active]).toBe(true);
  });

  it("handles Ambush PENDING_AMBUSH sub-phase and terminates combat early if On Attack removes defender", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const active = s.activePlayer;
    const opp = (1 - active) as PlayerId;

    const ambushId = format.idToNumId["U-AMBUSH"]!;
    const vanillaId = format.idToNumId["U-VANILLA"]!;
    const killId = format.idToNumId["U-ONATTACK-KILL"]!;

    s.players[active].readyResources = 5;
    s.players[active].hand = [ambushId];
    s.players[opp].surface.push({
      uid: 50,
      cardNumId: vanillaId,
      damage: 0,
      plusOneCounters: 0,
      tempAtkMod: 0,
      tempHpMod: 0,
      tempKeywordsMask: 0,
      tempArmorMod: 0,
      hasShield: false,
      exhausted: false,
      enteredRound: 0,
    });

    const s1 = step(s, { type: "PLAY_CARD", handIndex: 0 }, format);
    expect(s1.phase).toBe("PENDING_AMBUSH");
    expect(s1.activePlayer).toBe(active);
    const ambushLegal = getLegalActions(s1, format);
    expect(ambushLegal).toContainEqual({ type: "SKIP_AMBUSH" });
    expect(ambushLegal).toContainEqual({ type: "AMBUSH_ATTACK", defenderUid: 50 });

    const s2 = step(s1, { type: "AMBUSH_ATTACK", defenderUid: 50 }, format);
    expect(s2.phase).toBe("ACTION");
    expect(s2.activePlayer).toBe(opp);
    expect(s2.players[opp].surface.length).toBe(0); // 3/2 killed 2/2 (and died too)
    expect(s2.players[active].surface.length).toBe(0);

    // On Attack removes defender -> combat ends without attacker taking back-damage
    const sKill = cloneState(s);
    sKill.players[active].surface.push({
      uid: 60,
      cardNumId: killId,
      damage: 0,
      plusOneCounters: 0,
      tempAtkMod: 0,
      tempHpMod: 0,
      tempKeywordsMask: 0,
      tempArmorMod: 0,
      hasShield: false,
      exhausted: false,
      enteredRound: 0,
    });
    const afterKill = step(
      sKill,
      {
        type: "ATTACK",
        attackerUid: 60,
        defender: { kind: "UNIT", uid: 50 },
        targets: [{ kind: "UNIT", uid: 50 }],
      },
      format,
    );
    expect(afterKill.players[opp].surface.length).toBe(0);
    expect(afterKill.players[active].surface.find((u) => u.uid === 60)?.damage).toBe(0);
  });
});

describe("All 14 AST Opcodes, Director Lifecycle, & On Defeat Ordering", () => {
  it("tests Director deploy (ready, no resource exhaust), defeat return to Command Zone, and Command Action", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const p0: PlayerId = 0;
    s.activePlayer = p0;
    s.players[p0].totalResources = 4;
    s.players[p0].readyResources = 1; // Only 1 ready, but totalResources=4 meets deployCost=4!

    // Deploy Director (1st time): does NOT exhaust resources, enters READY
    const s1 = step(s, { type: "DEPLOY_DIRECTOR" }, format);
    expect(s1.players[p0].readyResources).toBe(1);
    expect(s1.players[p0].directorInCommand).toBe(false);
    expect(s1.players[p0].directorDeployCount).toBe(1);
    expect(s1.players[p0].surface.length).toBe(1);
    const dirUnit = s1.players[p0].surface[0]!;
    expect(dirUnit.exhausted).toBe(false);

    // Bounce cannot bounce a Director!
    const bounceId = format.idToNumId["E-BOUNCE"]!;
    s1.activePlayer = p0;
    s1.players[p0].hand = [bounceId];
    const s2 = step(
      s1,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: dirUnit.uid }] },
      format,
    );
    expect(s2.players[p0].surface.length).toBe(1);

    // Defeat Director -> returns to Command Zone EXHAUSTED, cannot redeploy at totalResources=4 (needs deployCost+2 = 6)
    const s3 = cloneState(s2);
    s3.activePlayer = p0;
    s3.players[p0].readyResources = 5;
    const pingId = format.idToNumId["E-PING"]!;
    s3.players[p0].hand = [pingId, pingId];
    let cur = step(
      s3,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: dirUnit.uid }] },
      format,
    );
    cur.activePlayer = p0;
    cur = step(
      cur,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: dirUnit.uid }] },
      format,
    );
    expect(cur.players[p0].surface.length).toBe(0);
    expect(cur.players[p0].directorInCommand).toBe(true);
    expect(cur.players[p0].directorExhausted).toBe(true);
    expect(cur.players[p0].directorDeployCount).toBe(1);
    cur.activePlayer = p0;
    expect(getLegalActions(cur, format).some((a) => a.type === "DEPLOY_DIRECTOR")).toBe(false);

    // At totalResources = deployCost + 2 (6), Director CAN redeploy a 2nd time without exhausting resources!
    cur.players[p0].totalResources = 6;
    cur.players[p0].readyResources = 0;
    expect(getLegalActions(cur, format).some((a) => a.type === "DEPLOY_DIRECTOR")).toBe(true);
    const s4 = step(cur, { type: "DEPLOY_DIRECTOR" }, format);
    expect(s4.players[p0].directorDeployCount).toBe(2);
    expect(s4.players[p0].directorInCommand).toBe(false);
    expect(s4.players[p0].surface.length).toBe(1);

    // Defeat Director a 2nd time -> returns to Command Zone, CANNOT deploy a 3rd time even with 10 resources
    const dirUnit2 = s4.players[p0].surface[0]!;
    s4.activePlayer = p0;
    s4.players[p0].totalResources = 10;
    s4.players[p0].readyResources = 10;
    s4.players[p0].hand = [pingId, pingId];
    let cur2 = step(
      s4,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: dirUnit2.uid }] },
      format,
    );
    cur2.activePlayer = p0;
    cur2 = step(
      cur2,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: dirUnit2.uid }] },
      format,
    );
    expect(cur2.players[p0].directorInCommand).toBe(true);
    expect(cur2.players[p0].directorDeployCount).toBe(2);
    cur2.activePlayer = p0;
    expect(getLegalActions(cur2, format).some((a) => a.type === "DEPLOY_DIRECTOR")).toBe(false);
  });

  it("supports Partial Mulligan (0..6 indices), 1-slot Capacitor auto-spend/reset, and Player 2 Delta-V Cell", () => {
    const format = makeTestFormat();
    const s0 = createMatch(format, makeDefaultConfig());
    const prio = s0.priorityPlayer;
    const second = (1 - prio) as PlayerId;

    // Delta-V Cell: false for Priority player, true for non-Priority player
    expect(s0.players[prio].hasDeltaVCell).toBe(false);
    expect(s0.players[second].hasDeltaVCell).toBe(true);

    // Partial Mulligan: keep indices 0, 2, 4 and redraw indices 1, 3, 5
    const origHand = s0.players[prio].hand.slice();
    const s1 = step(s0, { type: "MULLIGAN", cardIndices: [1, 3, 5] }, format);
    expect(s1.players[prio].hand.length).toBe(6);
    // Kept cards appear first in exact order
    expect(s1.players[prio].hand[0]).toBe(origHand[0]);
    expect(s1.players[prio].hand[1]).toBe(origHand[2]);
    expect(s1.players[prio].hand[2]).toBe(origHand[4]);

    // Advance to ACTION phase
    const actionState = skipSetup(s1, format);

    // Test 1-slot Capacitor: charged to 1 during Regroup if readyResources >= 1, reset to 0 if readyResources === 0
    actionState.players[prio].totalResources = 3;
    actionState.players[prio].readyResources = 2; // >= 1 unspent
    actionState.players[second].totalResources = 3;
    actionState.players[second].readyResources = 0; // 0 unspent -> capacitor must be 0
    actionState.players[second].capacitor = 1; // had capacitor last round, must reset to 0 (no hoarding)

    // Pass twice to trigger Regroup
    let reg = step(actionState, { type: "PASS" }, format);
    reg = step(reg, { type: "PASS" }, format);
    while (reg.phase !== "ACTION") {
      const legal = getLegalActions(reg, format);
      const skip = legal.find((a) => a.type === "SKIP_RESOURCE") ?? legal[0]!;
      reg = step(reg, skip, format);
    }
    expect(reg.players[prio].capacitor).toBe(1);
    expect(reg.players[second].capacitor).toBe(0);

    // Auto-spend Capacitor on Event first (never on Units)
    const pingId = format.idToNumId["E-PING"]!; // cost 1 Neutral Event
    const unitId = format.idToNumId["U-VANILLA"]!; // cost 2 Unit
    reg.activePlayer = prio;
    reg.players[prio].readyResources = 2;
    reg.players[prio].capacitor = 1;
    reg.players[prio].hand = [pingId, unitId];
    // Play Event: auto-spends capacitor (1 -> 0), preserves readyResources = 2!
    const afterEvent = step(
      reg,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "COLONY", player: second }] },
      format,
    );
    expect(afterEvent.players[prio].capacitor).toBe(0);
    expect(afterEvent.players[prio].readyResources).toBe(2);

    // Player 2 Delta-V Cell: auto-consumed when 1 resource short of cost
    afterEvent.activePlayer = second;
    afterEvent.players[second].readyResources = 0;
    afterEvent.players[second].capacitor = 0;
    afterEvent.players[second].hasDeltaVCell = true;
    afterEvent.players[second].hand = [unitId]; // cost 1 (1 short -> consumes Delta-V Cell!)
    const afterDeltaV = step(afterEvent, { type: "PLAY_CARD", handIndex: 0 }, format);
    expect(afterDeltaV.players[second].readyResources).toBe(0);
    expect(afterDeltaV.players[second].hasDeltaVCell).toBe(false);
  });

  it("tests DIR-06 CONTROLS_UNIT(SHIELDED) + DRAW_CARDS(thenDiscard) -> PENDING_DISCARD and auto-skip on empty hand", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const p1: PlayerId = 1; // DIR-CSYM
    s.activePlayer = p1;
    s.players[p1].readyResources = 3;

    // Without a Shielded unit, cannot activate DIR-CSYM
    expect(getLegalActions(s, format).some((a) => a.type === "ACTIVATE_DIRECTOR")).toBe(false);

    // Add a unit with hasShield: true (even though static card U-VANILLA lacks SHIELDED keyword)
    s.players[p1].surface.push({
      uid: 77,
      cardNumId: format.idToNumId["U-VANILLA"]!,
      damage: 0,
      plusOneCounters: 0,
      tempAtkMod: 0,
      tempHpMod: 0,
      tempKeywordsMask: 0,
      tempArmorMod: 0,
      hasShield: true,
      exhausted: false,
      enteredRound: 0,
    });
    expect(getLegalActions(s, format).some((a) => a.type === "ACTIVATE_DIRECTOR")).toBe(true);

    const s1 = step(s, { type: "ACTIVATE_DIRECTOR" }, format);
    expect(s1.phase).toBe("PENDING_DISCARD");
    expect(s1.activePlayer).toBe(p1);
    expect(s1.pendingDiscardCount).toBe(1);
    const s2 = step(s1, { type: "DISCARD_CARD", handIndex: 0 }, format);
    expect(s2.phase).toBe("ACTION");
    expect(s2.activePlayer).toBe(0);

    // Auto-skip if hand empty AND deck empty (fatigue doesn't kill, hand remains empty)
    const sEmpty = cloneState(s);
    sEmpty.players[p1].hand = [];
    sEmpty.players[p1].deck = [];
    const sEmptyAfter = step(sEmpty, { type: "ACTIVATE_DIRECTOR" }, format);
    expect(sEmptyAfter.phase).toBe("ACTION"); // Auto-skipped PENDING_DISCARD!
    expect(sEmptyAfter.players[p1].colonyDamage).toBe(3); // Fatigue damage applied
  });

  it("tests CREATE_TOKENS cap, BOUNCE_UNIT (unit+discount vs token), RAMP/READY/EXHAUST_ENEMY_RES, HEAL, SOURCE_ATK, and canonical 2-target pairs", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const active = s.activePlayer;
    const opp = (1 - active) as PlayerId;

    // CREATE_TOKENS respects maxArenaUnits = 6
    const makerId = format.idToNumId["U-TOKEN-MAKER"]!;
    s.players[active].readyResources = 10;
    s.players[active].hand = [makerId, makerId];
    let cur = step(s, { type: "PLAY_CARD", handIndex: 0 }, format);
    // 1 maker + 3 drones = 4 surface, 2 microsats = 2 orbital
    expect(cur.players[active].surface.length).toBe(4);
    expect(cur.players[active].orbital.length).toBe(2);
    cur.activePlayer = active;
    cur = step(cur, { type: "PLAY_CARD", handIndex: 0 }, format);
    // 4 + 1 maker = 5, then only 1 free slot -> 1 drone spawned (cap 6)
    expect(cur.players[active].surface.length).toBe(6);
    expect(cur.players[active].orbital.length).toBe(4);

    // BOUNCE_UNIT: bouncing a token removes it without adding to hand
    const droneUid = cur.players[active].surface[1]!.uid;
    const makerUid = cur.players[active].surface[0]!.uid;
    const bounceId = format.idToNumId["E-BOUNCE"]!;
    cur.activePlayer = active;
    cur.players[active].hand = [bounceId, bounceId];
    const handBefore = cur.players[active].hand.length;
    cur = step(
      cur,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: droneUid }] },
      format,
    );
    expect(cur.players[active].surface.length).toBe(5);
    expect(cur.players[active].hand.length).toBe(handBefore - 1); // Token did not enter hand

    // Bouncing a real unit returns it to hand with costDiscountThisRound = 1
    cur.activePlayer = active;
    cur = step(
      cur,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: makerUid }] },
      format,
    );
    expect(cur.players[active].hand).toContain(makerId);
    expect(cur.players[active].nextPlayDiscount).toEqual({ cardNumId: makerId, amount: 1 });
    expect(computeEffectiveCost(cur, active, makerId, format)).toBe(0);

    // Canonicalized 2-target pairs with sameArenaGroup (E-BLACKOUT)
    cur.players[opp].surface.push(
      {
        uid: 300,
        cardNumId: format.idToNumId["U-VANILLA"]!,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
      {
        uid: 301,
        cardNumId: format.idToNumId["U-VANILLA"]!,
        damage: 0,
        plusOneCounters: 0,
        tempAtkMod: 0,
        tempHpMod: 0,
        tempKeywordsMask: 0,
        tempArmorMod: 0,
        hasShield: false,
        exhausted: false,
        enteredRound: 0,
      },
    );
    cur.players[opp].orbital.push({
      uid: 302,
      cardNumId: format.idToNumId["U-ORBITAL"]!,
      damage: 0,
      plusOneCounters: 0,
      tempAtkMod: 0,
      tempHpMod: 0,
      tempKeywordsMask: 0,
      tempArmorMod: 0,
      hasShield: false,
      exhausted: false,
      enteredRound: 0,
    });
    cur.activePlayer = active;
    cur.players[active].hand = [format.idToNumId["E-BLACKOUT"]!];
    const blackoutActions = getLegalActions(cur, format).filter((a) => a.type === "PLAY_CARD");
    // 0 targets (1) + 1 target (3) + 2 targets same arena (1: [300, 301]) = 5
    expect(blackoutActions.length).toBe(5);
    const twoTarget = blackoutActions.find((a) => a.targets && a.targets.length === 2);
    expect(twoTarget?.targets).toEqual([
      { kind: "UNIT", uid: 300 },
      { kind: "UNIT", uid: 301 },
    ]);

    // RAMP_TOP_DECK + READY_RESOURCES + EXHAUST_ENEMY_RES
    const rreId = format.idToNumId["E-RAMP-READY-EXHAUST"]!;
    cur.activePlayer = active;
    cur.players[active].hand = [rreId];
    cur.players[active].totalResources = 5;
    cur.players[active].readyResources = 2;
    cur.players[opp].readyResources = 2;
    const deckBefore = cur.players[active].deck.length;
    cur = step(cur, { type: "PLAY_CARD", handIndex: 0 }, format);
    expect(cur.players[active].deck.length).toBe(deckBefore - 1);
    expect(cur.players[active].totalResources).toBe(6);
    // 2 - 1 (cost) + 1 (READY_RESOURCES) = 2 (ramp entered exhausted)
    expect(cur.players[active].readyResources).toBe(2);
    expect(cur.players[opp].readyResources).toBe(1);

    // HEAL_DAMAGE with colonyAmount on ANY_UNIT_OR_FRIENDLY_COLONY
    cur.activePlayer = active;
    cur.players[active].colonyDamage = 5;
    cur.players[active].hand = [format.idToNumId["E-PATCH"]!];
    cur = step(
      cur,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "COLONY", player: active }] },
      format,
    );
    expect(cur.players[active].colonyDamage).toBe(3);

    // BUFF_TEMP (MODIFY_TEMP_STATS, GRANT_TEMP_KEYWORD, ADD_COUNTERS) + SOURCE_ATK (E-BULLDOZE)
    const buffTargetUid = cur.players[active].surface[0]!.uid;
    cur.activePlayer = active;
    cur.players[active].readyResources = 5;
    cur.players[active].hand = [format.idToNumId["E-BUFF-TEMP"]!, format.idToNumId["E-BULLDOZE"]!];
    cur = step(
      cur,
      { type: "PLAY_CARD", handIndex: 0, targets: [{ kind: "UNIT", uid: buffTargetUid }] },
      format,
    );
    const buffed = cur.players[active].surface.find((u) => u.uid === buffTargetUid)!;
    expect(unitHasKeyword(buffed, "OVERWHELM", format)).toBe(true);
    expect(getUnitArmor(buffed, format)).toBe(1);
    expect(getUnitAtk(buffed, format)).toBe(1 + 2 + 1); // Drone 1 + temp 2 + counter 1 = 4
    expect(getUnitMaxHp(buffed, format)).toBe(1 + 1 + 1); // 3
    expect(getUnitRemainingHp(buffed, format)).toBe(3);

    cur.activePlayer = active;
    cur = step(
      cur,
      {
        type: "PLAY_CARD",
        handIndex: 0,
        targets: [
          { kind: "UNIT", uid: buffTargetUid },
          { kind: "UNIT", uid: 300 },
        ],
      },
      format,
    );
    // 4 damage kills 2/2 uid=300
    expect(cur.players[opp].surface.find((u) => u.uid === 300)).toBeUndefined();
  });

  it("tests simultaneous-lethal Priority tiebreak via Event", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    s.players[s.activePlayer].hand = [format.idToNumId["E-BOTH-COLONIES"]!];
    const next = step(s, { type: "PLAY_CARD", handIndex: 0 }, format);
    expect(next.phase).toBe("GAME_OVER");
    expect(next.winner).toBe(s.priorityPlayer);
  });
});

describe("Redaction & Replay Verification", () => {
  it("redacts hidden state while exposing Public Manifest and openDecklists (when enabled)", () => {
    const format = makeTestFormat();
    const s = skipSetup(createMatch(format, makeDefaultConfig()), format);
    const obs0 = redactStateForPlayer(s, 0);
    const serialized = JSON.stringify(obs0);

    expect(obs0.viewer).toBe(0);
    expect(obs0.openDecklists).toBe(true);
    expect(obs0.opponentDecklist).toEqual(s.players[1].startingDeck);
    expect(obs0.self.hand).toEqual(s.players[0].hand);
    expect(obs0.self.deckCount).toBe(s.players[0].deck.length);
    expect(obs0.opponent.handCount).toBe(s.players[1].hand.length);
    expect(obs0.opponent.deckCount).toBe(s.players[1].deck.length);
    expect(obs0.opponent.resourcedCardNumIds).toEqual(s.players[1].resourcedCardNumIds);
    expect("rng" in obs0).toBe(false);
    expect("hand" in obs0.opponent).toBe(false);
    expect("deck" in obs0.self).toBe(false);
    expect("deck" in obs0.opponent).toBe(false);
    expect(serialized).not.toContain('"rng"');
    expect(serialized).not.toContain('"deck"');

    // Hidden List mode (openDecklists: false) omits opponentDecklist
    const obsHidden = redactStateForPlayer(s, 0, false);
    expect(obsHidden.openDecklists).toBe(false);
    expect(obsHidden.opponentDecklist).toBeUndefined();
  });

  it("computes FIPS 180-4 SHA-256, verifies replays, and round-trips base64url deflate-raw", async () => {
    // Standard NIST SHA-256 test vector for "abc"
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );

    const format = makeTestFormat();
    const cfg = makeDefaultConfig();
    let state = createMatch(format, cfg);
    const actions: GameAction[] = [];
    const rng = seedPrng(777);

    for (let i = 0; i < 40 && state.phase !== "GAME_OVER"; i++) {
      const legal = getLegalActions(state, format);
      const act = legal[nextInt(rng, legal.length)]!;
      actions.push(act);
      state = step(state, act, format);
    }

    const replay: MatchReplay = {
      v: 1,
      engineSemver: format.engineSemver,
      formatId: format.formatId,
      formatHash: format.formatHash,
      seed: cfg.seed,
      players: cfg.players,
      actions,
      terminalStateHash: hashGameState(state),
    };

    const verified = verifyReplay(replay, format);
    expect(verified.ok).toBe(true);
    expect(verified.computedHash).toBe(replay.terminalStateHash);

    const encoded = await encodeReplayToBase64Url(replay);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = await decodeReplayFromBase64Url(encoded);
    expect(decoded).toEqual(replay);
  });
});
