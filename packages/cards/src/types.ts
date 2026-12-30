// FROZEN CONTRACT (Wave 0) — Read-only for Wave 1 & Wave 2 sub-agents.

export type Doctrine = "KINETIC" | "LOGISTICS" | "CYBERNETICS" | "SUBVERSION";
export type Stance = "DOMINION" | "SYMBIOSIS";
export type Aspect = Doctrine | Stance;

export type Polity =
  | "DROP_FOUNDRIES"
  | "STEWARD_GRID"
  | "THE_AUDIT"
  | "THE_BLINDSPOT"
  | "COLONIAL_BASELINE";

export type Arena = "SURFACE" | "ORBITAL";

export type CardType = "COLONY" | "DIRECTOR" | "UNIT" | "EVENT" | "TOKEN";

export type StaticKeyword =
  | "SENTINEL"
  | "SHIELDED"
  | "OVERWHELM"
  | "AMBUSH"
  | "SABOTEUR"
  | "ELUSIVE";

export type Primitive =
  | StaticKeyword
  | "ARMOR_1"
  | "ARMOR_2"
  | "RAID_1"
  | "RAID_2"
  | "RESTORE_1"
  | "RESTORE_2";

export type TempKeyword = "OVERWHELM" | "ARMOR_1";

export type TokenKind = "DRONE" | "MICROSAT";

export type TriggerTiming =
  | "COMMAND_ACTION"
  | "ON_PLAY"
  | "ON_ATTACK"
  | "ON_DEFEAT"
  | "EVENT";

export type OptionalCostKind =
  | "EXHAUST_FRIENDLY_UNIT"
  | "DEFEAT_FRIENDLY_UNIT"
  | "DAMAGE_FRIENDLY_UNIT"
  | "BOUNCE_FRIENDLY_UNIT";

export interface UnitTargetFilter {
  arena?: Arena;
  sameArenaAsSelf?: boolean;
  sameArenaAsSlot?: number;
  distinctFromSlot?: number;
  sameArenaGroup?: boolean;
  excludeSelf?: boolean;
  excludeDirector?: boolean;
  maxCost?: number;
  maxRemainingHp?: number;
  damagedOnly?: boolean;
  exhaustedOnly?: boolean;
  readyOnly?: boolean;
  keyword?: StaticKeyword;
  isDrone?: boolean;
  isDroneOrMaxCost1?: boolean;
}

export type TargetScope =
  | "FRIENDLY_UNIT"
  | "ENEMY_UNIT"
  | "ANY_UNIT"
  | "ANY_UNIT_OR_FRIENDLY_COLONY"
  | "ENEMY_UNIT_OR_RESOURCE";

export interface TargetSlotSpec {
  slot: number;
  scope: TargetScope;
  minCount?: number;
  maxCount?: number;
  filter?: UnitTargetFilter;
}

export type EffectTarget =
  | { kind: "SLOT"; slot: number }
  | { kind: "SELF" }
  | { kind: "FRIENDLY_COLONY" }
  | { kind: "ENEMY_COLONY" }
  | { kind: "ALL_UNITS"; arena?: Arena; excludeSelf?: boolean }
  | { kind: "ALL_FRIENDLY_UNITS"; arena?: Arena; excludeSelf?: boolean }
  | { kind: "ALL_ENEMY_UNITS"; arena?: Arena };

/** Exhaustive 8-predicate ConditionAST (Section 15.2) */
export type ConditionAST =
  | { op: "PLAYED_CARD_THIS_ROUND"; arena?: Arena; cardType?: "EVENT" | "UNIT" }
  | { op: "CONTROLS_UNIT"; arena?: Arena; keyword?: StaticKeyword; excludeSelf?: boolean }
  | { op: "CONTROLS_BOTH_ARENAS" }
  | { op: "ENEMY_UNIT_DAMAGED_THIS_ROUND" }
  | { op: "MIN_RESOURCES"; count: number }
  | { op: "DEFENDER_IS_COLONY" }
  | { op: "DEFENDER_IS_EXHAUSTED" }
  | { op: "OPTIONAL_COST_PAID"; costKind: OptionalCostKind; filter?: UnitTargetFilter };

