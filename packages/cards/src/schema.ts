import { z } from "zod";
import type { CardMech, DeckableCardMech } from "./types.js";

export const DoctrineSchema = z.enum(["KINETIC", "LOGISTICS", "CYBERNETICS", "SUBVERSION"]);
export const StanceSchema = z.enum(["DOMINION", "SYMBIOSIS"]);
export const AspectSchema = z.union([DoctrineSchema, StanceSchema]);

export const PolitySchema = z.enum([
  "DROP_FOUNDRIES",
  "STEWARD_GRID",
  "THE_AUDIT",
  "THE_BLINDSPOT",
  "COLONIAL_BASELINE",
]);

export const ArenaSchema = z.enum(["SURFACE", "ORBITAL"]);

export const StaticKeywordSchema = z.enum([
  "SENTINEL",
  "SHIELDED",
  "OVERWHELM",
  "AMBUSH",
  "SABOTEUR",
  "ELUSIVE",
]);

export const PrimitiveSchema = z.enum([
  "SENTINEL",
  "SHIELDED",
  "OVERWHELM",
  "AMBUSH",
  "SABOTEUR",
  "ELUSIVE",
  "ARMOR_1",
  "ARMOR_2",
  "RAID_1",
  "RAID_2",
  "RESTORE_1",
  "RESTORE_2",
]);

export const TempKeywordSchema = z.enum(["OVERWHELM", "ARMOR_1"]);
export const TokenKindSchema = z.enum(["DRONE", "MICROSAT"]);
export const TriggerTimingSchema = z.enum([
  "COMMAND_ACTION",
  "ON_PLAY",
  "ON_ATTACK",
  "ON_DEFEAT",
  "EVENT",
]);

export const OptionalCostKindSchema = z.enum([
  "EXHAUST_FRIENDLY_UNIT",
  "DEFEAT_FRIENDLY_UNIT",
  "DAMAGE_FRIENDLY_UNIT",
  "BOUNCE_FRIENDLY_UNIT",
]);

export const UnitTargetFilterSchema = z
  .object({
    arena: ArenaSchema.optional(),
    sameArenaAsSelf: z.boolean().optional(),
    sameArenaAsSlot: z.number().int().min(0).optional(),
    distinctFromSlot: z.number().int().min(0).optional(),
    sameArenaGroup: z.boolean().optional(),
    excludeSelf: z.boolean().optional(),
    excludeDirector: z.boolean().optional(),
    maxCost: z.number().int().min(0).optional(),
    maxRemainingHp: z.number().int().min(1).optional(),
    damagedOnly: z.boolean().optional(),
    exhaustedOnly: z.boolean().optional(),
    readyOnly: z.boolean().optional(),
    keyword: StaticKeywordSchema.optional(),
    isDrone: z.boolean().optional(),
    isDroneOrMaxCost1: z.boolean().optional(),
  })
  .strict();

export const TargetScopeSchema = z.enum([
  "FRIENDLY_UNIT",
  "ENEMY_UNIT",
  "ANY_UNIT",
  "ANY_UNIT_OR_FRIENDLY_COLONY",
  "ENEMY_UNIT_OR_RESOURCE",
]);

export const TargetSlotSpecSchema = z
  .object({
    slot: z.number().int().min(0),
    scope: TargetScopeSchema,
    minCount: z.number().int().min(0).optional(),
    maxCount: z.number().int().min(1).optional(),
    filter: UnitTargetFilterSchema.optional(),
  })
  .strict();

export const EffectTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("SLOT"), slot: z.number().int().min(0) }).strict(),
  z.object({ kind: z.literal("SELF") }).strict(),
  z.object({ kind: z.literal("FRIENDLY_COLONY") }).strict(),
  z.object({ kind: z.literal("ENEMY_COLONY") }).strict(),
  z
    .object({
      kind: z.literal("ALL_UNITS"),
      arena: ArenaSchema.optional(),
      excludeSelf: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("ALL_FRIENDLY_UNITS"),
      arena: ArenaSchema.optional(),
      excludeSelf: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("ALL_ENEMY_UNITS"),
      arena: ArenaSchema.optional(),
    })
    .strict(),
]);

