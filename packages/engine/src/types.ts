// FROZEN CONTRACT (Wave 0) — Read-only for Wave 1 & Wave 2 sub-agents.

import type { CardMech, EngineRulesFlags } from "@game/cards";

export type PlayerId = 0 | 1;

export type GamePhase =
  | "SETUP_MULLIGAN"
  | "SETUP_RESOURCES"
  | "ACTION"
  | "PENDING_DISCARD"
  | "PENDING_AMBUSH"
  | "REGROUP_DISCARD"
  | "REGROUP_RESOURCE"
  | "GAME_OVER";

/** Bitmask constants matching Section 16.1 */
export const KEYWORD_BITS = {
  SENTINEL: 1,
  SHIELDED: 2,
  OVERWHELM: 4,
  AMBUSH: 8,
  SABOTEUR: 16,
  ELUSIVE: 32,
} as const;

export interface UnitInstance {
  uid: number;
  cardNumId: number;
  damage: number;
  plusOneCounters: number;
  tempAtkMod: number;
  tempHpMod: number;
  tempKeywordsMask: number;
  tempArmorMod: number;
  hasShield: boolean;
  exhausted: boolean;
  enteredRound: number;
}

export interface PlayerState {
  colonyCardNumId: number;
  colonyDamage: number;
  directorCardNumId: number;
  directorInCommand: boolean;
  directorExhausted: boolean;
  directorDeployCount: 0 | 1 | 2;
  totalResources: number;
  readyResources: number;
  capacitor: 0 | 1;
  hasDeltaVCell: boolean;
  resourcedCardNumIds: number[];
  startingDeck: number[];
  hand: number[];
  deck: number[];
  discard: number[];
  surface: UnitInstance[];
  orbital: UnitInstance[];
  eventCostTaxThisRound: number;
  nextPlayDiscount: { cardNumId: number; amount: number } | null;
  playedOrbitalThisRound: boolean;
  playedEventThisRound: boolean;
}

export interface GameState {
  engineSemver: string;
  formatId: string;
  formatHash: string;
  openDecklists: boolean;
  round: number;
  phase: GamePhase;
  activePlayer: PlayerId;
  priorityPlayer: PlayerId;
  priorityClaimedBy: PlayerId | null;
  passedConsecutively: number;
  winner: PlayerId | null;
  nextUid: number;
  rng: [number, number, number, number];
  players: [PlayerState, PlayerState];
  /** Tracks setup/regroup players who still need to act in the current sub-phase */
  setupPendingPlayers: PlayerId[];
  /** Pending discard count for activePlayer in PENDING_DISCARD or REGROUP_DISCARD */
  pendingDiscardCount: number;
  /** Phase to return to after PENDING_DISCARD finishes */
  returnPhaseAfterDiscard: "ACTION" | "REGROUP_RESOURCE";
  /** UID of unit currently offered a Hot-Drop (Ambush) attack in PENDING_AMBUSH */
  pendingAmbushUnitUid: number | null;
  /** Per-player flag: whether an enemy unit took damage this round (KIN-17) */
  enemyUnitDamagedThisRound: [boolean, boolean];
  /** Monotonic action counter */
  ply: number;
}

export type TargetRef =
  | { kind: "UNIT"; uid: number }
  | { kind: "COLONY"; player: PlayerId }
  | { kind: "ENEMY_RESOURCE" };

export type GameAction =
  | { type: "KEEP_HAND" }
  | { type: "MULLIGAN"; cardIndices?: number[] }
  | { type: "SETUP_RESOURCE"; cardIndices: [number, number] }
  | {
      type: "PLAY_CARD";
      handIndex: number;
      targets?: TargetRef[];
      optionalCostUid?: number;
    }
  | {
      type: "ATTACK";
      attackerUid: number;
      defender: { kind: "UNIT"; uid: number } | { kind: "COLONY" };
      targets?: TargetRef[];
      optionalCostUid?: number;
      takeOptional?: boolean;
    }
  | {
      type: "ACTIVATE_DIRECTOR";
      targets?: TargetRef[];
      optionalCostUid?: number;
    }
  | { type: "DEPLOY_DIRECTOR" }
  | { type: "CLAIM_PRIORITY" }
  | { type: "PASS" }
  | {
      type: "AMBUSH_ATTACK";
      defenderUid: number;
      targets?: TargetRef[];
      optionalCostUid?: number;
      takeOptional?: boolean;
    }
  | { type: "SKIP_AMBUSH" }
  | { type: "DISCARD_CARD"; handIndex: number }
  | { type: "REGROUP_RESOURCE"; handIndex: number }
  | { type: "SKIP_RESOURCE" };

