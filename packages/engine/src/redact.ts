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
 * Hides opponent hand contents, both decks, opponent resourcedCardNumIds,
 * opponent nextPlayDiscount, and the PRNG state.
 */
export function redactStateForPlayer(state: GameState, viewer: PlayerId): PlayerObservation {
  const oppId = (1 - viewer) as PlayerId;
  const s = state.players[viewer];
  const o = state.players[oppId];

  const self: PlayerObservationSelf = {
    colonyCardNumId: s.colonyCardNumId,
    colonyDamage: s.colonyDamage,
    directorCardNumId: s.directorCardNumId,
    directorInCommand: s.directorInCommand,
    directorExhausted: s.directorExhausted,
    directorDeployedOnce: s.directorDeployedOnce,
    totalResources: s.totalResources,
    readyResources: s.readyResources,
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
    directorDeployedOnce: o.directorDeployedOnce,
    totalResources: o.totalResources,
    readyResources: o.readyResources,
    handCount: o.hand.length,
    deckCount: o.deck.length,
    discard: o.discard.slice(),
    surface: cloneUnits(o.surface),
    orbital: cloneUnits(o.orbital),
    eventCostTaxThisRound: o.eventCostTaxThisRound,
    playedOrbitalThisRound: o.playedOrbitalThisRound,
    playedEventThisRound: o.playedEventThisRound,
  };

  return {
    engineSemver: state.engineSemver,
    formatId: state.formatId,
    formatHash: state.formatHash,
    viewer,
    round: state.round,
    phase: state.phase,
    activePlayer: state.activePlayer,
    initiativePlayer: state.initiativePlayer,
    initiativeClaimedBy: state.initiativeClaimedBy,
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
  };
}
