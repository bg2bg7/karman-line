import {
  cloneUnit,
  computeAspectPenaltyForPool,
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

    const penalty = computeAspectPenaltyForPool(
      colonyCardNumId,
      directorCardNumId,
      card.aspects,
      format,
    );
    let weight: number;
    if (penalty === 0) {
      weight = card.aspects.length > 0 ? 12.0 : 5.0;
    } else if (penalty === 1) {
      weight = 3.0;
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
      const last = candidates[candidates.length - 1]!;
      candidates[chosenIdx] = last;
      candidates.pop();
    }
  }

  return sampled;
}

/**
 * Samples hidden opponent cards strictly from remaining copies in the declared
 * `opponentDecklist` minus publicly visible copies (board, discard, Public Manifest).
 */
function sampleFromDeclaredDecklist(
  count: number,
  declaredDecklist: readonly number[],
  visibleCounts: Int32Array,
  rng: RngState,
): number[] {
  if (count <= 0) return [];
  const seenCopy = new Int32Array(visibleCounts);
  const pool: number[] = [];

  for (let i = 0; i < declaredDecklist.length; i++) {
    const id = declaredDecklist[i]!;
    const s = seenCopy[id] ?? 0;
    if (s > 0) {
      seenCopy[id] = s - 1;
    } else {
      pool.push(id);
    }
  }

  shuffleInPlace(rng, pool);
  if (pool.length >= count) {
    return pool.slice(0, count);
  }
  return pool;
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
  const prioP = obs.priorityPlayer;
  const otherP = (1 - prioP) as PlayerId;

  switch (obs.phase) {
    case "SETUP_MULLIGAN":
    case "SETUP_RESOURCES":
    case "REGROUP_RESOURCE":
      return obs.activePlayer === prioP ? [prioP, otherP] : [obs.activePlayer];

    case "REGROUP_DISCARD": {
      if (obs.activePlayer !== prioP) {
        return [obs.activePlayer];
      }
      const otherHandCount =
        otherP === obs.viewer ? obs.self.hand.length : obs.opponent.handCount;
      return otherHandCount > format.rulesFlags.maxHandSize ? [prioP, otherP] : [prioP];
    }

    default:
      return [];
  }
}

