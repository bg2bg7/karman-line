import type {
  AbilitySpec,
  Arena,
  AtomicEffectAST,
  ConditionAST,
  EffectTarget,
  OptionalCostKind,
  TargetSlotSpec,
  UnitTargetFilter,
} from "@game/cards";
import {
  checkTerminal,
  findUnitByUid,
  getCardMech,
  getUnitAtk,
  getUnitMaxHp,
  getUnitPrintedCost,
  getUnitRemainingHp,
  makeUnitInstance,
  unitHasKeyword,
} from "./state.js";
import {
  KEYWORD_BITS,
  type CompiledFormat,
  type GameState,
  type PlayerId,
  type TargetRef,
  type UnitInstance,
} from "./types.js";

export interface AbilityContext {
  controller: PlayerId;
  sourceUnitUid?: number;
  sourceArena?: Arena;
  defender?: { kind: "UNIT"; uid: number } | { kind: "COLONY" };
  targets?: readonly TargetRef[];
  optionalCostUid?: number;
  optionalCostPaid?: boolean;
  takeOptional?: boolean;
  /** Used during getLegalActions for ON_PLAY to represent the entering unit before step() */
  virtualSelf?: {
    unit: UnitInstance;
    arena: Arena;
  };
}

export interface AbilityBinding {
  targets: TargetRef[];
  optionalCostUid?: number;
  takeOptional?: boolean;
}

interface CandidateUnit {
  unit: UnitInstance;
  owner: PlayerId;
  arena: Arena;
}

/**
 * Draws `count` cards for `playerId`. For each draw from an empty deck,
 * deals `format.rulesFlags.fatigueDamage` (3) unpreventable damage to the player's Colony.
 */
export function drawCards(
  state: GameState,
  playerId: PlayerId,
  count: number,
  format: CompiledFormat,
): void {
  const player = state.players[playerId];
  for (let i = 0; i < count; i++) {
    if (player.deck.length > 0) {
      player.hand.push(player.deck.pop()!);
    } else {
      player.colonyDamage += format.rulesFlags.fatigueDamage;
    }
  }
}

/**
 * Evaluates all 8 predicates of ConditionAST (Section 15.2).
 */
export function evaluateCondition(
  state: GameState,
  condition: ConditionAST,
  ctx: AbilityContext,
  format: CompiledFormat,
): boolean {
  const player = state.players[ctx.controller];

  switch (condition.op) {
    case "PLAYED_CARD_THIS_ROUND": {
      if (condition.arena === "ORBITAL") {
        return player.playedOrbitalThisRound;
      }
      if (condition.cardType === "EVENT") {
        return player.playedEventThisRound;
      }
      if (condition.arena === undefined && condition.cardType === undefined) {
        return player.playedOrbitalThisRound || player.playedEventThisRound;
      }
      return false;
    }

    case "CONTROLS_UNIT": {
      const checkList = (arr: readonly UnitInstance[]): boolean => {
        for (let i = 0; i < arr.length; i++) {
          const u = arr[i]!;
          if (condition.excludeSelf && u.uid === ctx.sourceUnitUid) continue;
          if (condition.keyword !== undefined) {
            if (condition.keyword === "SHIELDED") {
              if (!u.hasShield && !unitHasKeyword(u, "SHIELDED", format)) continue;
            } else {
              if (!unitHasKeyword(u, condition.keyword, format)) continue;
            }
          }
          return true;
        }
        return false;
      };

      if (condition.arena === "SURFACE") {
        if (checkList(player.surface)) return true;
        if (
          ctx.virtualSelf &&
          ctx.virtualSelf.arena === "SURFACE" &&
          checkList([ctx.virtualSelf.unit])
        ) {
          return true;
        }
        return false;
      }
      if (condition.arena === "ORBITAL") {
        if (checkList(player.orbital)) return true;
        if (
          ctx.virtualSelf &&
          ctx.virtualSelf.arena === "ORBITAL" &&
          checkList([ctx.virtualSelf.unit])
        ) {
          return true;
        }
        return false;
      }
      if (checkList(player.surface) || checkList(player.orbital)) return true;
      if (ctx.virtualSelf && checkList([ctx.virtualSelf.unit])) return true;
      return false;
    }

    case "CONTROLS_BOTH_ARENAS": {
      const hasSurface =
        player.surface.length > 0 || (ctx.virtualSelf?.arena === "SURFACE");
      const hasOrbital =
        player.orbital.length > 0 || (ctx.virtualSelf?.arena === "ORBITAL");
      return hasSurface && hasOrbital;
    }

    case "ENEMY_UNIT_DAMAGED_THIS_ROUND": {
      return state.enemyUnitDamagedThisRound[ctx.controller];
    }

    case "MIN_RESOURCES": {
      return player.totalResources >= condition.count;
    }

    case "DEFENDER_IS_COLONY": {
      return ctx.defender?.kind === "COLONY";
    }

    case "DEFENDER_IS_EXHAUSTED": {
      if (ctx.defender?.kind !== "UNIT") return false;
      const found = findUnitByUid(state, ctx.defender.uid);
      return found !== null && found.unit.exhausted;
    }

    case "OPTIONAL_COST_PAID": {
      return ctx.optionalCostPaid === true;
    }
  }
}

