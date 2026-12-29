import type {
  Arena,
  Aspect,
  CardMech,
  ColonyCardMech,
  DirectorCardMech,
  Primitive,
  StaticKeyword,
  TokenCardMech,
  UnitCardMech,
} from "@game/cards";
import { nextInt, seedPrng, shuffleInPlace } from "./prng.js";
import {
  KEYWORD_BITS,
  type CompiledFormat,
  type GameState,
  type MatchDeckConfig,
  type MatchSetupConfig,
  type PlayerId,
  type PlayerState,
  type UnitInstance,
} from "./types.js";

export type CombatantCardMech = UnitCardMech | DirectorCardMech | TokenCardMech;

export interface FoundUnit {
  playerId: PlayerId;
  arena: Arena;
  index: number;
  unit: UnitInstance;
}

export function getCardMech(cardNumId: number, format: CompiledFormat): CardMech {
  const card = format.cardsByNumId[cardNumId];
  if (!card) {
    throw new Error(`Invalid cardNumId: ${cardNumId}`);
  }
  return card;
}

function getCombatantCard(unit: UnitInstance, format: CompiledFormat): CombatantCardMech {
  const card = getCardMech(unit.cardNumId, format);
  if (card.cardType !== "UNIT" && card.cardType !== "DIRECTOR" && card.cardType !== "TOKEN") {
    throw new Error(`Card ${card.id} (${card.cardType}) cannot exist as a unit instance`);
  }
  return card;
}

export function getColonyMaxHp(player: PlayerState, format: CompiledFormat): number {
  const card = getCardMech(player.colonyCardNumId, format);
  if (card.cardType !== "COLONY") {
    throw new Error(`Expected COLONY card, got ${card.cardType}`);
  }
  return card.hp;
}

export function getUnitRaid(unit: UnitInstance, format: CompiledFormat): number {
  const card = getCombatantCard(unit, format);
  let raid = 0;
  for (let i = 0; i < card.primitives.length; i++) {
    if (card.primitives[i] === "RAID_1") raid += 1;
    if (card.primitives[i] === "RAID_2") raid += 2;
  }
  return raid;
}

export function getUnitRestore(unit: UnitInstance, format: CompiledFormat): number {
  const card = getCombatantCard(unit, format);
  let restore = 0;
  for (let i = 0; i < card.primitives.length; i++) {
    const p = card.primitives[i];
    if (p === "RESTORE_1") restore += 1;
    else if (p === "RESTORE_2") restore += 2;
  }
  return restore;
}

export function getUnitArmor(unit: UnitInstance, format: CompiledFormat): number {
  const card = getCombatantCard(unit, format);
  let armor = unit.tempArmorMod;
  for (let i = 0; i < card.primitives.length; i++) {
    const p = card.primitives[i];
    if (p === "ARMOR_1") armor += 1;
    else if (p === "ARMOR_2") armor += 2;
  }
  return armor;
}

export function getUnitAtk(
  unit: UnitInstance,
  format: CompiledFormat,
  isAttacking = false,
): number {
  const card = getCombatantCard(unit, format);
  const raidBonus = isAttacking ? getUnitRaid(unit, format) : 0;
  const total = card.atk + unit.plusOneCounters + unit.tempAtkMod + raidBonus;
  return total < 0 ? 0 : total;
}

export function getUnitMaxHp(unit: UnitInstance, format: CompiledFormat): number {
  const card = getCombatantCard(unit, format);
  return card.hp + unit.plusOneCounters + unit.tempHpMod;
}

export function getUnitRemainingHp(unit: UnitInstance, format: CompiledFormat): number {
  return getUnitMaxHp(unit, format) - unit.damage;
}

export function unitHasKeyword(
  unit: UnitInstance,
  keyword: StaticKeyword,
  format: CompiledFormat,
): boolean {
  const bit = KEYWORD_BITS[keyword];
  if ((unit.tempKeywordsMask & bit) !== 0) {
    return true;
  }
  const card = getCombatantCard(unit, format);
  const prims: readonly Primitive[] = card.primitives;
  for (let i = 0; i < prims.length; i++) {
    if (prims[i] === keyword) return true;
  }
  return false;
}

export function getUnitPrintedCost(unit: UnitInstance, format: CompiledFormat): number {
  const card = getCombatantCard(unit, format);
  if (card.cardType === "DIRECTOR") return card.deployCost;
  return card.cost;
}

