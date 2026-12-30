import fs from "node:fs";
import path from "node:path";
import {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
} from "../../cards/dist/index.js";
import { compileFormat } from "../../engine/dist/index.js";
import { isInteractiveDisruptor } from "../../bots/dist/index.js";

const format = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

const ALL_STARTERS = [...STARTER_DECKS, ...SECONDARY_STARTER_DECKS];

const aspectMap = {
  KINETIC: ".kinetic",
  LOGISTICS: ".logistics",
  CYBERNETICS: ".cybernetics",
  SUBVERSION: ".subversion",
  DOMINION: ".dominion",
  SYMBIOSIS: ".symbiosis",
};

const arenaMap = {
  SURFACE: ".surface",
  ORBITAL: ".orbital",
};

const kwMap = {
  SENTINEL: ".sentinel",
  SHIELDED: ".shielded",
  OVERWHELM: ".overwhelm",
  AMBUSH: ".ambush",
  SABOTEUR: ".saboteur",
  ELUSIVE: ".elusive",
};

const timingMap = {
  COMMAND_ACTION: ".command_action",
  ON_PLAY: ".on_play",
  ON_ATTACK: ".on_attack",
  ON_DEFEAT: ".on_defeat",
  EVENT: ".event",
};

const scopeMap = {
  FRIENDLY_UNIT: ".friendly_unit",
  ENEMY_UNIT: ".enemy_unit",
  ANY_UNIT: ".any_unit",
  ANY_UNIT_OR_FRIENDLY_COLONY: ".any_unit_or_friendly_colony",
  ENEMY_UNIT_OR_RESOURCE: ".enemy_unit_or_resource",
};

const optCostMap = {
  EXHAUST_FRIENDLY_UNIT: ".exhaust_friendly_unit",
  DEFEAT_FRIENDLY_UNIT: ".defeat_friendly_unit",
  DAMAGE_FRIENDLY_UNIT: ".damage_friendly_unit",
  BOUNCE_FRIENDLY_UNIT: ".bounce_friendly_unit",
};

function emitFilter(f) {
  if (!f) return ".{}";
  const parts = [];
  if (f.arena !== undefined) parts.push(`.arena = ${arenaMap[f.arena]}`);
  if (f.sameArenaAsSelf) parts.push(`.same_arena_as_self = true`);
  if (f.sameArenaAsSlot !== undefined) parts.push(`.same_arena_as_slot = ${f.sameArenaAsSlot}`);
  if (f.distinctFromSlot !== undefined) parts.push(`.distinct_from_slot = ${f.distinctFromSlot}`);
  if (f.sameArenaGroup) parts.push(`.same_arena_group = true`);
  if (f.excludeSelf) parts.push(`.exclude_self = true`);
  if (f.excludeDirector) parts.push(`.exclude_director = true`);
  if (f.maxCost !== undefined) parts.push(`.max_cost = ${f.maxCost}`);
  if (f.maxRemainingHp !== undefined) parts.push(`.max_remaining_hp = ${f.maxRemainingHp}`);
  if (f.damagedOnly) parts.push(`.damaged_only = true`);
  if (f.exhaustedOnly) parts.push(`.exhausted_only = true`);
  if (f.readyOnly) parts.push(`.ready_only = true`);
  if (f.keyword !== undefined) parts.push(`.keyword = ${kwMap[f.keyword]}`);
  if (f.isDrone) parts.push(`.is_drone = true`);
  if (f.isDroneOrMaxCost1) parts.push(`.is_drone_or_max_cost_1 = true`);
  return `.{ ${parts.join(", ")} }`;
}

function emitCondition(c) {
  const opMap = {
    PLAYED_CARD_THIS_ROUND: ".played_card_this_round",
    CONTROLS_UNIT: ".controls_unit",
    CONTROLS_BOTH_ARENAS: ".controls_both_arenas",
    ENEMY_UNIT_DAMAGED_THIS_ROUND: ".enemy_unit_damaged_this_round",
    MIN_RESOURCES: ".min_resources",
    DEFENDER_IS_COLONY: ".defender_is_colony",
    DEFENDER_IS_EXHAUSTED: ".defender_is_exhausted",
    OPTIONAL_COST_PAID: ".optional_cost_paid",
  };
  const parts = [`.op = ${opMap[c.op]}`];
  if (c.arena !== undefined) parts.push(`.arena = ${arenaMap[c.arena]}`);
  if (c.cardType === "EVENT") parts.push(`.card_type = .event`);
  else if (c.cardType === "UNIT") parts.push(`.card_type = .unit`);
  if (c.keyword !== undefined) parts.push(`.keyword = ${kwMap[c.keyword]}`);
  if (c.excludeSelf) parts.push(`.exclude_self = true`);
  if (c.count !== undefined) parts.push(`.count = ${c.count}`);
  return `.{ ${parts.join(", ")} }`;
}