function getAllUnitsForPlayer(
  state: GameState,
  playerId: PlayerId,
  virtualSelf?: { unit: UnitInstance; arena: Arena },
  controller?: PlayerId,
): CandidateUnit[] {
  const p = state.players[playerId];
  const out: CandidateUnit[] = [];
  for (let i = 0; i < p.surface.length; i++) {
    out.push({ unit: p.surface[i]!, owner: playerId, arena: "SURFACE" });
  }
  if (virtualSelf && playerId === controller && virtualSelf.arena === "SURFACE") {
    out.push({ unit: virtualSelf.unit, owner: playerId, arena: "SURFACE" });
  }
  for (let i = 0; i < p.orbital.length; i++) {
    out.push({ unit: p.orbital[i]!, owner: playerId, arena: "ORBITAL" });
  }
  if (virtualSelf && playerId === controller && virtualSelf.arena === "ORBITAL") {
    out.push({ unit: virtualSelf.unit, owner: playerId, arena: "ORBITAL" });
  }
  return out;
}

function matchesUnitFilter(
  cand: CandidateUnit,
  filter: UnitTargetFilter | undefined,
  ctx: AbilityContext,
  boundSlots: Readonly<Record<number, { ref: TargetRef; arena?: Arena }>>,
  optionalCostArena: Arena | undefined,
  format: CompiledFormat,
): boolean {
  if (!filter) return true;
  const u = cand.unit;

  if (filter.arena !== undefined && cand.arena !== filter.arena) {
    return false;
  }
  if (filter.sameArenaAsSelf && ctx.sourceArena !== undefined && cand.arena !== ctx.sourceArena) {
    return false;
  }
  if (filter.sameArenaAsSlot !== undefined) {
    const bound = boundSlots[filter.sameArenaAsSlot];
    const refArena = bound?.arena ?? optionalCostArena;
    if (refArena !== undefined && cand.arena !== refArena) {
      return false;
    }
  }
  if (filter.distinctFromSlot !== undefined) {
    const bound = boundSlots[filter.distinctFromSlot];
    if (bound && bound.ref.kind === "UNIT" && bound.ref.uid === u.uid) {
      return false;
    }
  }
  if (filter.excludeSelf && ctx.sourceUnitUid !== undefined && u.uid === ctx.sourceUnitUid) {
    return false;
  }
  if (filter.excludeDirector) {
    const card = getCardMech(u.cardNumId, format);
    if (card.cardType === "DIRECTOR") return false;
  }
  if (filter.maxCost !== undefined) {
    if (getUnitPrintedCost(u, format) > filter.maxCost) return false;
  }
  if (filter.maxRemainingHp !== undefined) {
    if (getUnitRemainingHp(u, format) > filter.maxRemainingHp) return false;
  }
  if (filter.damagedOnly && u.damage <= 0) {
    return false;
  }
  if (filter.exhaustedOnly && !u.exhausted) {
    return false;
  }
  if (filter.readyOnly && u.exhausted) {
    return false;
  }
  if (filter.keyword !== undefined) {
    if (filter.keyword === "SHIELDED") {
      if (!u.hasShield && !unitHasKeyword(u, "SHIELDED", format)) return false;
    } else if (!unitHasKeyword(u, filter.keyword, format)) {
      return false;
    }
  }
  if (filter.isDrone && u.cardNumId !== format.droneNumId) {
    return false;
  }
  if (filter.isDroneOrMaxCost1) {
    const isDrone = u.cardNumId === format.droneNumId;
    const costLe1 = getUnitPrintedCost(u, format) <= 1;
    if (!isDrone && !costLe1) return false;
  }

  return true;
}

