import {
  getColonyMaxHp,
  getUnitArmor,
  getUnitAtk,
  getUnitRaid,
  getUnitRemainingHp,
  getUnitRestore,
  unitHasKeyword,
  type CompiledFormat,
  type GameState,
  type PlayerId,
  type UnitInstance,
} from "@game/engine";

const SCORE_SCALE = 30;
const NON_TERMINAL_CLAMP = 0.999999;

function colonyDangerPenalty(hp: number): number {
  if (hp > 8) return 0;
  const deficit = 8 - Math.max(0, hp);
  return deficit * deficit * 0.25;
}

function effectiveResources(totalResources: number): number {
  if (totalResources <= 7) return totalResources;
  return 7 + (totalResources - 7) * 0.35;
}

function unitBoardValue(unit: UnitInstance, format: CompiledFormat): number {
  const baseAtk = getUnitAtk(unit, format, false);
  const raidBonus = getUnitRaid(unit, format);
  const effectiveAtk = baseAtk + raidBonus * 0.5;
  const remainingHp = Math.max(0, getUnitRemainingHp(unit, format));
  const armor = getUnitArmor(unit, format);
  const restoreVal = getUnitRestore(unit, format) * 0.8;
  const shieldVal = unit.hasShield ? 2.2 : 0;
  const sentinelVal = unitHasKeyword(unit, "SENTINEL", format) ? 1.0 : 0;
  const elusiveVal = unitHasKeyword(unit, "ELUSIVE", format) ? 0.9 : 0;
  const saboteurVal = unitHasKeyword(unit, "SABOTEUR", format) ? 0.8 : 0;
  const overwhelmVal = unitHasKeyword(unit, "OVERWHELM", format) ? 0.6 : 0;
  const readyVal = !unit.exhausted ? 0.4 + effectiveAtk * 0.25 : 0;

  return (
    effectiveAtk * 1.1 +
    remainingHp * 0.9 +
    armor * 1.3 +
    restoreVal +
    shieldVal +
    sentinelVal +
    elusiveVal +
    saboteurVal +
    overwhelmVal +
    readyVal
  );
}

function sumUnitsValue(units: readonly UnitInstance[], format: CompiledFormat): number {
  let sum = 0;
  for (let i = 0; i < units.length; i++) {
    sum += unitBoardValue(units[i]!, format);
  }
  return sum;
}

/**
 * Baseline static evaluator (Section 17.2).
 * Returns a normalized score in [-1, +1] via tanh(rawScore / scale),
 * with exact +1 / -1 strictly reserved for terminal states (state.winner !== null).
 * Anti-symmetric across perspectives: evaluateState(s, 0, f) === -evaluateState(s, 1, f).
 */
export function evaluateState(
  state: GameState,
  perspective: PlayerId,
  format: CompiledFormat,
): number {
  if (state.winner !== null) {
    return state.winner === perspective ? 1 : -1;
  }

  const oppId = (1 - perspective) as PlayerId;
  const me = state.players[perspective];
  const opp = state.players[oppId];

  // 1. Colony HP differential + non-linear danger penalty when HP <= 8
  const myHp = Math.max(0, getColonyMaxHp(me, format) - me.colonyDamage);
  const oppHp = Math.max(0, getColonyMaxHp(opp, format) - opp.colonyDamage);
  const hpScore =
    (myHp - oppHp) * 1.2 + (colonyDangerPenalty(oppHp) - colonyDangerPenalty(myHp));

  // 2. Unit board value across Surface + Orbital arenas
  const myBoard = sumUnitsValue(me.surface, format) + sumUnitsValue(me.orbital, format);
  const oppBoard = sumUnitsValue(opp.surface, format) + sumUnitsValue(opp.orbital, format);
  const boardScore = myBoard - oppBoard;

  // 3. Director presence (+3.5 while friendly Director deployed, -3.5 while opponent deployed)
  let directorScore = 0;
  if (!me.directorInCommand) directorScore += 3.5;
  if (!opp.directorInCommand) directorScore -= 3.5;

  // 4. Resource & card advantage (tapering after 7 resources) + active-round ready-resource tempo
  const resScore =
    (effectiveResources(me.totalResources) - effectiveResources(opp.totalResources)) * 1.4;
  const handScore = (me.hand.length - opp.hand.length) * 1.1;
  let tempoResScore = 0;
  if (state.phase === "ACTION" || state.phase === "PENDING_AMBUSH") {
    const myTempoRes =
      me.hand.length > 0 ? Math.min(me.readyResources, me.hand.length * 2) * 0.35 : 0;
    const oppTempoRes =
      opp.hand.length > 0 ? Math.min(opp.readyResources, opp.hand.length * 2) * 0.35 : 0;
    tempoResScore = myTempoRes - oppTempoRes;
  }

  // 5. Priority bonus (+1.25 to the player holding or having claimed Priority)
  const priorityHolder =
    state.priorityClaimedBy !== null ? state.priorityClaimedBy : state.priorityPlayer;
  const priorityScore = priorityHolder === perspective ? 1.25 : -1.25;

  const rawScore =
    hpScore + boardScore + directorScore + resScore + handScore + tempoResScore + priorityScore;
  const squashed = Math.tanh(rawScore / SCORE_SCALE);

  if (squashed >= NON_TERMINAL_CLAMP) return NON_TERMINAL_CLAMP;
  if (squashed <= -NON_TERMINAL_CLAMP) return -NON_TERMINAL_CLAMP;
  return squashed;
}