function emitEffectTarget(t) {
  if (!t) return `.{ .kind = .self }`;
  const kindMap = {
    SLOT: ".slot",
    SELF: ".self",
    FRIENDLY_COLONY: ".friendly_colony",
    ENEMY_COLONY: ".enemy_colony",
    ALL_UNITS: ".all_units",
    ALL_FRIENDLY_UNITS: ".all_friendly_units",
    ALL_ENEMY_UNITS: ".all_enemy_units",
  };
  const parts = [`.kind = ${kindMap[t.kind]}`];
  if (t.slot !== undefined) parts.push(`.slot = ${t.slot}`);
  if (t.arena !== undefined) parts.push(`.arena = ${arenaMap[t.arena]}`);
  if (t.excludeSelf) parts.push(`.exclude_self = true`);
  return `.{ ${parts.join(", ")} }`;
}

function emitEffect(e) {
  const opMap = {
    DEAL_DAMAGE: ".deal_damage",
    HEAL_DAMAGE: ".heal_damage",
    DEFEAT_UNIT: ".defeat_unit",
    MODIFY_TEMP_STATS: ".modify_temp_stats",
    GRANT_TEMP_KEYWORD: ".grant_temp_keyword",
    ADD_COUNTERS: ".add_counters",
    GRANT_SHIELD: ".grant_shield",
    CREATE_TOKENS: ".create_tokens",
    RAMP_TOP_DECK: ".ramp_top_deck",
    READY_RESOURCES: ".ready_resources",
    EXHAUST_ENEMY_RES: ".exhaust_enemy_res",
    EXHAUST_UNITS: ".exhaust_units",
    BOUNCE_UNIT: ".bounce_unit",
    DRAW_CARDS: ".draw_cards",
  };
  const parts = [`.op = ${opMap[e.op]}`];
  if (e.amount === "SOURCE_ATK") {
    parts.push(`.amount_is_source_atk = true`);
  } else if (e.amount !== undefined) {
    parts.push(`.amount = ${e.amount}`);
  }
  if (e.sourceSlot !== undefined) parts.push(`.source_slot = ${e.sourceSlot}`);
  if (e.colonyAmount !== undefined) parts.push(`.colony_amount = ${e.colonyAmount}`);
  if (e.atkDelta !== undefined) parts.push(`.atk_delta = ${e.atkDelta}`);
  if (e.hpDelta !== undefined) parts.push(`.hp_delta = ${e.hpDelta}`);
  if (e.count !== undefined) parts.push(`.count = ${e.count}`);
  if (e.keyword !== undefined) {
    parts.push(`.temp_keyword = ${e.keyword === "OVERWHELM" ? ".overwhelm" : ".armor_1"}`);
  }
  if (e.token !== undefined) {
    parts.push(`.token = ${e.token === "DRONE" ? ".drone" : ".microsat"}`);
  }
  if (e.costDiscountThisRound !== undefined) {
    parts.push(`.cost_discount_this_round = ${e.costDiscountThisRound}`);
  }
  if (e.thenDiscard !== undefined) parts.push(`.then_discard = ${e.thenDiscard}`);
  if (e.taxOpponentEvents !== undefined) parts.push(`.tax_opponent_events = ${e.taxOpponentEvents}`);
  if (e.target !== undefined) parts.push(`.target = ${emitEffectTarget(e.target)}`);
  if (e.arenaBonus) {
    parts.push(`.arena_bonus_arena = ${arenaMap[e.arenaBonus.arena]}`);
    parts.push(`.arena_bonus_amount = ${e.arenaBonus.amount}`);
  }
  if (e.conditionalAmount) {
    parts.push(`.has_conditional_amount = true`);
    parts.push(`.conditional_amount_cond = ${emitCondition(e.conditionalAmount.condition)}`);
    parts.push(`.conditional_amount_val = ${e.conditionalAmount.amount}`);
  }
  if (e.condition) {
    parts.push(`.has_condition = true`);
    parts.push(`.condition = ${emitCondition(e.condition)}`);
  }
  return `.{ ${parts.join(", ")} }`;
}