function getOptionalCostCandidates(
  state: GameState,
  kind: OptionalCostKind,
  filter: UnitTargetFilter | undefined,
  ctx: AbilityContext,
  format: CompiledFormat,
): CandidateUnit[] {
  const friendly = getAllUnitsForPlayer(state, ctx.controller, ctx.virtualSelf, ctx.controller);
  const out: CandidateUnit[] = [];
  for (let i = 0; i < friendly.length; i++) {
    const cand = friendly[i]!;
    if (kind === "EXHAUST_FRIENDLY_UNIT" && cand.unit.exhausted) continue;
    if (kind === "BOUNCE_FRIENDLY_UNIT") {
      const card = getCardMech(cand.unit.cardNumId, format);
      if (card.cardType === "DIRECTOR") continue;
    }
    if (!matchesUnitFilter(cand, filter, ctx, {}, undefined, format)) continue;
    out.push(cand);
  }
  return out;
}

interface SlotCandidate {
  ref: TargetRef;
  arena?: Arena;
  uid?: number;
}

function getSlotCandidates(
  state: GameState,
  spec: TargetSlotSpec,
  ctx: AbilityContext,
  boundSlots: Readonly<Record<number, { ref: TargetRef; arena?: Arena }>>,
  optionalCostArena: Arena | undefined,
  excludedUid: number | undefined,
  format: CompiledFormat,
): SlotCandidate[] {
  const oppId = (1 - ctx.controller) as PlayerId;
  const out: SlotCandidate[] = [];

  const addUnits = (units: CandidateUnit[]): void => {
    for (let i = 0; i < units.length; i++) {
      const cand = units[i]!;
      if (excludedUid !== undefined && cand.unit.uid === excludedUid) continue;
      if (!matchesUnitFilter(cand, spec.filter, ctx, boundSlots, optionalCostArena, format)) {
        continue;
      }
      out.push({
        ref: { kind: "UNIT", uid: cand.unit.uid },
        arena: cand.arena,
        uid: cand.unit.uid,
      });
    }
  };

  switch (spec.scope) {
    case "FRIENDLY_UNIT":
      addUnits(getAllUnitsForPlayer(state, ctx.controller, ctx.virtualSelf, ctx.controller));
      break;
    case "ENEMY_UNIT":
      addUnits(getAllUnitsForPlayer(state, oppId));
      break;
    case "ANY_UNIT":
      addUnits(getAllUnitsForPlayer(state, ctx.controller, ctx.virtualSelf, ctx.controller));
      addUnits(getAllUnitsForPlayer(state, oppId));
      break;
    case "ANY_UNIT_OR_FRIENDLY_COLONY":
      out.push({ ref: { kind: "COLONY", player: ctx.controller } });
      addUnits(getAllUnitsForPlayer(state, ctx.controller, ctx.virtualSelf, ctx.controller));
      addUnits(getAllUnitsForPlayer(state, oppId));
      break;
    case "ENEMY_UNIT_OR_RESOURCE":
      addUnits(getAllUnitsForPlayer(state, oppId));
      if (state.players[oppId].readyResources > 0) {
        out.push({ ref: { kind: "ENEMY_RESOURCE" } });
      }
      break;
  }

  return out;
}

function enumerateSlotCombinations(
  state: GameState,
  slots: readonly TargetSlotSpec[],
  slotIdx: number,
  ctx: AbilityContext,
  boundSlots: Record<number, { ref: TargetRef; arena?: Arena }>,
  accTargets: TargetRef[],
  optionalCostArena: Arena | undefined,
  excludedUid: number | undefined,
  strictRequirement: boolean,
  format: CompiledFormat,
  out: TargetRef[][],
): void {
  if (slotIdx >= slots.length) {
    out.push(accTargets.slice());
    return;
  }

  const spec = slots[slotIdx]!;
  const minCount = spec.minCount ?? 1;
  const maxCount = spec.maxCount ?? 1;
  const candidates = getSlotCandidates(
    state,
    spec,
    ctx,
    boundSlots,
    optionalCostArena,
    excludedUid,
    format,
  );

  if (candidates.length < minCount) {
    if (strictRequirement) {
      return;
    }
    // Non-strict (ON_PLAY / ON_ATTACK): skip unsatisfied slot
    enumerateSlotCombinations(
      state,
      slots,
      slotIdx + 1,
      ctx,
      boundSlots,
      accTargets,
      optionalCostArena,
      excludedUid,
      strictRequirement,
      format,
      out,
    );
    return;
  }

  const upper = Math.min(maxCount, candidates.length);

  if (minCount === 0) {
    enumerateSlotCombinations(
      state,
      slots,
      slotIdx + 1,
      ctx,
      boundSlots,
      accTargets,
      optionalCostArena,
      excludedUid,
      strictRequirement,
      format,
      out,
    );
  }

  if (upper >= 1 && minCount <= 1) {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]!;
      boundSlots[spec.slot] = c.arena !== undefined ? { ref: c.ref, arena: c.arena } : { ref: c.ref };
      accTargets.push(c.ref);
      enumerateSlotCombinations(
        state,
        slots,
        slotIdx + 1,
        ctx,
        boundSlots,
        accTargets,
        optionalCostArena,
        excludedUid,
        strictRequirement,
        format,
        out,
      );
      accTargets.pop();
      delete boundSlots[spec.slot];
    }
  }

  if (upper >= 2) {
    // Canonicalized 2-target combinations: uidA < uidB
    for (let i = 0; i < candidates.length; i++) {
      const a = candidates[i]!;
      for (let j = i + 1; j < candidates.length; j++) {
        const b = candidates[j]!;
        if (spec.filter?.sameArenaGroup && a.arena !== b.arena) {
          continue;
        }
        let first = a;
        let second = b;
        if (a.uid !== undefined && b.uid !== undefined && a.uid > b.uid) {
          first = b;
          second = a;
        }
        boundSlots[spec.slot] =
          first.arena !== undefined ? { ref: first.ref, arena: first.arena } : { ref: first.ref };
        accTargets.push(first.ref, second.ref);
        enumerateSlotCombinations(
          state,
          slots,
          slotIdx + 1,
          ctx,
          boundSlots,
          accTargets,
          optionalCostArena,
          excludedUid,
          strictRequirement,
          format,
          out,
        );
        accTargets.pop();
        accTargets.pop();
        delete boundSlots[spec.slot];
      }
    }
  }
}