export const ConditionASTSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("PLAYED_CARD_THIS_ROUND"),
      arena: ArenaSchema.optional(),
      cardType: z.enum(["EVENT", "UNIT"]).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("CONTROLS_UNIT"),
      arena: ArenaSchema.optional(),
      keyword: StaticKeywordSchema.optional(),
      excludeSelf: z.boolean().optional(),
    })
    .strict(),
  z.object({ op: z.literal("CONTROLS_BOTH_ARENAS") }).strict(),
  z.object({ op: z.literal("ENEMY_UNIT_DAMAGED_THIS_ROUND") }).strict(),
  z.object({ op: z.literal("MIN_RESOURCES"), count: z.number().int().min(0) }).strict(),
  z.object({ op: z.literal("DEFENDER_IS_COLONY") }).strict(),
  z.object({ op: z.literal("DEFENDER_IS_EXHAUSTED") }).strict(),
  z
    .object({
      op: z.literal("OPTIONAL_COST_PAID"),
      costKind: OptionalCostKindSchema,
      filter: UnitTargetFilterSchema.optional(),
    })
    .strict(),
]);

export const AtomicEffectASTSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("DEAL_DAMAGE"),
      amount: z.union([z.number().int().min(1), z.literal("SOURCE_ATK")]),
      sourceSlot: z.number().int().min(0).optional(),
      target: EffectTargetSchema,
      arenaBonus: z
        .object({
          arena: ArenaSchema,
          amount: z.number().int().min(1),
        })
        .strict()
        .optional(),
      conditionalAmount: z
        .object({
          condition: ConditionASTSchema,
          amount: z.number().int().min(1),
        })
        .strict()
        .optional(),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("HEAL_DAMAGE"),
      amount: z.number().int().min(1),
      colonyAmount: z.number().int().min(1).optional(),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("DEFEAT_UNIT"),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("MODIFY_TEMP_STATS"),
      atkDelta: z.number().int(),
      hpDelta: z.number().int(),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("GRANT_TEMP_KEYWORD"),
      keyword: TempKeywordSchema,
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("ADD_COUNTERS"),
      count: z.number().int().min(1),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("GRANT_SHIELD"),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("CREATE_TOKENS"),
      token: TokenKindSchema,
      count: z.number().int().min(1),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("RAMP_TOP_DECK"),
      exhausted: z.literal(true),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("READY_RESOURCES"),
      count: z.number().int().min(1),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("EXHAUST_ENEMY_RES"),
      count: z.number().int().min(1),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("EXHAUST_UNITS"),
      target: EffectTargetSchema,
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("BOUNCE_UNIT"),
      target: EffectTargetSchema,
      costDiscountThisRound: z.number().int().min(1).optional(),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("DRAW_CARDS"),
      count: z.number().int().min(1),
      thenDiscard: z.number().int().min(1).optional(),
      taxOpponentEvents: z.number().int().min(1).optional(),
      condition: ConditionASTSchema.optional(),
    })
    .strict(),
]);