function emitSlot(s) {
  const parts = [
    `.slot = ${s.slot}`,
    `.scope = ${scopeMap[s.scope]}`,
    `.min_count = ${s.minCount ?? 1}`,
    `.max_count = ${s.maxCount ?? 1}`,
  ];
  if (s.filter) {
    parts.push(`.has_filter = true`);
    parts.push(`.filter = ${emitFilter(s.filter)}`);
  }
  return `.{ ${parts.join(", ")} }`;
}

function emitAbility(ab) {
  const parts = [`.timing = ${timingMap[ab.timing]}`];
  if (ab.optional) parts.push(`.optional = true`);
  if (ab.condition) {
    parts.push(`.has_condition = true`);
    parts.push(`.condition = ${emitCondition(ab.condition)}`);
  }
  if (ab.cost) {
    if (ab.cost.resourceCost !== undefined) parts.push(`.resource_cost = ${ab.cost.resourceCost}`);
    if (ab.cost.exhaustDirector === false) parts.push(`.exhaust_director = false`);
    if (ab.cost.optionalCost) {
      const oc = ab.cost.optionalCost;
      const ocParts = [`.kind = ${optCostMap[oc.kind]}`];
      if (oc.amount !== undefined) ocParts.push(`.amount = ${oc.amount}`);
      if (oc.filter) {
        ocParts.push(`.has_filter = true`);
        ocParts.push(`.filter = ${emitFilter(oc.filter)}`);
      }
      parts.push(`.has_optional_cost = true`);
      parts.push(`.optional_cost = .{ ${ocParts.join(", ")} }`);
    }
  }
  if (ab.targetSlots && ab.targetSlots.length > 0) {
    parts.push(`.target_slots = &[_]t.TargetSlotSpec{ ${ab.targetSlots.map(emitSlot).join(", ")} }`);
  }
  if (ab.effects && ab.effects.length > 0) {
    parts.push(`.effects = &[_]t.AtomicEffectAST{ ${ab.effects.map(emitEffect).join(", ")} }`);
  }
  return `.{ ${parts.join(", ")} }`;
}

function computePrimitives(prims) {
  let mask = 0;
  let armor = 0;
  let raid = 0;
  let restore = 0;
  for (const p of prims ?? []) {
    if (p === "SENTINEL") mask |= 1;
    else if (p === "SHIELDED") mask |= 2;
    else if (p === "OVERWHELM") mask |= 4;
    else if (p === "AMBUSH") mask |= 8;
    else if (p === "SABOTEUR") mask |= 16;
    else if (p === "ELUSIVE") mask |= 32;
    else if (p === "ARMOR_1") armor += 1;
    else if (p === "ARMOR_2") armor += 2;
    else if (p === "RAID_1") raid += 1;
    else if (p === "RAID_2") raid += 2;
    else if (p === "RESTORE_1") restore += 1;
    else if (p === "RESTORE_2") restore += 2;
  }
  return { mask, armor, raid, restore };
}

const lines = [];
lines.push("// AUTO-GENERATED from packages/cards/sets/zero-margin-v0.1.0-draft/cards.mech.json");
lines.push("// Do not edit by hand; run `node packages/engine-zig/scripts/gen-cards.mjs`.");
lines.push('const t = @import("types.zig");');
lines.push("");
lines.push(`pub const NUM_CARDS: usize = ${format.cardsByNumId.length};`);
lines.push(`pub const DRONE_NUM_ID: u16 = ${format.droneNumId};`);
lines.push(`pub const MICROSAT_NUM_ID: u16 = ${format.microsatNumId};`);
lines.push(`pub const DIR_02_NUM_ID: u16 = ${format.idToNumId["DIR-02"]};`);
lines.push(`pub const DIR_06_NUM_ID: u16 = ${format.idToNumId["DIR-06"]};`);
lines.push(`pub const SUB_15_NUM_ID: u16 = ${format.idToNumId["SUB-15"]};`);
lines.push(`pub const RULES_FLAGS: t.RulesFlags = .{`);
lines.push(`    .max_hand_size = ${format.rulesFlags.maxHandSize},`);
lines.push(`    .max_arena_units = ${format.rulesFlags.maxArenaUnits},`);
lines.push(`    .fatigue_damage = ${format.rulesFlags.fatigueDamage},`);
lines.push(`};`);
lines.push("");
lines.push(`pub const CARDS: [NUM_CARDS]t.CardDef = .{`);