/**
 * Enumerates all legal pre-bound target/cost combinations for an ability.
 * When `strictRequirement` is true (EVENT / COMMAND_ACTION), returns `[]` if
 * top-level conditions, required costs, or required target slots cannot be satisfied.
 * When `strictRequirement` is false (ON_PLAY / ON_ATTACK), returns at least `[{ targets: [] }]`
 * so the underlying card play or attack remains legal.
 */
export function enumerateAbilityBindings(
  state: GameState,
  ability: AbilitySpec,
  ctx: AbilityContext,
  format: CompiledFormat,
  strictRequirement: boolean,
): AbilityBinding[] {
  if (ability.condition && ability.condition.op !== "OPTIONAL_COST_PAID") {
    if (!evaluateCondition(state, ability.condition, ctx, format)) {
      return strictRequirement ? [] : [{ targets: [] }];
    }
  }

  const slots = ability.targetSlots ?? [];
  const optCost = ability.cost?.optionalCost;

  if (optCost) {
    const costCands = getOptionalCostCandidates(state, optCost.kind, optCost.filter, ctx, format);
    const results: AbilityBinding[] = [];

    const costIsOptional = !strictRequirement || ability.optional === true;
    if (costIsOptional) {
      results.push({ targets: [], takeOptional: false });
    }

    const leavesPlay =
      optCost.kind === "DEFEAT_FRIENDLY_UNIT" || optCost.kind === "BOUNCE_FRIENDLY_UNIT";

    for (let i = 0; i < costCands.length; i++) {
      const cand = costCands[i]!;
      const targetCombos: TargetRef[][] = [];
      if (slots.length === 0) {
        targetCombos.push([]);
      } else {
        enumerateSlotCombinations(
          state,
          slots,
          0,
          ctx,
          {},
          [],
          cand.arena,
          leavesPlay ? cand.unit.uid : undefined,
          strictRequirement,
          format,
          targetCombos,
        );
      }
      for (let t = 0; t < targetCombos.length; t++) {
        const binding: AbilityBinding = {
          targets: targetCombos[t]!,
          optionalCostUid: cand.unit.uid,
        };
        if (costIsOptional) {
          binding.takeOptional = true;
        }
        results.push(binding);
      }
    }

    return results;
  }

  const targetCombos: TargetRef[][] = [];
  if (slots.length === 0) {
    targetCombos.push([]);
  } else {
    enumerateSlotCombinations(
      state,
      slots,
      0,
      ctx,
      {},
      [],
      undefined,
      undefined,
      strictRequirement,
      format,
      targetCombos,
    );
  }

  const results: AbilityBinding[] = [];
  if (ability.optional) {
    results.push({ targets: [], takeOptional: false });
  }
  for (let i = 0; i < targetCombos.length; i++) {
    const binding: AbilityBinding = { targets: targetCombos[i]! };
    if (ability.optional) {
      binding.takeOptional = true;
    }
    results.push(binding);
  }
  return results;
}

