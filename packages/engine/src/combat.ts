import type { AbilitySpec } from "@game/cards";
import { defeatSweep, resolveAbility } from "./effects.js";
import {
  findUnitByUid,
  getCardMech,
  getUnitArmor,
  getUnitAtk,
  getUnitRemainingHp,
  getUnitRestore,
  unitHasKeyword,
} from "./state.js";
import type { CompiledFormat, GameState, PlayerId, TargetRef, UnitInstance } from "./types.js";

export type AttackDefender = { kind: "UNIT"; uid: number } | { kind: "COLONY" };

export interface CombatOptions {
  isAmbush?: boolean;
  targets?: readonly TargetRef[];
  optionalCostUid?: number;
  takeOptional?: boolean;
}

/**
 * Returns the On Attack AbilitySpec for a unit or deployed Director, if any.
 */
export function getOnAttackAbility(
  unit: UnitInstance,
  format: CompiledFormat,
): AbilitySpec | undefined {
  const card = getCardMech(unit.cardNumId, format);
  if (card.cardType === "UNIT" && card.trigger && card.trigger.timing === "ON_ATTACK") {
    return card.trigger;
  }
  if (card.cardType === "DIRECTOR" && card.onAttack) {
    return card.onAttack;
  }
  return undefined;
}

/**
 * Returns all legal defenders for an attacker in its arena, enforcing:
 * - Same-arena restriction
 * - Same-round Elusive protection (blocks attacks even from Saboteur)
 * - Sentinel enforcement (bypassed by Saboteur; Elusive Sentinels do not block)
 * - Ambush attacks cannot target a Colony
 */
export function getLegalAttackDefenders(
  state: GameState,
  attackerUid: number,
  format: CompiledFormat,
  isAmbush = false,
): AttackDefender[] {
  const found = findUnitByUid(state, attackerUid);
  if (!found) return [];
  if (!isAmbush && found.unit.exhausted) return [];

  const oppId = (1 - found.playerId) as PlayerId;
  const opp = state.players[oppId];
  const enemyUnits = found.arena === "SURFACE" ? opp.surface : opp.orbital;

  const hasSaboteur = unitHasKeyword(found.unit, "SABOTEUR", format);

  const targetableUnits: UnitInstance[] = [];
  const targetableSentinels: UnitInstance[] = [];

  for (let i = 0; i < enemyUnits.length; i++) {
    const def = enemyUnits[i]!;
    const isElusiveProtected =
      def.enteredRound === state.round && unitHasKeyword(def, "ELUSIVE", format);
    if (isElusiveProtected) continue;

    targetableUnits.push(def);
    if (unitHasKeyword(def, "SENTINEL", format)) {
      targetableSentinels.push(def);
    }
  }

  if (!hasSaboteur && targetableSentinels.length > 0) {
    const out: AttackDefender[] = new Array<AttackDefender>(targetableSentinels.length);
    for (let i = 0; i < targetableSentinels.length; i++) {
      out[i] = { kind: "UNIT", uid: targetableSentinels[i]!.uid };
    }
    return out;
  }

  const out: AttackDefender[] = [];
  for (let i = 0; i < targetableUnits.length; i++) {
    out.push({ kind: "UNIT", uid: targetableUnits[i]!.uid });
  }
  if (!isAmbush) {
    out.push({ kind: "COLONY" });
  }
  return out;
}

/**
 * Exact Section 14.4 7-step combat resolution pipeline.
 */