for (let id = 0; id < format.cardsByNumId.length; id++) {
  const c = format.cardsByNumId[id];
  const typeMap = {
    COLONY: ".colony",
    DIRECTOR: ".director",
    UNIT: ".unit",
    EVENT: ".event",
    TOKEN: ".token",
  };
  const aspects = c.aspects ?? [];
  const a0 = aspects[0] ? aspectMap[aspects[0]] : ".kinetic";
  const a1 = aspects[1] ? aspectMap[aspects[1]] : ".kinetic";
  const prims = computePrimitives(c.primitives);
  const cost = c.cardType === "DIRECTOR" ? c.deployCost : (c.cost ?? 0);
  const arena = c.arena ? arenaMap[c.arena] : ".surface";
  const atk = c.atk ?? 0;
  const hp = c.hp ?? 0;
  const disruptor = isInteractiveDisruptor(c);
  const healsColony =
    c.cardType === "UNIT" && c.trigger?.effects?.some((e) => e.op === "HEAL_DAMAGE") ? true : false;
  const ramps =
    (c.cardType === "UNIT" && c.trigger?.effects?.some((e) => e.op === "RAMP_TOP_DECK")) ||
    (c.cardType === "EVENT" && c.ability?.effects?.some((e) => e.op === "RAMP_TOP_DECK"))
      ? true
      : false;
  const removes =
    c.cardType === "EVENT" &&
    c.ability?.effects?.some(
      (e) => e.op === "DEAL_DAMAGE" || e.op === "DEFEAT_UNIT" || e.op === "BOUNCE_UNIT",
    )
      ? true
      : false;

  const fields = [
    `.id = "${c.id}"`,
    `.card_type = ${typeMap[c.cardType]}`,
    `.aspects = .{ ${a0}, ${a1} }`,
    `.aspects_len = ${aspects.length}`,
    `.cost = ${cost}`,
    `.arena = ${arena}`,
    `.atk = ${atk}`,
    `.hp = ${hp}`,
    `.keywords_mask = ${prims.mask}`,
    `.armor = ${prims.armor}`,
    `.raid = ${prims.raid}`,
    `.restore = ${prims.restore}`,
    `.is_interactive_disruptor = ${disruptor}`,
    `.heals_colony_on_trigger = ${healsColony}`,
    `.ramps_on_trigger = ${ramps}`,
    `.removes_on_event = ${removes}`,
  ];
  if (c.cardType === "DIRECTOR") {
    fields.push(`.command_action = ${emitAbility(c.commandAction)}`);
    if (c.onAttack) fields.push(`.on_attack = ${emitAbility(c.onAttack)}`);
  }
  if (c.cardType === "UNIT" && c.trigger) {
    fields.push(`.trigger = ${emitAbility(c.trigger)}`);
  }
  if (c.cardType === "EVENT") {
    fields.push(`.ability = ${emitAbility(c.ability)}`);
  }
  lines.push(`    // ${id}: ${c.id}`);
  lines.push(`    .{ ${fields.join(", ")} },`);
}

lines.push(`};`);
lines.push("");
lines.push(`pub const STARTER_DECKS: [${ALL_STARTERS.length}]t.DeckConfig = .{`);
for (const d of ALL_STARTERS) {
  const col = format.idToNumId[d.colonyId];
  const dir = format.idToNumId[d.directorId];
  const main = d.mainDeck.map((cid) => format.idToNumId[cid]);
  lines.push(`    .{`);
  lines.push(`        .name = "${d.id}",`);
  lines.push(`        .colony_num_id = ${col},`);
  lines.push(`        .director_num_id = ${dir},`);
  lines.push(`        .main_deck = .{ ${main.join(", ")} },`);
  lines.push(`    },`);
}
lines.push(`};`);
lines.push("");

const outPath = path.resolve("packages/engine-zig/src/cards_data.zig");
fs.writeFileSync(outPath, lines.join("\n"));
console.log(`Generated ${outPath} (${format.cardsByNumId.length} cards, ${ALL_STARTERS.length} starter decks)`);