export const AbilityCostSchema = z
  .object({
    resourceCost: z.number().int().min(0).optional(),
    exhaustDirector: z.boolean().optional(),
    optionalCost: z
      .object({
        kind: OptionalCostKindSchema,
        amount: z.number().int().min(1).optional(),
        filter: UnitTargetFilterSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const AbilitySpecSchema = z
  .object({
    timing: TriggerTimingSchema,
    optional: z.boolean().optional(),
    condition: ConditionASTSchema.optional(),
    cost: AbilityCostSchema.optional(),
    targetSlots: z.array(TargetSlotSpecSchema).min(1).optional(),
    effects: z.array(AtomicEffectASTSchema).min(1).max(3),
  })
  .strict();

export const ColonyCardMechSchema = z
  .object({
    id: z.string().regex(/^COL-\d{2}$/),
    cardType: z.literal("COLONY"),
    aspects: z.tuple([DoctrineSchema]),
    hp: z.number().int().min(1),
  })
  .strict();

export const DirectorCardMechSchema = z
  .object({
    id: z.string().regex(/^DIR-\d{2}$/),
    cardType: z.literal("DIRECTOR"),
    aspects: z.tuple([DoctrineSchema, StanceSchema]),
    deployCost: z.number().int().min(1),
    arena: ArenaSchema,
    atk: z.number().int().min(0),
    hp: z.number().int().min(1),
    primitives: z.array(PrimitiveSchema),
    commandAction: AbilitySpecSchema,
    onAttack: AbilitySpecSchema.optional(),
  })
  .strict();

export const UnitCardMechSchema = z
  .object({
    id: z.string().regex(/^(KIN|LOG|CYB|SUB|STN|NEU)-\d{2}$/),
    cardType: z.literal("UNIT"),
    cost: z.number().int().min(0),
    aspects: z.array(AspectSchema).max(2),
    arena: ArenaSchema,
    atk: z.number().int().min(0),
    hp: z.number().int().min(1),
    primitives: z.array(PrimitiveSchema),
    trigger: AbilitySpecSchema.optional(),
  })
  .strict();

export const EventCardMechSchema = z
  .object({
    id: z.string().regex(/^(KIN|LOG|CYB|SUB|STN|NEU)-\d{2}$/),
    cardType: z.literal("EVENT"),
    cost: z.number().int().min(0),
    aspects: z.array(AspectSchema).max(2),
    ability: AbilitySpecSchema,
  })
  .strict();

export const TokenCardMechSchema = z
  .object({
    id: z.string().regex(/^TOK-[A-Z0-9_-]+$/),
    cardType: z.literal("TOKEN"),
    cost: z.literal(0),
    aspects: z.tuple([]),
    arena: ArenaSchema,
    atk: z.number().int().min(0),
    hp: z.number().int().min(1),
    primitives: z.array(PrimitiveSchema),
  })
  .strict();

export const DeckableCardMechSchema: z.ZodType<DeckableCardMech, z.ZodTypeDef, unknown> =
  z.discriminatedUnion("cardType", [
    ColonyCardMechSchema,
    DirectorCardMechSchema,
    UnitCardMechSchema,
    EventCardMechSchema,
  ]) as unknown as z.ZodType<DeckableCardMech, z.ZodTypeDef, unknown>;

export const CardMechSchema: z.ZodType<CardMech, z.ZodTypeDef, unknown> =
  z.discriminatedUnion("cardType", [
    ColonyCardMechSchema,
    DirectorCardMechSchema,
    UnitCardMechSchema,
    EventCardMechSchema,
    TokenCardMechSchema,
  ]) as unknown as z.ZodType<CardMech, z.ZodTypeDef, unknown>;

export const DraftTierSchema = z.enum(["FIXED", "COMMON", "UNCOMMON", "RARE"]);

export const CardMetaSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    polity: PolitySchema,
    rulesText: z.string(),
    commandText: z.string().min(1).optional(),
    commandFlavorText: z.string().min(1).optional(),
    commandArtPrompt: z.string().min(1).optional(),
    commandArtAsset: z.string().min(1).optional(),
    flavorText: z.string().min(1),
    draftTier: DraftTierSchema.optional(),
    artPrompt: z.string().min(1).optional(),
    artAsset: z.string().min(1).optional(),
  })
  .strict();

export const DeckListSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    colonyId: z.string().regex(/^COL-\d{2}$/),
    directorId: z.string().regex(/^DIR-\d{2}$/),
    mainDeck: z.array(z.string().min(1)).length(40),
  })
  .strict();

export const EngineRulesFlagsSchema = z
  .object({
    upgrades: z.boolean(),
    utilityColonies: z.boolean(),
    maxHandSize: z.number().int().min(1),
    maxArenaUnits: z.number().int().min(1),
    fatigueDamage: z.number().int().min(1),
  })
  .strict();

export const SetManifestSchema = z
  .object({
    setId: z.string().min(1),
    name: z.string().min(1),
    engineSemver: z.string().regex(/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/),
    mechHash: z.string().regex(/^[0-9a-f]{64}$/),
    cardCount: z.number().int().min(1),
    locked: z.boolean(),
  })
  .strict();

export const FormatManifestSchema = z
  .object({
    formatId: z.string().min(1),
    name: z.string().min(1),
    sets: z.array(z.string().min(1)).min(1),
    rulesFlags: EngineRulesFlagsSchema,
    setMechHashes: z.record(z.string().min(1), z.string().regex(/^[0-9a-f]{64}$/)),
    formatHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export const SetsLockfileSchema = z
  .object({
    lockedSets: z.record(z.string().min(1), z.string().regex(/^[0-9a-f]{64}$/)),
  })
  .strict();

export const RegistryIndexSchema = z
  .object({
    apiVersion: z.literal("v1"),
    sets: z.array(SetManifestSchema),
    formats: z.array(FormatManifestSchema),
    latestSetId: z.string().min(1),
    latestFormatId: z.string().min(1),
  })
  .strict();
