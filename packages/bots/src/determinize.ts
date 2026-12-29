import type { Aspect, ColonyCardMech, DirectorCardMech } from "@game/cards";
import {
  cloneUnit,
  getCardMech,
  nextUint32,
  seedPrng,
  shuffleInPlace,
  type CompiledFormat,
  type GameState,
  type PlayerId,
  type PlayerObservation,
  type PlayerState,
  type RngState,
  type UnitInstance,
} from "@game/engine";

export interface DeterminizeOptions {
  /** If true, opponent's reconstructed hand is left empty (used for open-board lethal search). */
  emptyOpponentHand?: boolean;
}

function cloneUnits(arr: readonly UnitInstance[]): UnitInstance[] {
  const out = new Array<UnitInstance>(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = cloneUnit(arr[i]!);
  }
  return out;
}

function computeAspectPenalty(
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
      penalty += 2;
    }
  }
  return penalty;
}

interface WeightedCandidate {
  cardNumId: number;
  remaining: number;
  weight: number;
}

/**
 * Samples `count` deckable card numeric IDs without replacement (respecting the
 * 3-copy deck limit minus visible copies) weighted strongly toward cards with
 * 0 aspect penalty under the player's face-up Colony + Director.
 */
function sampleAspectWeightedCards(
  count: number,
  colonyCardNumId: number,
  directorCardNumId: number,
  visibleCounts: Int32Array,
  format: CompiledFormat,
  rng: RngState,
): number[] {
  if (count <= 0) return [];

  const candidates: WeightedCandidate[] = [];
  const numCards = format.cardsByNumId.length;

  for (let id = 0; id < numCards; id++) {
    const card = format.cardsByNumId[id]!;
    if (card.cardType !== "UNIT" && card.cardType !== "EVENT") continue;

    const seen = visibleCounts[id] ?? 0;
    const remaining = 3 - seen;
    if (remaining <= 0) continue;

    const penalty = computeAspectPenalty(colonyCardNumId, directorCardNumId, card.aspects, format);
    let weight: number;
    if (penalty === 0) {
      weight = card.aspects.length > 0 ? 12.0 : 5.0;
    } else if (penalty === 2) {
      weight = 0.5;
    } else {
      weight = 0.05;
    }

    candidates.push({ cardNumId: id, remaining, weight });
  }

  const sampled: number[] = new Array<number>(count);
  let totalWeight = 0;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    totalWeight += c.weight * c.remaining;
  }

  for (let s = 0; s < count; s++) {
    if (totalWeight <= 0 || candidates.length === 0) {
      // Fallback if a tiny custom format runs out of 3-copy slots
      sampled[s] = candidates.length > 0 ? candidates[0]!.cardNumId : 0;
      continue;
    }

    let r = (nextUint32(rng) / 0x100000000) * totalWeight;
    let chosenIdx = candidates.length - 1;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]!;
      const w = c.weight * c.remaining;
      if (r < w) {
        chosenIdx = i;
        break;
      }
      r -= w;
    }

    const chosen = candidates[chosenIdx]!;
    sampled[s] = chosen.cardNumId;
    chosen.remaining -= 1;
    totalWeight -= chosen.weight;

    if (chosen.remaining <= 0) {
      // Swap-remove depleted candidate
      const last = candidates[candidates.length - 1]!;
      candidates[chosenIdx] = last;
      candidates.pop();
    }
  }

  return sampled;
}

function countBoardCards(
  surface: readonly UnitInstance[],
  orbital: readonly UnitInstance[],
  counts: Int32Array,
  format: CompiledFormat,
): number {
  let maxUid = 0;
  for (let i = 0; i < surface.length; i++) {
    const u = surface[i]!;
    if (u.uid > maxUid) maxUid = u.uid;
    const card = format.cardsByNumId[u.cardNumId];
    if (card && (card.cardType === "UNIT" || card.cardType === "EVENT")) {
      counts[u.cardNumId] = (counts[u.cardNumId] ?? 0) + 1;
    }
  }
  for (let i = 0; i < orbital.length; i++) {
    const u = orbital[i]!;
    if (u.uid > maxUid) maxUid = u.uid;
    const card = format.cardsByNumId[u.cardNumId];
    if (card && (card.cardType === "UNIT" || card.cardType === "EVENT")) {
      counts[u.cardNumId] = (counts[u.cardNumId] ?? 0) + 1;
    }
  }
  return maxUid;
}

function reconstructSetupPendingPlayers(
  obs: PlayerObservation,
  format: CompiledFormat,
): PlayerId[] {
  const initP = obs.initiativePlayer;
  const otherP = (1 - initP) as PlayerId;

  switch (obs.phase) {
    case "SETUP_MULLIGAN":
    case "SETUP_RESOURCES":
    case "REGROUP_RESOURCE":
      return obs.activePlayer === initP ? [initP, otherP] : [obs.activePlayer];

    case "REGROUP_DISCARD": {
      if (obs.activePlayer !== initP) {
        return [obs.activePlayer];
      }
      const otherHandCount =
        otherP === obs.viewer ? obs.self.hand.length : obs.opponent.handCount;
      return otherHandCount > format.rulesFlags.maxHandSize ? [initP, otherP] : [initP];
    }

    default:
      return [];
  }
}

/**
 * Reconstructs a valid GameState from a redacted PlayerObservation using
 * aspect-aware weighted sampling for hidden zones (opponent's hand & deck,
 * and self's hidden deck). Respects the 3-copy limit minus publicly visible copies.
 */
