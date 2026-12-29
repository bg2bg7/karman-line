import type { CardFull, CardMech } from "@game/cards";
import {
  computeAspectPenaltyForPool,
  type PlayerObservation,
} from "@game/engine";
import rawPuzzleSuite from "../../../../packages/bots/src/puzzles/zero-margin-puzzles.json";
import { getCardFullByNumId, ZERO_MARGIN_COMPILED_FORMAT } from "./cards";

export interface CuratedPuzzle {
  id: string;
  title: string;
  description: string;
  maxActions: number;
  expectedBallisticLock: boolean;
  observation: PlayerObservation;
}

export interface CuratedPuzzleSuite {
  formatId: string;
  formatHash: string;
  puzzles: CuratedPuzzle[];
}

export const PUZZLE_SUITE: CuratedPuzzleSuite = rawPuzzleSuite as unknown as CuratedPuzzleSuite;

export const PLAYABLE_PUZZLES: CuratedPuzzle[] = PUZZLE_SUITE.puzzles.filter(
  (p) => p.expectedBallisticLock,
);

export function findPuzzleById(id: string): CuratedPuzzle | undefined {
  return PUZZLE_SUITE.puzzles.find((p) => p.id === id);
}

export interface OpponentManifestRow {
  cardNumId: number;
  card: CardFull;
  baseCost: number;
  effectiveCost: number;
  totalCopies: number;
  publicCopies: number;
  remainingCopies: number;
  affordableNow: boolean;
}

export interface PreMulliganBriefing {
  lowCostCount: number; // 0-2
  midCostCount: number; // 3-4
  highCostCount: number; // 5+
  removalCount: number;
  sweeperCount: number;
  healingCount: number;
  interceptCount: number;
  hotDropCount: number;
}

function canOpponentAffordNow(obs: PlayerObservation, effectiveCost: number, isEvent: boolean): boolean {
  const maxSpend =
    obs.opponent.readyResources +
    (isEvent ? obs.opponent.capacitor : 0) +
    (obs.opponent.hasDeltaVCell ? 1 : 0);
  return effectiveCost <= maxSpend;
}

export function buildOpponentManifestRows(obs: PlayerObservation): OpponentManifestRow[] {
  if (!obs.openDecklists || !obs.opponentDecklist || obs.opponentDecklist.length === 0) {
    return [];
  }

  const totalByCard = new Map<number, number>();
  for (const numId of obs.opponentDecklist) {
    totalByCard.set(numId, (totalByCard.get(numId) ?? 0) + 1);
  }

  const publicByCard = new Map<number, number>();
  const addPublic = (numId: number) => {
    publicByCard.set(numId, (publicByCard.get(numId) ?? 0) + 1);
  };
  for (const u of obs.opponent.surface) addPublic(u.cardNumId);
  for (const u of obs.opponent.orbital) addPublic(u.cardNumId);
  for (const id of obs.opponent.discard) addPublic(id);
  for (const id of obs.opponent.resourcedCardNumIds) addPublic(id);

  const rows: OpponentManifestRow[] = [];

  for (const [cardNumId, totalCopies] of totalByCard.entries()) {
    const card = getCardFullByNumId(cardNumId);
    const mech = ZERO_MARGIN_COMPILED_FORMAT.cardsByNumId[cardNumId];
    const baseCost =
      card.cardType === "UNIT" || card.cardType === "EVENT" ? card.cost : 0;
    const penalty = mech
      ? computeAspectPenaltyForPool(
          obs.opponent.colonyCardNumId,
          obs.opponent.directorCardNumId,
          mech.aspects,
          ZERO_MARGIN_COMPILED_FORMAT,
        )
      : 0;
    const effectiveCost = baseCost + penalty;
    const publicCopies = Math.min(totalCopies, publicByCard.get(cardNumId) ?? 0);
    const remainingCopies = Math.max(0, totalCopies - publicCopies);
    const isEvent = card.cardType === "EVENT";
    const affordableNow =
      remainingCopies > 0 && canOpponentAffordNow(obs, effectiveCost, isEvent);

    rows.push({
      cardNumId,
      card,
      baseCost,
      effectiveCost,
      totalCopies,
      publicCopies,
      remainingCopies,
      affordableNow,
    });
  }

  rows.sort((a, b) => {
    if (a.baseCost !== b.baseCost) return a.baseCost - b.baseCost;
    return a.card.name.localeCompare(b.card.name);
  });

  return rows;
}

export function buildPreMulliganBriefing(obs: PlayerObservation): PreMulliganBriefing | null {
  if (!obs.openDecklists || !obs.opponentDecklist || obs.opponentDecklist.length === 0) {
    return null;
  }

  let lowCostCount = 0;
  let midCostCount = 0;
  let highCostCount = 0;
  let removalCount = 0;
  let sweeperCount = 0;
  let healingCount = 0;
  let interceptCount = 0;
  let hotDropCount = 0;

  for (const numId of obs.opponentDecklist) {
    const mech = ZERO_MARGIN_COMPILED_FORMAT.cardsByNumId[numId];
    if (!mech) continue;
    const cost = mech.cardType === "UNIT" || mech.cardType === "EVENT" ? mech.cost : 0;
    if (cost <= 2) lowCostCount++;
    else if (cost <= 4) midCostCount++;
    else highCostCount++;

    if (mech.cardType === "UNIT") {
      if (mech.primitives.includes("SENTINEL")) interceptCount++;
      if (mech.primitives.includes("AMBUSH")) hotDropCount++;
    }

    const effects =
      mech.cardType === "EVENT"
        ? mech.ability.effects
        : mech.cardType === "UNIT" && mech.trigger
          ? mech.trigger.effects
          : [];
    let hasRemoval = false;
    let hasSweeper = false;
    let hasHeal = false;
    for (const eff of effects) {
      if (eff.op === "DEAL_DAMAGE" || eff.op === "DEFEAT_UNIT" || eff.op === "BOUNCE_UNIT") {
        hasRemoval = true;
        if (
          eff.target.kind === "ALL_UNITS" ||
          eff.target.kind === "ALL_ENEMY_UNITS"
        ) {
          hasSweeper = true;
        }
      }
      if (eff.op === "HEAL_DAMAGE") {
        hasHeal = true;
      }
    }
    if (hasRemoval) removalCount++;
    if (hasSweeper) sweeperCount++;
    if (hasHeal) healingCount++;
  }

  return {
    lowCostCount,
    midCostCount,
    highCostCount,
    removalCount,
    sweeperCount,
    healingCount,
    interceptCount,
    hotDropCount,
  };
}