export interface PlayerObservationSelf {
  colonyCardNumId: number;
  colonyDamage: number;
  directorCardNumId: number;
  directorInCommand: boolean;
  directorExhausted: boolean;
  directorDeployCount: 0 | 1 | 2;
  totalResources: number;
  readyResources: number;
  capacitor: 0 | 1;
  hasDeltaVCell: boolean;
  resourcedCardNumIds: number[];
  hand: number[];
  deckCount: number;
  discard: number[];
  surface: UnitInstance[];
  orbital: UnitInstance[];
  eventCostTaxThisRound: number;
  nextPlayDiscount: { cardNumId: number; amount: number } | null;
  playedOrbitalThisRound: boolean;
  playedEventThisRound: boolean;
}

export interface PlayerObservationOpponent {
  colonyCardNumId: number;
  colonyDamage: number;
  directorCardNumId: number;
  directorInCommand: boolean;
  directorExhausted: boolean;
  directorDeployCount: 0 | 1 | 2;
  totalResources: number;
  readyResources: number;
  capacitor: 0 | 1;
  hasDeltaVCell: boolean;
  /** Face-up Public Manifest of resourced cards */
  resourcedCardNumIds: number[];
  handCount: number;
  deckCount: number;
  discard: number[];
  surface: UnitInstance[];
  orbital: UnitInstance[];
  eventCostTaxThisRound: number;
  playedOrbitalThisRound: boolean;
  playedEventThisRound: boolean;
}

export interface PlayerObservation {
  engineSemver: string;
  formatId: string;
  formatHash: string;
  openDecklists: boolean;
  viewer: PlayerId;
  round: number;
  phase: GamePhase;
  activePlayer: PlayerId;
  priorityPlayer: PlayerId;
  priorityClaimedBy: PlayerId | null;
  passedConsecutively: number;
  winner: PlayerId | null;
  self: PlayerObservationSelf;
  opponent: PlayerObservationOpponent;
  /** Exact starting main-deck cardNumIds of the viewer (sorted, order-redacted) */
  selfDecklist?: number[];
  /** Exact starting main-deck cardNumIds of the opponent when openDecklists === true */
  opponentDecklist?: number[];
  pendingDiscardCount: number;
  pendingAmbushUnitUid: number | null;
  enemyUnitDamagedThisRound: [boolean, boolean];
  ply: number;
}

export interface CompiledFormat {
  engineSemver: string;
  formatId: string;
  formatHash: string;
  rulesFlags: EngineRulesFlags;
  /** Dense array: 0..N-1 = sorted cards, N = DRONE token, N+1 = MICROSAT token */
  cardsByNumId: readonly CardMech[];
  idToNumId: Readonly<Record<string, number>>;
  droneNumId: number;
  microsatNumId: number;
}

export interface MatchDeckConfig {
  name: string;
  isBot: boolean;
  botId?: string;
  colonyId: string;
  directorId: string;
  mainDeck: string[];
}

export interface MatchSetupConfig {
  seed: number;
  players: [MatchDeckConfig, MatchDeckConfig];
  /** Defaults to true (Open Decklists); false only for unrated Hidden List seeks */
  openDecklists?: boolean;
}

export interface MatchReplay {
  v: 1;
  engineSemver: string;
  formatId: string;
  formatHash: string;
  openDecklists?: boolean;
  seed: number;
  players: [MatchDeckConfig, MatchDeckConfig];
  actions: GameAction[];
  terminalStateHash: string;
}

export interface EngineApi {
  compileFormat(params: {
    formatId: string;
    formatHash: string;
    rulesFlags: EngineRulesFlags;
    cards: readonly CardMech[];
  }): CompiledFormat;
  createMatch(format: CompiledFormat, config: MatchSetupConfig): GameState;
  cloneState(state: GameState): GameState;
  getLegalActions(state: GameState, format: CompiledFormat): GameAction[];
  step(state: GameState, action: GameAction, format: CompiledFormat): GameState;
  redactStateForPlayer(
    state: GameState,
    viewer: PlayerId,
    openDecklists?: boolean,
  ): PlayerObservation;
  computeEffectiveCost(
    state: GameState,
    playerId: PlayerId,
    cardNumId: number,
    format: CompiledFormat,
  ): number;
  hashGameState(state: GameState): string;
}