export function findUnitByUid(state: GameState, uid: number): FoundUnit | null {
  for (let p = 0; p < 2; p++) {
    const player = state.players[p as PlayerId];
    for (let i = 0; i < player.surface.length; i++) {
      const u = player.surface[i]!;
      if (u.uid === uid) {
        return { playerId: p as PlayerId, arena: "SURFACE", index: i, unit: u };
      }
    }
    for (let i = 0; i < player.orbital.length; i++) {
      const u = player.orbital[i]!;
      if (u.uid === uid) {
        return { playerId: p as PlayerId, arena: "ORBITAL", index: i, unit: u };
      }
    }
  }
  return null;
}

export function makeUnitInstance(
  uid: number,
  cardNumId: number,
  round: number,
  format: CompiledFormat,
  exhausted: boolean,
): UnitInstance {
  const card = getCardMech(cardNumId, format);
  let hasShield = false;
  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    for (let i = 0; i < card.primitives.length; i++) {
      if (card.primitives[i] === "SHIELDED") {
        hasShield = true;
        break;
      }
    }
  }
  return {
    uid,
    cardNumId,
    damage: 0,
    plusOneCounters: 0,
    tempAtkMod: 0,
    tempHpMod: 0,
    tempKeywordsMask: 0,
    tempArmorMod: 0,
    hasShield,
    exhausted,
    enteredRound: round,
  };
}

export function cloneUnit(u: UnitInstance): UnitInstance {
  return {
    uid: u.uid,
    cardNumId: u.cardNumId,
    damage: u.damage,
    plusOneCounters: u.plusOneCounters,
    tempAtkMod: u.tempAtkMod,
    tempHpMod: u.tempHpMod,
    tempKeywordsMask: u.tempKeywordsMask,
    tempArmorMod: u.tempArmorMod,
    hasShield: u.hasShield,
    exhausted: u.exhausted,
    enteredRound: u.enteredRound,
  };
}

function cloneUnits(arr: readonly UnitInstance[]): UnitInstance[] {
  const len = arr.length;
  const out = new Array<UnitInstance>(len);
  for (let i = 0; i < len; i++) {
    out[i] = cloneUnit(arr[i]!);
  }
  return out;
}

function clonePlayerState(p: PlayerState): PlayerState {
  return {
    colonyCardNumId: p.colonyCardNumId,
    colonyDamage: p.colonyDamage,
    directorCardNumId: p.directorCardNumId,
    directorInCommand: p.directorInCommand,
    directorExhausted: p.directorExhausted,
    directorDeployedOnce: p.directorDeployedOnce,
    totalResources: p.totalResources,
    readyResources: p.readyResources,
    capacitor: p.capacitor,
    hasDeltaVCell: p.hasDeltaVCell,
    resourcedCardNumIds: p.resourcedCardNumIds.slice(),
    startingDeck: p.startingDeck.slice(),
    hand: p.hand.slice(),
    deck: p.deck.slice(),
    discard: p.discard.slice(),
    surface: cloneUnits(p.surface),
    orbital: cloneUnits(p.orbital),
    eventCostTaxThisRound: p.eventCostTaxThisRound,
    nextPlayDiscount: p.nextPlayDiscount
      ? { cardNumId: p.nextPlayDiscount.cardNumId, amount: p.nextPlayDiscount.amount }
      : null,
    playedOrbitalThisRound: p.playedOrbitalThisRound,
    playedEventThisRound: p.playedEventThisRound,
  };
}

/**
 * Fast custom shallow-array/plain-object state cloner (no structuredClone, no Map/Set).
 */
export function cloneState(state: GameState): GameState {
  return {
    engineSemver: state.engineSemver,
    formatId: state.formatId,
    formatHash: state.formatHash,
    openDecklists: state.openDecklists,
    round: state.round,
    phase: state.phase,
    activePlayer: state.activePlayer,
    priorityPlayer: state.priorityPlayer,
    priorityClaimedBy: state.priorityClaimedBy,
    passedConsecutively: state.passedConsecutively,
    winner: state.winner,
    nextUid: state.nextUid,
    rng: [state.rng[0], state.rng[1], state.rng[2], state.rng[3]],
    players: [clonePlayerState(state.players[0]), clonePlayerState(state.players[1])],
    setupPendingPlayers: state.setupPendingPlayers.slice(),
    pendingDiscardCount: state.pendingDiscardCount,
    returnPhaseAfterDiscard: state.returnPhaseAfterDiscard,
    pendingAmbushUnitUid: state.pendingAmbushUnitUid,
    enemyUnitDamagedThisRound: [
      state.enemyUnitDamagedThisRound[0],
      state.enemyUnitDamagedThisRound[1],
    ],
    ply: state.ply,
  };
}