function refMatchesScope(
  state: GameState,
  ref: TargetRef,
  spec: TargetSlotSpec,
  controller: PlayerId,
): boolean {
  const oppId = (1 - controller) as PlayerId;
  if (ref.kind === "COLONY") {
    return spec.scope === "ANY_UNIT_OR_FRIENDLY_COLONY" && ref.player === controller;
  }
  if (ref.kind === "ENEMY_RESOURCE") {
    return spec.scope === "ENEMY_UNIT_OR_RESOURCE";
  }
  const found = findUnitByUid(state, ref.uid);
  if (!found) return false;
  switch (spec.scope) {
    case "FRIENDLY_UNIT":
      return found.playerId === controller;
    case "ENEMY_UNIT":
    case "ENEMY_UNIT_OR_RESOURCE":
      return found.playerId === oppId;
    case "ANY_UNIT":
    case "ANY_UNIT_OR_FRIENDLY_COLONY":
      return true;
  }
}

function mapTargetsToSlots(
  state: GameState,
  targetSlots: readonly TargetSlotSpec[] | undefined,
  targets: readonly TargetRef[] | undefined,
  controller: PlayerId,
): Record<number, TargetRef[]> {
  const map: Record<number, TargetRef[]> = {};
  if (!targetSlots || targetSlots.length === 0 || !targets || targets.length === 0) {
    return map;
  }

  if (targetSlots.length === 1) {
    map[targetSlots[0]!.slot] = targets.slice();
    return map;
  }

  if (targets.length === targetSlots.length) {
    for (let i = 0; i < targetSlots.length; i++) {
      map[targetSlots[i]!.slot] = [targets[i]!];
    }
    return map;
  }

  // Fallback when an optional/non-strict slot was omitted in a multi-slot ability
  let tIdx = 0;
  for (let i = 0; i < targetSlots.length && tIdx < targets.length; i++) {
    const spec = targetSlots[i]!;
    const ref = targets[tIdx]!;
    if (refMatchesScope(state, ref, spec, controller)) {
      map[spec.slot] = [ref];
      tIdx++;
    } else {
      map[spec.slot] = [];
    }
  }
  return map;
}

function resolveEffectTargets(
  state: GameState,
  target: EffectTarget,
  slotMap: Readonly<Record<number, TargetRef[]>>,
  ctx: AbilityContext,
): TargetRef[] {
  const oppId = (1 - ctx.controller) as PlayerId;

  switch (target.kind) {
    case "SLOT":
      return slotMap[target.slot] ?? [];

    case "SELF":
      return ctx.sourceUnitUid !== undefined ? [{ kind: "UNIT", uid: ctx.sourceUnitUid }] : [];

    case "FRIENDLY_COLONY":
      return [{ kind: "COLONY", player: ctx.controller }];

    case "ENEMY_COLONY":
      return [{ kind: "COLONY", player: oppId }];

    case "ALL_UNITS": {
      const refs: TargetRef[] = [];
      const addFrom = (pId: PlayerId): void => {
        const p = state.players[pId];
        if (!target.arena || target.arena === "SURFACE") {
          for (let i = 0; i < p.surface.length; i++) {
            const u = p.surface[i]!;
            if (target.excludeSelf && u.uid === ctx.sourceUnitUid) continue;
            refs.push({ kind: "UNIT", uid: u.uid });
          }
        }
        if (!target.arena || target.arena === "ORBITAL") {
          for (let i = 0; i < p.orbital.length; i++) {
            const u = p.orbital[i]!;
            if (target.excludeSelf && u.uid === ctx.sourceUnitUid) continue;
            refs.push({ kind: "UNIT", uid: u.uid });
          }
        }
      };
      addFrom(ctx.controller);
      addFrom(oppId);
      return refs;
    }

    case "ALL_FRIENDLY_UNITS": {
      const refs: TargetRef[] = [];
      const p = state.players[ctx.controller];
      if (!target.arena || target.arena === "SURFACE") {
        for (let i = 0; i < p.surface.length; i++) {
          const u = p.surface[i]!;
          if (target.excludeSelf && u.uid === ctx.sourceUnitUid) continue;
          refs.push({ kind: "UNIT", uid: u.uid });
        }
      }
      if (!target.arena || target.arena === "ORBITAL") {
        for (let i = 0; i < p.orbital.length; i++) {
          const u = p.orbital[i]!;
          if (target.excludeSelf && u.uid === ctx.sourceUnitUid) continue;
          refs.push({ kind: "UNIT", uid: u.uid });
        }
      }
      return refs;
    }

    case "ALL_ENEMY_UNITS": {
      const refs: TargetRef[] = [];
      const p = state.players[oppId];
      if (!target.arena || target.arena === "SURFACE") {
        for (let i = 0; i < p.surface.length; i++) {
          refs.push({ kind: "UNIT", uid: p.surface[i]!.uid });
        }
      }
      if (!target.arena || target.arena === "ORBITAL") {
        for (let i = 0; i < p.orbital.length; i++) {
          refs.push({ kind: "UNIT", uid: p.orbital[i]!.uid });
        }
      }
      return refs;
    }
  }
}