/** Exhaustive 14-opcode AtomicEffectAST (Section 15.2) */
export type AtomicEffectAST =
  | {
      op: "DEAL_DAMAGE";
      amount: number | "SOURCE_ATK";
      sourceSlot?: number;
      target: EffectTarget;
      arenaBonus?: { arena: Arena; amount: number };
      conditionalAmount?: { condition: ConditionAST; amount: number };
      condition?: ConditionAST;
    }
  | {
      op: "HEAL_DAMAGE";
      amount: number;
      colonyAmount?: number;
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "DEFEAT_UNIT";
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "MODIFY_TEMP_STATS";
      atkDelta: number;
      hpDelta: number;
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "GRANT_TEMP_KEYWORD";
      keyword: TempKeyword;
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "ADD_COUNTERS";
      count: number;
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "GRANT_SHIELD";
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "CREATE_TOKENS";
      token: TokenKind;
      count: number;
      condition?: ConditionAST;
    }
  | {
      op: "RAMP_TOP_DECK";
      exhausted: true;
      condition?: ConditionAST;
    }
  | {
      op: "READY_RESOURCES";
      count: number;
      condition?: ConditionAST;
    }
  | {
      op: "EXHAUST_ENEMY_RES";
      count: number;
      condition?: ConditionAST;
    }
  | {
      op: "EXHAUST_UNITS";
      target: EffectTarget;
      condition?: ConditionAST;
    }
  | {
      op: "BOUNCE_UNIT";
      target: EffectTarget;
      costDiscountThisRound?: number;
      condition?: ConditionAST;
    }
  | {
      op: "DRAW_CARDS";
      count: number;
      thenDiscard?: number;
      taxOpponentEvents?: number;
      condition?: ConditionAST;
    };

export interface AbilityCost {
  resourceCost?: number;
  exhaustDirector?: boolean;
  optionalCost?: {
    kind: OptionalCostKind;
    amount?: number;
    filter?: UnitTargetFilter;
  };
}

export interface AbilitySpec {
  timing: TriggerTiming;
  optional?: boolean;
  condition?: ConditionAST;
  cost?: AbilityCost;
  targetSlots?: TargetSlotSpec[];
  effects: AtomicEffectAST[];
}

export interface ColonyCardMech {
  id: string;
  cardType: "COLONY";
  aspects: [Doctrine];
  hp: number;
}

export interface DirectorCardMech {
  id: string;
  cardType: "DIRECTOR";
  aspects: [Doctrine, Stance];
  deployCost: number;
  arena: Arena;
  atk: number;
  hp: number;
  primitives: Primitive[];
  commandAction: AbilitySpec;
  onAttack?: AbilitySpec;
}

export interface UnitCardMech {
  id: string;
  cardType: "UNIT";
  cost: number;
  aspects: Aspect[];
  arena: Arena;
  atk: number;
  hp: number;
  primitives: Primitive[];
  trigger?: AbilitySpec;
}

export interface EventCardMech {
  id: string;
  cardType: "EVENT";
  cost: number;
  aspects: Aspect[];
  ability: AbilitySpec;
}

export interface TokenCardMech {
  id: string;
  cardType: "TOKEN";
  cost: 0;
  aspects: [];
  arena: Arena;
  atk: number;
  hp: number;
  primitives: Primitive[];
}

export type DeckableCardMech = ColonyCardMech | DirectorCardMech | UnitCardMech | EventCardMech;
export type CardMech = DeckableCardMech | TokenCardMech;

export type DraftTier = "FIXED" | "COMMON" | "UNCOMMON" | "RARE";

export interface CardMeta {
  id: string;
  name: string;
  polity: Polity;
  rulesText: string;
  commandText?: string;
  commandFlavorText?: string;
  commandArtPrompt?: string;
  commandArtAsset?: string;
  flavorText: string;
  draftTier?: DraftTier;
  artPrompt?: string;
  artAsset?: string;
}

export type CardFull = CardMech & CardMeta;

export interface EngineRulesFlags {
  upgrades: boolean;
  utilityColonies: boolean;
  maxHandSize: number;
  maxArenaUnits: number;
  fatigueDamage: number;
}

export interface SetManifest {
  setId: string;
  name: string;
  engineSemver: string;
  mechHash: string;
  cardCount: number;
  locked: boolean;
}

export interface FormatManifest {
  formatId: string;
  name: string;
  sets: string[];
  rulesFlags: EngineRulesFlags;
  setMechHashes: Record<string, string>;
  formatHash: string;
}

export interface DeckList {
  id: string;
  name: string;
  description?: string;
  colonyId: string;
  directorId: string;
  mainDeck: string[];
}

export interface SetsLockfile {
  lockedSets: Record<string, string>;
}

export interface RegistryIndex {
  apiVersion: "v1";
  sets: SetManifest[];
  formats: FormatManifest[];
  latestSetId: string;
  latestFormatId: string;
}