function buildPlayerState(
  cfg: MatchDeckConfig,
  rng: [number, number, number, number],
  format: CompiledFormat,
  hasDeltaVCell: boolean,
): PlayerState {
  const colonyCardNumId = format.idToNumId[cfg.colonyId];
  if (colonyCardNumId === undefined) {
    throw new Error(`Unknown colonyId: ${cfg.colonyId}`);
  }
  const colonyCard = format.cardsByNumId[colonyCardNumId];
  if (!colonyCard || colonyCard.cardType !== "COLONY") {
    throw new Error(`Card ${cfg.colonyId} is not a COLONY`);
  }

  const directorCardNumId = format.idToNumId[cfg.directorId];
  if (directorCardNumId === undefined) {
    throw new Error(`Unknown directorId: ${cfg.directorId}`);
  }
  const directorCard = format.cardsByNumId[directorCardNumId];
  if (!directorCard || directorCard.cardType !== "DIRECTOR") {
    throw new Error(`Card ${cfg.directorId} is not a DIRECTOR`);
  }

  const deck: number[] = new Array<number>(cfg.mainDeck.length);
  for (let i = 0; i < cfg.mainDeck.length; i++) {
    const id = cfg.mainDeck[i]!;
    const numId = format.idToNumId[id];
    if (numId === undefined) {
      throw new Error(`Unknown deck card id: ${id}`);
    }
    deck[i] = numId;
  }

  const startingDeck = deck.slice().sort((a, b) => a - b);
  shuffleInPlace(rng, deck);

  const hand: number[] = [];
  const openingDraw = Math.min(6, deck.length);
  for (let i = 0; i < openingDraw; i++) {
    hand.push(deck.pop()!);
  }

  return {
    colonyCardNumId,
    colonyDamage: 0,
    directorCardNumId,
    directorInCommand: true,
    directorExhausted: false,
    directorDeployedOnce: false,
    totalResources: 0,
    readyResources: 0,
    capacitor: 0,
    hasDeltaVCell,
    resourcedCardNumIds: [],
    startingDeck,
    hand,
    deck,
    discard: [],
    surface: [],
    orbital: [],
    eventCostTaxThisRound: 0,
    nextPlayDiscount: null,
    playedOrbitalThisRound: false,
    playedEventThisRound: false,
  };
}

/**
 * Initializes a new deterministic match in SETUP_MULLIGAN phase.
 */
export function createMatch(format: CompiledFormat, config: MatchSetupConfig): GameState {
  const rng = seedPrng(config.seed);
  const priorityPlayer = nextInt(rng, 2) as PlayerId;
  const otherPlayer = (1 - priorityPlayer) as PlayerId;
  const openDecklists = config.openDecklists ?? true;

  const p0 = buildPlayerState(config.players[0], rng, format, priorityPlayer !== 0);
  const p1 = buildPlayerState(config.players[1], rng, format, priorityPlayer !== 1);

  return {
    engineSemver: format.engineSemver,
    formatId: format.formatId,
    formatHash: format.formatHash,
    openDecklists,
    round: 1,
    phase: "SETUP_MULLIGAN",
    activePlayer: priorityPlayer,
    priorityPlayer,
    priorityClaimedBy: null,
    passedConsecutively: 0,
    winner: null,
    nextUid: 1,
    rng,
    players: [p0, p1],
    setupPendingPlayers: [priorityPlayer, otherPlayer],
    pendingDiscardCount: 0,
    returnPhaseAfterDiscard: "ACTION",
    pendingAmbushUnitUid: null,
    enemyUnitDamagedThisRound: [false, false],
    ply: 0,
  };
}

function isStanceAspect(aspect: Aspect): boolean {
  return aspect === "DOMINION" || aspect === "SYMBIOSIS";
}

/**
 * Asymmetric aspect penalty against a Colony (1 Doctrine) + Director (1 Doctrine + 1 Stance)
 * 3-icon multiset: +2 per unmatched Doctrine, +1 per unmatched Stance.
 */