function bounceUnitByUid(
  state: GameState,
  uid: number,
  costDiscountThisRound: number | undefined,
  format: CompiledFormat,
): boolean {
  const found = findUnitByUid(state, uid);
  if (!found) return false;

  const card = getCardMech(found.unit.cardNumId, format);
  if (card.cardType === "DIRECTOR") {
    // Directors can never be bounced
    return false;
  }

  const owner = state.players[found.playerId];
  const arr = found.arena === "SURFACE" ? owner.surface : owner.orbital;
  arr.splice(found.index, 1);

  if (card.cardType === "TOKEN") {
    // Tokens cease to exist when bounced
    return true;
  }

  owner.hand.push(found.unit.cardNumId);
  if (costDiscountThisRound !== undefined && costDiscountThisRound > 0) {
    owner.nextPlayDiscount = {
      cardNumId: found.unit.cardNumId,
      amount: costDiscountThisRound,
    };
  }
  return true;
}

/**
 * Deterministically sweeps all defeated units (damage >= maxHp, plus any explicit
 * defeat UIDs), moves them to discard / Command Zone / oblivion, and resolves
 * their On Defeat triggers in exact Section 14.4 Step 6 order:
 * activePlayer first (Surface ascending, then Orbital ascending), then inactivePlayer.
 */
export function defeatSweep(
  state: GameState,
  format: CompiledFormat,
  explicitDefeatUids?: readonly number[],
): void {
  let explicit = explicitDefeatUids ? explicitDefeatUids.slice() : [];

  for (let pass = 0; pass < 64; pass++) {
    const order: [PlayerId, PlayerId] = [
      state.activePlayer,
      (1 - state.activePlayer) as PlayerId,
    ];

    const defeatedBatch: {
      owner: PlayerId;
      arena: Arena;
      unit: UnitInstance;
    }[] = [];

    for (let oi = 0; oi < 2; oi++) {
      const pId = order[oi]!;
      const p = state.players[pId];

      const sweepArena = (arr: UnitInstance[], arena: Arena): void => {
        const survivors: UnitInstance[] = [];
        for (let i = 0; i < arr.length; i++) {
          const u = arr[i]!;
          const isExplicit = explicit.length > 0 && explicit.includes(u.uid);
          const isDead = isExplicit || u.damage >= getUnitMaxHp(u, format);
          if (isDead) {
            defeatedBatch.push({ owner: pId, arena, unit: u });
          } else {
            survivors.push(u);
          }
        }
        if (survivors.length !== arr.length) {
          if (arena === "SURFACE") p.surface = survivors;
          else p.orbital = survivors;
        }
      };

      sweepArena(p.surface, "SURFACE");
      sweepArena(p.orbital, "ORBITAL");
    }

    explicit = [];
    if (defeatedBatch.length === 0) break;

    for (let i = 0; i < defeatedBatch.length; i++) {
      const { owner, unit } = defeatedBatch[i]!;
      const ownerState = state.players[owner];
      const card = getCardMech(unit.cardNumId, format);
      if (card.cardType === "DIRECTOR") {
        ownerState.directorInCommand = true;
        ownerState.directorExhausted = true;
        if (ownerState.directorDeployCount === 0) {
          ownerState.directorDeployCount = 1;
        }
      } else if (card.cardType === "UNIT") {
        ownerState.discard.push(unit.cardNumId);
      }
      // Tokens cease to exist
    }

    for (let i = 0; i < defeatedBatch.length; i++) {
      const { owner, arena, unit } = defeatedBatch[i]!;
      const card = getCardMech(unit.cardNumId, format);
      if (card.cardType === "UNIT" && card.trigger && card.trigger.timing === "ON_DEFEAT") {
        resolveAbility(
          state,
          card.trigger,
          {
            controller: owner,
            sourceUnitUid: unit.uid,
            sourceArena: arena,
          },
          format,
          true,
        );
      }
    }
  }

  checkTerminal(state, format);
}

/**
 * Resolves a single AtomicEffectAST opcode (Section 15.2).
 */