export function determinizeObservation(
  obs: PlayerObservation,
  format: CompiledFormat,
  seed: number,
  options?: DeterminizeOptions,
): GameState {
  const rng = seedPrng(seed);
  const numCards = format.cardsByNumId.length;

  // Count visible cards for self
  const selfSeen = new Int32Array(numCards);
  for (let i = 0; i < obs.self.hand.length; i++) {
    const id = obs.self.hand[i]!;
    selfSeen[id] = (selfSeen[id] ?? 0) + 1;
  }
  for (let i = 0; i < obs.self.discard.length; i++) {
    const id = obs.self.discard[i]!;
    selfSeen[id] = (selfSeen[id] ?? 0) + 1;
  }
  for (let i = 0; i < obs.self.resourcedCardNumIds.length; i++) {
    const id = obs.self.resourcedCardNumIds[i]!;
    selfSeen[id] = (selfSeen[id] ?? 0) + 1;
  }
  const selfMaxUid = countBoardCards(obs.self.surface, obs.self.orbital, selfSeen, format);

  // Count visible cards for opponent
  const oppSeen = new Int32Array(numCards);
  for (let i = 0; i < obs.opponent.discard.length; i++) {
    const id = obs.opponent.discard[i]!;
    oppSeen[id] = (oppSeen[id] ?? 0) + 1;
  }
  const oppMaxUid = countBoardCards(obs.opponent.surface, obs.opponent.orbital, oppSeen, format);

  const nextUid = Math.max(selfMaxUid, oppMaxUid) + 1;

  // Sample self's hidden deck
  const selfDeck = sampleAspectWeightedCards(
    obs.self.deckCount,
    obs.self.colonyCardNumId,
    obs.self.directorCardNumId,
    selfSeen,
    format,
    rng,
  );
  shuffleInPlace(rng, selfDeck);

  // Sample opponent's hidden hand & deck
  const oppHandCount = options?.emptyOpponentHand ? 0 : obs.opponent.handCount;
  const oppTotalHidden = oppHandCount + obs.opponent.deckCount;
  const oppHidden = sampleAspectWeightedCards(
    oppTotalHidden,
    obs.opponent.colonyCardNumId,
    obs.opponent.directorCardNumId,
    oppSeen,
    format,
    rng,
  );
  shuffleInPlace(rng, oppHidden);

  const oppHand = oppHidden.slice(0, oppHandCount);
  const oppDeck = oppHidden.slice(oppHandCount);

  const selfState: PlayerState = {
    colonyCardNumId: obs.self.colonyCardNumId,
    colonyDamage: obs.self.colonyDamage,
    directorCardNumId: obs.self.directorCardNumId,
    directorInCommand: obs.self.directorInCommand,
    directorExhausted: obs.self.directorExhausted,
    directorDeployedOnce: obs.self.directorDeployedOnce,
    totalResources: obs.self.totalResources,
    readyResources: obs.self.readyResources,
    resourcedCardNumIds: obs.self.resourcedCardNumIds.slice(),
    hand: obs.self.hand.slice(),
    deck: selfDeck,
    discard: obs.self.discard.slice(),
    surface: cloneUnits(obs.self.surface),
    orbital: cloneUnits(obs.self.orbital),
    eventCostTaxThisRound: obs.self.eventCostTaxThisRound,
    nextPlayDiscount: obs.self.nextPlayDiscount
      ? {
          cardNumId: obs.self.nextPlayDiscount.cardNumId,
          amount: obs.self.nextPlayDiscount.amount,
        }
      : null,
    playedOrbitalThisRound: obs.self.playedOrbitalThisRound,
    playedEventThisRound: obs.self.playedEventThisRound,
  };

  const oppState: PlayerState = {
    colonyCardNumId: obs.opponent.colonyCardNumId,
    colonyDamage: obs.opponent.colonyDamage,
    directorCardNumId: obs.opponent.directorCardNumId,
    directorInCommand: obs.opponent.directorInCommand,
    directorExhausted: obs.opponent.directorExhausted,
    directorDeployedOnce: obs.opponent.directorDeployedOnce,
    totalResources: obs.opponent.totalResources,
    readyResources: obs.opponent.readyResources,
    resourcedCardNumIds: new Array<number>(obs.opponent.totalResources).fill(0),
    hand: oppHand,
    deck: oppDeck,
    discard: obs.opponent.discard.slice(),
    surface: cloneUnits(obs.opponent.surface),
    orbital: cloneUnits(obs.opponent.orbital),
    eventCostTaxThisRound: obs.opponent.eventCostTaxThisRound,
    nextPlayDiscount: null,
    playedOrbitalThisRound: obs.opponent.playedOrbitalThisRound,
    playedEventThisRound: obs.opponent.playedEventThisRound,
  };

  const players: [PlayerState, PlayerState] =
    obs.viewer === 0 ? [selfState, oppState] : [oppState, selfState];

  return {
    engineSemver: obs.engineSemver,
    formatId: obs.formatId,
    formatHash: obs.formatHash,
    round: obs.round,
    phase: obs.phase,
    activePlayer: obs.activePlayer,
    initiativePlayer: obs.initiativePlayer,
    initiativeClaimedBy: obs.initiativeClaimedBy,
    passedConsecutively: obs.passedConsecutively,
    winner: obs.winner,
    nextUid,
    rng,
    players,
    setupPendingPlayers: reconstructSetupPendingPlayers(obs, format),
    pendingDiscardCount: obs.pendingDiscardCount,
    returnPhaseAfterDiscard: obs.phase === "REGROUP_DISCARD" ? "REGROUP_RESOURCE" : "ACTION",
    pendingAmbushUnitUid: obs.pendingAmbushUnitUid,
    enemyUnitDamagedThisRound: [
      obs.enemyUnitDamagedThisRound[0],
      obs.enemyUnitDamagedThisRound[1],
    ],
    ply: obs.ply,
  };
}