export function computeAspectPenaltyForPool(
  colonyCardNumId: number,
  directorCardNumId: number,
  cardAspects: readonly Aspect[],
  format: CompiledFormat,
): number {
  const colony = getCardMech(colonyCardNumId, format) as ColonyCardMech;
  const director = getCardMech(directorCardNumId, format) as DirectorCardMech;

  const pool0: Aspect = colony.aspects[0];
  const pool1: Aspect = director.aspects[0];
  const pool2: Aspect = director.aspects[1];
  let used0 = false;
  let used1 = false;
  let used2 = false;

  let penalty = 0;
  for (let i = 0; i < cardAspects.length; i++) {
    const req = cardAspects[i]!;
    if (!used0 && pool0 === req) {
      used0 = true;
    } else if (!used1 && pool1 === req) {
      used1 = true;
    } else if (!used2 && pool2 === req) {
      used2 = true;
    } else {
      penalty += isStanceAspect(req) ? 1 : 2;
    }
  }
  return penalty;
}

/**
 * Computes effective resource cost using greedy minimum-penalty matching
 * against the player's Colony (1 Doctrine) + Director (1 Doctrine + 1 Stance)
 * 3-icon multiset (+2 per unmatched Doctrine, +1 per unmatched Stance),
 * followed by round-level discount and event tax modifiers, floored at 0.
 */
export function computeEffectiveCost(
  state: GameState,
  playerId: PlayerId,
  cardNumId: number,
  format: CompiledFormat,
): number {
  const card = getCardMech(cardNumId, format);
  if (card.cardType !== "UNIT" && card.cardType !== "EVENT") {
    return 0;
  }

  const player = state.players[playerId];
  const penalty = computeAspectPenaltyForPool(
    player.colonyCardNumId,
    player.directorCardNumId,
    card.aspects,
    format,
  );

  let cost = card.cost + penalty;

  if (player.nextPlayDiscount !== null && player.nextPlayDiscount.cardNumId === cardNumId) {
    cost -= player.nextPlayDiscount.amount;
  }
  if (card.cardType === "EVENT") {
    cost += player.eventCostTaxThisRound;
  }

  return cost < 0 ? 0 : cost;
}

/**
 * Returns true if the player can pay `cost` using readyResources, plus capacitor
 * (when `allowCapacitor === true`, i.e., Events & Director Command Actions),
 * plus single-use Delta-V Cell (+1).
 */
export function canAffordCost(
  player: Pick<PlayerState, "readyResources" | "capacitor" | "hasDeltaVCell">,
  cost: number,
  allowCapacitor: boolean,
): boolean {
  const cap = allowCapacitor ? player.capacitor : 0;
  const deltaV = player.hasDeltaVCell ? 1 : 0;
  return player.readyResources + cap + deltaV >= cost;
}

/**
 * Auto-spends capacitor first (for Events & Command Actions), then readyResources,
 * then consumes the single-use Delta-V Cell if needed.
 */
export function spendResourcesForCost(
  player: PlayerState,
  cost: number,
  allowCapacitor: boolean,
): void {
  let remaining = cost;
  if (allowCapacitor && player.capacitor > 0 && remaining > 0) {
    const useCap = Math.min(player.capacitor, remaining);
    player.capacitor -= useCap;
    remaining -= useCap;
  }
  if (remaining > 0) {
    const useReady = Math.min(player.readyResources, remaining);
    player.readyResources -= useReady;
    remaining -= useReady;
  }
  if (remaining === 1 && player.hasDeltaVCell) {
    player.hasDeltaVCell = false;
    remaining = 0;
  }
  if (remaining > 0) {
    throw new Error(
      `Insufficient resources to pay cost ${cost} (ready=${player.readyResources}, cap=${player.capacitor}, deltaV=${player.hasDeltaVCell})`,
    );
  }
}

/**
 * Checks Colony HP and transitions to GAME_OVER if either Colony reached <= 0 HP.
 * On simultaneous lethal, priorityPlayer wins (binary outcome, no draws).
 */
export function checkTerminal(state: GameState, format: CompiledFormat): boolean {
  if (state.phase === "GAME_OVER") return true;

  const p0Max = getColonyMaxHp(state.players[0], format);
  const p1Max = getColonyMaxHp(state.players[1], format);
  const p0Dead = state.players[0].colonyDamage >= p0Max;
  const p1Dead = state.players[1].colonyDamage >= p1Max;

  if (!p0Dead && !p1Dead) {
    return false;
  }

  if (p0Dead && p1Dead) {
    state.winner = state.priorityPlayer;
  } else if (p0Dead) {
    state.winner = 1;
  } else {
    state.winner = 0;
  }

  state.phase = "GAME_OVER";
  state.pendingDiscardCount = 0;
  state.pendingAmbushUnitUid = null;
  state.setupPendingPlayers = [];
  return true;
}