export function resolveEffect(
  state: GameState,
  effect: AtomicEffectAST,
  ctx: AbilityContext,
  slotMap: Readonly<Record<number, TargetRef[]>>,
  format: CompiledFormat,
): void {
  if (effect.condition && !evaluateCondition(state, effect.condition, ctx, format)) {
    return;
  }

  const oppId = (1 - ctx.controller) as PlayerId;

  switch (effect.op) {
    case "DEAL_DAMAGE": {
      let baseAmount: number;
      if (effect.amount === "SOURCE_ATK") {
        let srcUid = ctx.sourceUnitUid;
        if (effect.sourceSlot !== undefined) {
          const srcRefs = slotMap[effect.sourceSlot];
          const firstRef = srcRefs?.[0];
          if (firstRef && firstRef.kind === "UNIT") {
            srcUid = firstRef.uid;
          }
        }
        const srcFound = srcUid !== undefined ? findUnitByUid(state, srcUid) : null;
        baseAmount = srcFound ? getUnitAtk(srcFound.unit, format, false) : 0;
      } else {
        baseAmount = effect.amount;
      }

      if (
        effect.conditionalAmount &&
        evaluateCondition(state, effect.conditionalAmount.condition, ctx, format)
      ) {
        baseAmount = effect.conditionalAmount.amount;
      }

      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind === "COLONY") {
          if (baseAmount > 0) {
            state.players[ref.player].colonyDamage += baseAmount;
          }
        } else if (ref.kind === "UNIT") {
          const found = findUnitByUid(state, ref.uid);
          if (!found) continue;
          let dmg = baseAmount;
          if (effect.arenaBonus && found.arena === effect.arenaBonus.arena) {
            dmg += effect.arenaBonus.amount;
          }
          if (dmg > 0) {
            if (found.unit.hasShield) {
              found.unit.hasShield = false;
            } else {
              found.unit.damage += dmg;
              const attackerSide = (1 - found.playerId) as PlayerId;
              state.enemyUnitDamagedThisRound[attackerSide] = true;
            }
          }
        }
      }
      break;
    }

    case "HEAL_DAMAGE": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind === "COLONY") {
          const amt = effect.colonyAmount ?? effect.amount;
          const p = state.players[ref.player];
          p.colonyDamage = Math.max(0, p.colonyDamage - amt);
        } else if (ref.kind === "UNIT") {
          const found = findUnitByUid(state, ref.uid);
          if (!found) continue;
          found.unit.damage = Math.max(0, found.unit.damage - effect.amount);
        }
      }
      break;
    }

    case "DEFEAT_UNIT": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      const uids: number[] = [];
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind === "UNIT") uids.push(ref.uid);
      }
      if (uids.length > 0) {
        defeatSweep(state, format, uids);
      }
      break;
    }

    case "MODIFY_TEMP_STATS": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind !== "UNIT") continue;
        const found = findUnitByUid(state, ref.uid);
        if (!found) continue;
        found.unit.tempAtkMod += effect.atkDelta;
        found.unit.tempHpMod += effect.hpDelta;
      }
      break;
    }

    case "GRANT_TEMP_KEYWORD": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind !== "UNIT") continue;
        const found = findUnitByUid(state, ref.uid);
        if (!found) continue;
        if (effect.keyword === "OVERWHELM") {
          found.unit.tempKeywordsMask |= KEYWORD_BITS.OVERWHELM;
        } else if (effect.keyword === "ARMOR_1") {
          found.unit.tempArmorMod += 1;
        }
      }
      break;
    }

    case "ADD_COUNTERS": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind !== "UNIT") continue;
        const found = findUnitByUid(state, ref.uid);
        if (!found) continue;
        found.unit.plusOneCounters += effect.count;
      }
      break;
    }

    case "GRANT_SHIELD": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind !== "UNIT") continue;
        const found = findUnitByUid(state, ref.uid);
        if (!found) continue;
        found.unit.hasShield = true;
      }
      break;
    }

    case "CREATE_TOKENS": {
      const isDrone = effect.token === "DRONE";
      const tokenNumId = isDrone ? format.droneNumId : format.microsatNumId;
      const p = state.players[ctx.controller];
      const arr = isDrone ? p.surface : p.orbital;
      const freeSlots = Math.max(0, format.rulesFlags.maxArenaUnits - arr.length);
      const count = Math.min(effect.count, freeSlots);
      for (let i = 0; i < count; i++) {
        arr.push(makeUnitInstance(state.nextUid++, tokenNumId, state.round, format, true));
      }
      break;
    }

    case "RAMP_TOP_DECK": {
      const p = state.players[ctx.controller];
      if (p.deck.length > 0) {
        const cardNumId = p.deck.pop()!;
        p.resourcedCardNumIds.push(cardNumId);
        p.totalResources += 1;
        // enters exhausted: readyResources unchanged
      }
      break;
    }

    case "READY_RESOURCES": {
      const p = state.players[ctx.controller];
      p.readyResources = Math.min(p.totalResources, p.readyResources + effect.count);
      break;
    }

    case "EXHAUST_ENEMY_RES": {
      const opp = state.players[oppId];
      opp.readyResources = Math.max(0, opp.readyResources - effect.count);
      break;
    }

    case "EXHAUST_UNITS": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind === "ENEMY_RESOURCE") {
          const opp = state.players[oppId];
          opp.readyResources = Math.max(0, opp.readyResources - 1);
        } else if (ref.kind === "UNIT") {
          const found = findUnitByUid(state, ref.uid);
          if (!found) continue;
          found.unit.exhausted = true;
        }
      }
      break;
    }

    case "BOUNCE_UNIT": {
      const targets = resolveEffectTargets(state, effect.target, slotMap, ctx);
      for (let i = 0; i < targets.length; i++) {
        const ref = targets[i]!;
        if (ref.kind !== "UNIT") continue;
        bounceUnitByUid(state, ref.uid, effect.costDiscountThisRound, format);
      }
      break;
    }

    case "DRAW_CARDS": {
      drawCards(state, ctx.controller, effect.count, format);
      if (effect.taxOpponentEvents !== undefined && effect.taxOpponentEvents > 0) {
        state.players[oppId].eventCostTaxThisRound += effect.taxOpponentEvents;
      }
      if (checkTerminal(state, format)) {
        return;
      }
      if (effect.thenDiscard !== undefined && effect.thenDiscard > 0) {
        const p = state.players[ctx.controller];
        if (p.hand.length > 0) {
          state.pendingDiscardCount = Math.min(effect.thenDiscard, p.hand.length);
          state.returnPhaseAfterDiscard = "ACTION";
          state.phase = "PENDING_DISCARD";
          state.activePlayer = ctx.controller;
        }
      }
      break;
    }
  }
}

