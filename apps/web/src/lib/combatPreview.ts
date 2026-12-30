import type { Primitive } from "@game/cards";
import { KEYWORD_BITS, type PlayerObservation, type UnitInstance } from "@game/engine";
import { getCardFullByNumId, ZERO_MARGIN_COMPILED_FORMAT } from "./cards";

export interface UnitCombatPreview {
  kind: "UNIT";
  attackerBeforeHp: number;
  attackerAfterHp: number;
  attackerLethal: boolean;
  attackerShieldBroken: boolean;
  defenderBeforeHp: number;
  defenderAfterHp: number;
  defenderLethal: boolean;
  defenderShieldStrippedByBypass: boolean;
  defenderShieldBroken: boolean;
  breachDamage: number;
  colonyLethal: boolean;
}

export interface ColonyCombatPreview {
  kind: "COLONY";
  damage: number;
  colonyBeforeHp: number;
  colonyAfterHp: number;
  colonyLethal: boolean;
}

export type CombatPreview = UnitCombatPreview | ColonyCombatPreview;

function getUnitCombatProfile(unit: UnitInstance) {
  const card = getCardFullByNumId(unit.cardNumId, ZERO_MARGIN_COMPILED_FORMAT);
  const baseAtk =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.atk
      : 0;
  const baseHp =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.hp
      : 0;
  const primitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];

  let raidBonus = 0;
  let armor = unit.tempArmorMod;
  let hasBypass = false;
  let hasBreach = (unit.tempKeywordsMask & KEYWORD_BITS.OVERWHELM) !== 0;

  for (const p of primitives) {
    if (p === "RAID_1") raidBonus += 1;
    else if (p === "RAID_2") raidBonus += 2;
    else if (p === "ARMOR_1") armor += 1;
    else if (p === "ARMOR_2") armor += 2;
    else if (p === "SABOTEUR") hasBypass = true;
    else if (p === "OVERWHELM") hasBreach = true;
  }

  const baseEffAtk = Math.max(0, baseAtk + unit.plusOneCounters + unit.tempAtkMod);
  const attackingAtk = baseEffAtk + raidBonus;
  const maxHp = Math.max(1, baseHp + unit.plusOneCounters + unit.tempHpMod);
  const remHp = Math.max(0, maxHp - unit.damage);

  return {
    baseEffAtk,
    attackingAtk,
    armor,
    maxHp,
    remHp,
    hasShield: unit.hasShield,
    hasBypass,
    hasBreach,
  };
}

/**
 * Mirrors packages/engine/src/combat.ts resolution order:
 * 1. Bypass (SABOTEUR) strips defender Shield pre-combat
 * 2. Attacker uses Salvo (RAID_1/2) bonus; Defender does not
 * 3. Armor reduces incoming combat damage (min 0)
 * 4. Remaining Shield absorbs >0 combat damage and breaks
 * 5. Breach (OVERWHELM) carries excess damage past defender remaining HP to Enemy Colony
 */
export function computeUnitCombatPreview(
  attacker: UnitInstance,
  defender: UnitInstance,
  obs: PlayerObservation,
): UnitCombatPreview {
  const atk = getUnitCombatProfile(attacker);
  const def = getUnitCombatProfile(defender);

  const defenderShieldStrippedByBypass = atk.hasBypass && def.hasShield;
  const defHasShieldInCombat = def.hasShield && !defenderShieldStrippedByBypass;

  const rawOut = Math.max(0, atk.attackingAtk - def.armor);
  const rawBack = Math.max(0, def.baseEffAtk - atk.armor);

  const defenderShieldBroken = rawOut > 0 && defHasShieldInCombat;
  const actualOut = defenderShieldBroken ? 0 : rawOut;

  const attackerShieldBroken = rawBack > 0 && atk.hasShield;
  const actualBack = attackerShieldBroken ? 0 : rawBack;

  const attackerAfterHp = Math.max(0, atk.remHp - actualBack);
  const defenderAfterHp = Math.max(0, def.remHp - actualOut);

  const breachDamage = atk.hasBreach && actualOut > def.remHp ? actualOut - def.remHp : 0;

  const oppColony = getCardFullByNumId(obs.opponent.colonyCardNumId, ZERO_MARGIN_COMPILED_FORMAT);
  const oppColonyMaxHp = oppColony.cardType === "COLONY" ? oppColony.hp : 30;
  const oppColonyRemHp = Math.max(0, oppColonyMaxHp - obs.opponent.colonyDamage);
  const colonyLethal = breachDamage > 0 && breachDamage >= oppColonyRemHp;

  return {
    kind: "UNIT",
    attackerBeforeHp: atk.remHp,
    attackerAfterHp,
    attackerLethal: attackerAfterHp <= 0,
    attackerShieldBroken,
    defenderBeforeHp: def.remHp,
    defenderAfterHp,
    defenderLethal: defenderAfterHp <= 0,
    defenderShieldStrippedByBypass,
    defenderShieldBroken,
    breachDamage,
    colonyLethal,
  };
}

export function computeColonyCombatPreview(
  attacker: UnitInstance,
  obs: PlayerObservation,
): ColonyCombatPreview {
  const atk = getUnitCombatProfile(attacker);
  const oppColony = getCardFullByNumId(obs.opponent.colonyCardNumId, ZERO_MARGIN_COMPILED_FORMAT);
  const oppColonyMaxHp = oppColony.cardType === "COLONY" ? oppColony.hp : 30;
  const colonyBeforeHp = Math.max(0, oppColonyMaxHp - obs.opponent.colonyDamage);
  const damage = atk.attackingAtk;
  const colonyAfterHp = Math.max(0, colonyBeforeHp - damage);
  return {
    kind: "COLONY",
    damage,
    colonyBeforeHp,
    colonyAfterHp,
    colonyLethal: colonyAfterHp <= 0,
  };
}
