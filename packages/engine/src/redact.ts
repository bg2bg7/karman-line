import { cloneUnit } from "./state.js";
import type {
  GameState,
  PlayerId,
  PlayerObservation,
  PlayerObservationOpponent,
  PlayerObservationSelf,
  UnitInstance,
} from "./types.js";

function cloneUnits(arr: readonly UnitInstance[]): UnitInstance[] {
  const out = new Array<UnitInstance>(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = cloneUnit(arr[i]!);
  }
  return out;
}

/**
 * Produces a strictly redacted PlayerObservation for the given viewer (Section 16.2).
 * Hides opponent hand contents, both deck orders, opponent nextPlayDiscount, and PRNG state.
 * Exposes opponent's face-up Public Manifest (resourcedCardNumIds) and, when openDecklists === true,
 * exposes opponentDecklist (sorted starting main-deck cardNumIds).
 */
export function redactStateForPlayer(
  state: GameState,
  viewer: PlayerId,
  openDecklists?: boolean,
): PlayerObservation {
  const revealDecklist = openDecklists ?? state.openDecklists;
  const oppId = (1 - viewer) as PlayerId;
  const s = state.players[viewer];
  const o = state.players[oppId];

  const self: PlayerObservationSelf = {
    colonyCardNumId: s.colonyCardNumId,
    colonyDamage: s.colonyDamage,
    directorCardNumId: s.directorCardNumId,
    directorInCommand: s.directorInCommand,
    directorExhausted: s.directorExhausted,
    directorDeployCount: s.directorDeployCount,
    totalResources: s.totalResources,
    readyResources: s.readyResources,
    capacitor: s.capacitor,
    hasDeltaVCell: s.hasDeltaVCell,
    resourcedCardNumIds: s.resourcedCardNumIds.slice(),
    hand: s.hand.slice(),
    deckCount: s.deck.length,
    discard: s.discard.slice(),
    surface: cloneUnits(s.surface),
    orbital: cloneUnits(s.orbital),
    eventCostTaxThisRound: s.eventCostTaxThisRound,
    nextPlayDiscount: s.nextPlayDiscount
      ? { cardNumId: s.nextPlayDiscount.cardNumId, amount: s.nextPlayDiscount.amount }
      : null,
    playedOrbitalThisRound: s.playedOrbitalThisRound,
    playedEventThisRound: s.playedEventThisRound,
  };

  const opponent: PlayerObservationOpponent = {
    colonyCardNumId: o.colonyCardNumId,
    colonyDamage: o.colonyDamage,
    directorCardNumId: o.directorCardNumId,
    directorInCommand: o.directorInCommand,
    directorExhausted: o.directorExhausted,
    directorDeployCount: o.directorDeployCount,
    totalResources: o.totalResources,
    readyResources: o.readyResources,
    capacitor: o.capacitor,
    hasDeltaVCell: o.hasDeltaVCell,
    resourcedCardNumIds: o.resourcedCardNumIds.slice(),
    handCount: o.hand.length,
    deckCount: o.deck.length,
    discard: o.discard.slice(),
    surface: cloneUnits(o.surface),
    orbital: cloneUnits(o.orbital),
    eventCostTaxThisRound: o.eventCostTaxThisRound,
    playedOrbitalThisRound: o.playedOrbitalThisRound,
    playedEventThisRound: o.playedEventThisRound,
  };

  const obs: PlayerObservation = {
    engineSemver: state.engineSemver,
    formatId: state.formatId,
    formatHash: state.formatHash,
    openDecklists: revealDecklist,
    viewer,
    round: state.round,
    phase: state.phase,
    activePlayer: state.activePlayer,
    priorityPlayer: state.priorityPlayer,
    priorityClaimedBy: state.priorityClaimedBy,
    passedConsecutively: state.passedConsecutively,
    winner: state.winner,
    self,
    opponent,
    pendingDiscardCount: state.pendingDiscardCount,
    pendingAmbushUnitUid: state.pendingAmbushUnitUid,
    enemyUnitDamagedThisRound: [
      state.enemyUnitDamagedThisRound[0],
      state.enemyUnitDamagedThisRound[1],
    ],
    ply: state.ply,
    selfDecklist: s.startingDeck.slice().sort((a, b) => a - b),
  };

  if (revealDecklist) {
    obs.opponentDecklist = o.startingDeck.slice().sort((a, b) => a - b);
  }

  return obs;
}