/**
 * Resolves a complete AbilitySpec atomically, including optional costs,
 * condition checks, all effects, and a final defeat sweep + terminal check.
 */
export function resolveAbility(
  state: GameState,
  ability: AbilitySpec,
  ctx: AbilityContext,
  format: CompiledFormat,
  skipFinalSweep = false,
): void {
  if (ability.condition && ability.condition.op !== "OPTIONAL_COST_PAID") {
    if (!evaluateCondition(state, ability.condition, ctx, format)) {
      return;
    }
  }

  let optionalCostPaid = ctx.optionalCostPaid ?? false;
  const optCost = ability.cost?.optionalCost;

  if (optCost) {
    if (ctx.optionalCostUid !== undefined && ctx.takeOptional !== false) {
      const found = findUnitByUid(state, ctx.optionalCostUid);
      if (found && found.playerId === ctx.controller) {
        switch (optCost.kind) {
          case "EXHAUST_FRIENDLY_UNIT":
            if (!found.unit.exhausted) {
              found.unit.exhausted = true;
              optionalCostPaid = true;
            }
            break;
          case "DEFEAT_FRIENDLY_UNIT":
            optionalCostPaid = true;
            defeatSweep(state, format, [found.unit.uid]);
            break;
          case "DAMAGE_FRIENDLY_UNIT": {
            const amt = optCost.amount ?? 1;
            if (amt > 0) {
              if (found.unit.hasShield) {
                found.unit.hasShield = false;
              } else {
                found.unit.damage += amt;
                const opp = (1 - found.playerId) as PlayerId;
                state.enemyUnitDamagedThisRound[opp] = true;
              }
            }
            optionalCostPaid = true;
            defeatSweep(state, format);
            break;
          }
          case "BOUNCE_FRIENDLY_UNIT":
            if (bounceUnitByUid(state, found.unit.uid, undefined, format)) {
              optionalCostPaid = true;
            }
            break;
        }
      }
    }
    if (ability.condition?.op === "OPTIONAL_COST_PAID" && !optionalCostPaid) {
      return;
    }
    if (!optionalCostPaid && ability.optional) {
      return;
    }
  } else if (ability.optional && ctx.takeOptional === false) {
    return;
  }

  if (state.phase === "GAME_OVER") return;

  const execCtx: AbilityContext = { ...ctx, optionalCostPaid };
  const slotMap = mapTargetsToSlots(state, ability.targetSlots, ctx.targets, ctx.controller);

  for (let i = 0; i < ability.effects.length; i++) {
    resolveEffect(state, ability.effects[i]!, execCtx, slotMap, format);
    if (isGameOver(state)) return;
  }

  if (!skipFinalSweep) {
    defeatSweep(state, format);
  } else {
    checkTerminal(state, format);
  }
}

function isGameOver(state: GameState): boolean {
  return state.phase === "GAME_OVER";
}