/**
 * Reconstructs a valid GameState from a redacted PlayerObservation.
 * When `obs.opponentDecklist` is present (Open Decklists), samples hidden opponent
 * hand/deck cards strictly from remaining copies in the declared decklist; otherwise
 * falls back to aspect-aware weighted sampling respecting the 3-copy limit.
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

  // Count visible cards for opponent (board + discard + face-up Public Manifest)
  const oppSeen = new Int32Array(numCards);
  for (let i = 0; i < obs.opponent.discard.length; i++) {
    const id = obs.opponent.discard[i]!;
    oppSeen[id] = (oppSeen[id] ?? 0) + 1;
  }
  for (let i = 0; i < obs.opponent.resourcedCardNumIds.length; i++) {
    const id = obs.opponent.resourcedCardNumIds[i]!;
    oppSeen[id] = (oppSeen[id] ?? 0) + 1;
  }
  const oppMaxUid = countBoardCards(obs.opponent.surface, obs.opponent.orbital, oppSeen, format);

  const nextUid = Math.max(selfMaxUid, oppMaxUid) + 1;

  // Sample self's hidden deck strictly from exact remaining copies when selfDecklist is present
  let selfDeck: number[];
  if (obs.selfDecklist && obs.selfDecklist.length > 0) {
    selfDeck = sampleFromDeclaredDecklist(obs.self.deckCount, obs.selfDecklist, selfSeen, rng);
    if (selfDeck.length < obs.self.deckCount) {
      const extra = sampleAspectWeightedCards(
        obs.self.deckCount - selfDeck.length,
        obs.self.colonyCardNumId,
        obs.self.directorCardNumId,
        selfSeen,
        format,
        rng,
      );
      selfDeck.push(...extra);
    }
  } else {
    selfDeck = sampleAspectWeightedCards(
      obs.self.deckCount,
      obs.self.colonyCardNumId,
      obs.self.directorCardNumId,
      selfSeen,
      format,
      rng,
    );
  }
  shuffleInPlace(rng, selfDeck);

  // Sample opponent's hidden hand & deck
  const oppHandCount = options?.emptyOpponentHand ? 0 : obs.opponent.handCount;
  const oppTotalHidden = oppHandCount + obs.opponent.deckCount;
  let oppHidden: number[];
  if (obs.opponentDecklist && obs.opponentDecklist.length > 0) {
    oppHidden = sampleFromDeclaredDecklist(oppTotalHidden, obs.opponentDecklist, oppSeen, rng);
    if (oppHidden.length < oppTotalHidden) {
      // Pad only if a custom/synthetic observation has fewer declared copies than hidden count
      const extra = sampleAspectWeightedCards(
        oppTotalHidden - oppHidden.length,
        obs.opponent.colonyCardNumId,
        obs.opponent.directorCardNumId,
        oppSeen,
        format,
        rng,
      );
      oppHidden.push(...extra);
    }
  } else {
    oppHidden = sampleAspectWeightedCards(
      oppTotalHidden,
      obs.opponent.colonyCardNumId,
      obs.opponent.directorCardNumId,
      oppSeen,
      format,
      rng,
    );
  }

  // Soft Bayesian split of oppHidden into oppHand vs oppDeck:
  // respects the exact remaining multiset while weighting cards more likely to be held in hand
  let oppHand: number[];
  let oppDeck: number[];
  if (oppHandCount <= 0) {
    shuffleInPlace(rng, oppHidden);
    oppHand = [];
    oppDeck = oppHidden;
  } else if (oppHandCount >= oppHidden.length) {
    shuffleInPlace(rng, oppHidden);
    oppHand = oppHidden;
    oppDeck = [];
  } else {
    const pool = oppHidden.slice();
    const weights = new Float64Array(pool.length);
    const oppRes = obs.opponent.totalResources;
    const oppReady = obs.opponent.readyResources;
    const oppPassedOrHeldMana = obs.passedConsecutively > 0 || oppReady >= 2;

    for (let i = 0; i < pool.length; i++) {
      const card = format.cardsByNumId[pool[i]!]!;
      const penalty = computeAspectPenaltyForPool(
        obs.opponent.colonyCardNumId,
        obs.opponent.directorCardNumId,
        card.aspects,
        format,
      );
      const effCost =
        (card.cardType === "UNIT" || card.cardType === "EVENT" ? card.cost : 0) + penalty;

      let w = 1.0;
      if (obs.round <= 2) {
        // Early rounds: mulligan + setup resourcing biases held hands toward playable <=3 cost cards
        if (effCost <= 3) w *= 1.45;
        else if (effCost >= 5) w *= 0.55;
      } else {
        // Mid/late rounds: unplayed cheap proactive units are slightly less likely to still be sitting in hand
        // than reactive Events, Hot-Drop units, or higher-cost plays
        const isAmbush =
          card.cardType === "UNIT" && card.primitives.includes("AMBUSH");
        if (oppPassedOrHeldMana && card.cardType === "UNIT" && !isAmbush && effCost <= oppReady) {
          w *= 0.65;
        } else if (card.cardType === "EVENT" || isAmbush || effCost > oppReady) {
          w *= 1.3;
        }
        if (effCost > oppRes + 2) {
          w *= 0.8;
        }
      }
      weights[i] = w;
    }

    oppHand = new Array<number>(oppHandCount);
    let len = pool.length;
    for (let pick = 0; pick < oppHandCount; pick++) {
      let totalW = 0;
      for (let i = 0; i < len; i++) totalW += weights[i]!;
      let r = (nextUint32(rng) / 0x100000000) * totalW;
      let chosenIdx = len - 1;
      for (let i = 0; i < len; i++) {
        if (r < weights[i]!) {
          chosenIdx = i;
          break;
        }
        r -= weights[i]!;
      }
      oppHand[pick] = pool[chosenIdx]!;
      len -= 1;
      pool[chosenIdx] = pool[len]!;
      weights[chosenIdx] = weights[len]!;
    }
    oppDeck = pool.slice(0, len);
    shuffleInPlace(rng, oppDeck);
  }

  const selfState: PlayerState = {
    colonyCardNumId: obs.self.colonyCardNumId,
    colonyDamage: obs.self.colonyDamage,
    directorCardNumId: obs.self.directorCardNumId,
    directorInCommand: obs.self.directorInCommand,
    directorExhausted: obs.self.directorExhausted,
    directorDeployCount: obs.self.directorDeployCount,
    totalResources: obs.self.totalResources,
    readyResources: obs.self.readyResources,
    capacitor: obs.self.capacitor,
    hasDeltaVCell: obs.self.hasDeltaVCell,
    resourcedCardNumIds: obs.self.resourcedCardNumIds.slice(),
    startingDeck: [...obs.self.hand, ...selfDeck, ...obs.self.discard, ...obs.self.resourcedCardNumIds].sort((a, b) => a - b),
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
    directorDeployCount: obs.opponent.directorDeployCount,
    totalResources: obs.opponent.totalResources,
    readyResources: obs.opponent.readyResources,
    capacitor: obs.opponent.capacitor,
    hasDeltaVCell: obs.opponent.hasDeltaVCell,
    resourcedCardNumIds: obs.opponent.resourcedCardNumIds.slice(),
    startingDeck: obs.opponentDecklist
      ? obs.opponentDecklist.slice()
      : [...oppHand, ...oppDeck, ...obs.opponent.discard, ...obs.opponent.resourcedCardNumIds].sort((a, b) => a - b),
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
    openDecklists: obs.openDecklists,
    round: obs.round,
    phase: obs.phase,
    activePlayer: obs.activePlayer,
    priorityPlayer: obs.priorityPlayer,
    priorityClaimedBy: obs.priorityClaimedBy,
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