export function resolveCombat(
  state: GameState,
  attackerUid: number,
  defender: AttackDefender,
  opts: CombatOptions,
  format: CompiledFormat,
): void {
  const isAmbush = opts.isAmbush === true;

  // Step 1: Target validation & exhaustion
  const atkFound = findUnitByUid(state, attackerUid);
  if (!atkFound) {
    throw new Error(`Attacker unit uid=${attackerUid} not found`);
  }
  if (atkFound.playerId !== state.activePlayer) {
    throw new Error(`Attacker unit uid=${attackerUid} does not belong to activePlayer`);
  }
  if (!isAmbush && atkFound.unit.exhausted) {
    throw new Error(`Attacker unit uid=${attackerUid} is exhausted`);
  }

  const legalDefenders = getLegalAttackDefenders(state, attackerUid, format, isAmbush);
  const isLegalDef = legalDefenders.some((d) =>
    d.kind === "COLONY"
      ? defender.kind === "COLONY"
      : defender.kind === "UNIT" && d.uid === defender.uid,
  );
  if (!isLegalDef) {
    throw new Error(`Illegal combat defender for attacker uid=${attackerUid}`);
  }

  const attackerOwner = atkFound.playerId;
  const oppId = (1 - attackerOwner) as PlayerId;
  atkFound.unit.exhausted = true;

  // Step 2: Attack modifiers (Raid X applied in Step 5) & Restore X
  const restoreVal = getUnitRestore(atkFound.unit, format);
  if (restoreVal > 0) {
    const ownerState = state.players[attackerOwner];
    ownerState.colonyDamage = Math.max(0, ownerState.colonyDamage - restoreVal);
  }

  // Step 3: On Attack atomic trigger + defeat sweep
  const onAttack = getOnAttackAbility(atkFound.unit, format);
  if (onAttack) {
    const abilityCtx = {
      controller: attackerOwner,
      sourceUnitUid: atkFound.unit.uid,
      sourceArena: atkFound.arena,
      defender,
      ...(opts.targets !== undefined ? { targets: opts.targets } : {}),
      ...(opts.optionalCostUid !== undefined ? { optionalCostUid: opts.optionalCostUid } : {}),
      ...(opts.takeOptional !== undefined ? { takeOptional: opts.takeOptional } : {}),
    };
    resolveAbility(state, onAttack, abilityCtx, format);
    if (state.phase === "GAME_OVER") {
      return;
    }
  }

  // Verify attacker and (if unit) defender are still in play
  const atkStill = findUnitByUid(state, attackerUid);
  if (!atkStill) {
    return;
  }
  const attacker = atkStill.unit;

  if (defender.kind === "COLONY") {
    // Step 5 (Colony): deal attackerEffectiveAtk directly to enemy Colony
    const atkEff = getUnitAtk(attacker, format, true);
    if (atkEff > 0) {
      state.players[oppId].colonyDamage += atkEff;
    }
    // Step 6 & 7: Defeat sweep & terminal check
    defeatSweep(state, format);
    return;
  }

  const defStill = findUnitByUid(state, defender.uid);
  if (!defStill) {
    return;
  }
  const defUnit = defStill.unit;

  // Step 4: Saboteur pre-combat shield strip
  if (unitHasKeyword(attacker, "SABOTEUR", format) && defUnit.hasShield) {
    defUnit.hasShield = false;
  }

  // Step 5: Simultaneous damage calculation
  const attackerEffectiveAtk = getUnitAtk(attacker, format, true);
  const defenderAtk = getUnitAtk(defUnit, format, false); // Raid does not apply while defending
  const defenderArmor = getUnitArmor(defUnit, format);
  const attackerArmor = getUnitArmor(attacker, format);

  const outDmg = Math.max(0, attackerEffectiveAtk - defenderArmor);
  const backDmg = Math.max(0, defenderAtk - attackerArmor);

  let actualOut = outDmg;
  if (outDmg > 0 && defUnit.hasShield) {
    defUnit.hasShield = false;
    actualOut = 0;
  }

  let actualBack = backDmg;
  if (backDmg > 0 && attacker.hasShield) {
    attacker.hasShield = false;
    actualBack = 0;
  }

  // Capture remaining HP prior to applying actualOut for Overwhelm carry-over
  const remHp = getUnitRemainingHp(defUnit, format);

  if (actualOut > 0) {
    defUnit.damage += actualOut;
    state.enemyUnitDamagedThisRound[attackerOwner] = true;
  }
  if (actualBack > 0) {
    attacker.damage += actualBack;
    state.enemyUnitDamagedThisRound[oppId] = true;
  }

  if (unitHasKeyword(attacker, "OVERWHELM", format) && actualOut > remHp) {
    const excess = actualOut - remHp;
    state.players[oppId].colonyDamage += excess;
  }

  // Step 6 & 7: Defeat sweep, On Defeat ordering, and Terminal check
  defeatSweep(state, format);
}
