import type { DirectorCardMech } from "@game/cards";
import { getLegalAttackDefenders, getOnAttackAbility, resolveCombat } from "./combat.js";
import {
  defeatSweep,
  drawCards,
  enumerateAbilityBindings,
  resolveAbility,
  type AbilityBinding,
} from "./effects.js";
import { shuffleInPlace } from "./prng.js";
import {
  canAffordCost,
  checkTerminal,
  cloneState,
  computeEffectiveCost,
  findUnitByUid,
  getCardMech,
  makeUnitInstance,
  spendResourcesForCost,
  unitHasKeyword,
} from "./state.js";
import type { CompiledFormat, GameAction, GameState, PlayerId } from "./types.js";

function buildPlayCardAction(handIndex: number, binding: AbilityBinding): GameAction {
  const action: Extract<GameAction, { type: "PLAY_CARD" }> = {
    type: "PLAY_CARD",
    handIndex,
  };
  if (binding.targets.length > 0) {
    action.targets = binding.targets;
  }
  if (binding.optionalCostUid !== undefined) {
    action.optionalCostUid = binding.optionalCostUid;
  }
  return action;
}

function buildAttackAction(
  attackerUid: number,
  defender: { kind: "UNIT"; uid: number } | { kind: "COLONY" },
  binding: AbilityBinding,
): GameAction {
  const action: Extract<GameAction, { type: "ATTACK" }> = {
    type: "ATTACK",
    attackerUid,
    defender,
  };
  if (binding.targets.length > 0) {
    action.targets = binding.targets;
  }
  if (binding.optionalCostUid !== undefined) {
    action.optionalCostUid = binding.optionalCostUid;
  }
  if (binding.takeOptional !== undefined) {
    action.takeOptional = binding.takeOptional;
  }
  return action;
}

function buildAmbushAttackAction(defenderUid: number, binding: AbilityBinding): GameAction {
  const action: Extract<GameAction, { type: "AMBUSH_ATTACK" }> = {
    type: "AMBUSH_ATTACK",
    defenderUid,
  };
  if (binding.targets.length > 0) {
    action.targets = binding.targets;
  }
  if (binding.optionalCostUid !== undefined) {
    action.optionalCostUid = binding.optionalCostUid;
  }
  if (binding.takeOptional !== undefined) {
    action.takeOptional = binding.takeOptional;
  }
  return action;
}

function buildActivateDirectorAction(binding: AbilityBinding): GameAction {
  const action: Extract<GameAction, { type: "ACTIVATE_DIRECTOR" }> = {
    type: "ACTIVATE_DIRECTOR",
  };
  if (binding.targets.length > 0) {
    action.targets = binding.targets;
  }
  if (binding.optionalCostUid !== undefined) {
    action.optionalCostUid = binding.optionalCostUid;
  }
  return action;
}

/**
 * Enumerates all legal actions for state.activePlayer in the current phase,
 * with all targets and optional costs pre-bound.
 */
export function getLegalActions(state: GameState, format: CompiledFormat): GameAction[] {
  const actions: GameAction[] = [];
  const active = state.activePlayer;
  const player = state.players[active];

  switch (state.phase) {
    case "GAME_OVER":
      return actions;

    case "SETUP_MULLIGAN":
      return [{ type: "KEEP_HAND" }, { type: "MULLIGAN" }];

    case "SETUP_RESOURCES": {
      const n = player.hand.length;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          actions.push({ type: "SETUP_RESOURCE", cardIndices: [i, j] });
        }
      }
      return actions;
    }

    case "PENDING_DISCARD":
    case "REGROUP_DISCARD": {
      for (let i = 0; i < player.hand.length; i++) {
        actions.push({ type: "DISCARD_CARD", handIndex: i });
      }
      return actions;
    }

    case "REGROUP_RESOURCE": {
      actions.push({ type: "SKIP_RESOURCE" });
      for (let i = 0; i < player.hand.length; i++) {
        actions.push({ type: "REGROUP_RESOURCE", handIndex: i });
      }
      return actions;
    }

    case "PENDING_AMBUSH": {
      actions.push({ type: "SKIP_AMBUSH" });
      if (state.pendingAmbushUnitUid !== null) {
        const found = findUnitByUid(state, state.pendingAmbushUnitUid);
        if (found && found.playerId === active) {
          const defenders = getLegalAttackDefenders(state, found.unit.uid, format, true);
          const onAttack = getOnAttackAbility(found.unit, format);
          for (let d = 0; d < defenders.length; d++) {
            const def = defenders[d]!;
            if (def.kind !== "UNIT") continue;
            if (onAttack) {
              const bindings = enumerateAbilityBindings(
                state,
                onAttack,
                {
                  controller: active,
                  sourceUnitUid: found.unit.uid,
                  sourceArena: found.arena,
                  defender: def,
                },
                format,
                false,
              );
              for (let b = 0; b < bindings.length; b++) {
                actions.push(buildAmbushAttackAction(def.uid, bindings[b]!));
              }
            } else {
              actions.push({ type: "AMBUSH_ATTACK", defenderUid: def.uid });
            }
          }
        }
      }
      return actions;
    }

    case "ACTION": {
      // 1. PLAY_CARD
      for (let h = 0; h < player.hand.length; h++) {
        const cardNumId = player.hand[h]!;
        const card = getCardMech(cardNumId, format);
        const effCost = computeEffectiveCost(state, active, cardNumId, format);
        if (!canAffordCost(player, effCost, card.cardType === "EVENT")) continue;

        if (card.cardType === "UNIT") {
          const arenaCount =
            card.arena === "SURFACE" ? player.surface.length : player.orbital.length;
          if (arenaCount >= format.rulesFlags.maxArenaUnits) continue;

          if (card.trigger && card.trigger.timing === "ON_PLAY") {
            const virtualUnit = makeUnitInstance(
              state.nextUid,
              cardNumId,
              state.round,
              format,
              true,
            );
            const bindings = enumerateAbilityBindings(
              state,
              card.trigger,
              {
                controller: active,
                sourceUnitUid: state.nextUid,
                sourceArena: card.arena,
                virtualSelf: { unit: virtualUnit, arena: card.arena },
              },
              format,
              false,
            );
            for (let b = 0; b < bindings.length; b++) {
              actions.push(buildPlayCardAction(h, bindings[b]!));
            }
          } else {
            actions.push({ type: "PLAY_CARD", handIndex: h });
          }
        } else if (card.cardType === "EVENT") {
          const bindings = enumerateAbilityBindings(
            state,
            card.ability,
            { controller: active },
            format,
            true,
          );
          for (let b = 0; b < bindings.length; b++) {
            actions.push(buildPlayCardAction(h, bindings[b]!));
          }
        }
      }

      // 2. ATTACK
      const enumerateAttacksForArena = (arena: "SURFACE" | "ORBITAL"): void => {
        const units = arena === "SURFACE" ? player.surface : player.orbital;
        for (let i = 0; i < units.length; i++) {
          const u = units[i]!;
          if (u.exhausted) continue;
          const defenders = getLegalAttackDefenders(state, u.uid, format, false);
          const onAttack = getOnAttackAbility(u, format);
          for (let d = 0; d < defenders.length; d++) {
            const def = defenders[d]!;
            if (onAttack) {
              const bindings = enumerateAbilityBindings(
                state,
                onAttack,
                {
                  controller: active,
                  sourceUnitUid: u.uid,
                  sourceArena: arena,
                  defender: def,
                },
                format,
                false,
              );
              for (let b = 0; b < bindings.length; b++) {
                actions.push(buildAttackAction(u.uid, def, bindings[b]!));
              }
            } else {
              actions.push({ type: "ATTACK", attackerUid: u.uid, defender: def });
            }
          }
        }
      };
      enumerateAttacksForArena("SURFACE");
      enumerateAttacksForArena("ORBITAL");

      // 3. ACTIVATE_DIRECTOR
      if (player.directorInCommand && !player.directorExhausted) {
        const dir = getCardMech(player.directorCardNumId, format) as DirectorCardMech;
        const resCost = dir.commandAction.cost?.resourceCost ?? 0;
        if (canAffordCost(player, resCost, true)) {
          const bindings = enumerateAbilityBindings(
            state,
            dir.commandAction,
            { controller: active },
            format,
            true,
          );
          for (let b = 0; b < bindings.length; b++) {
            actions.push(buildActivateDirectorAction(bindings[b]!));
          }
        }
      }

      // 4. DEPLOY_DIRECTOR
      if (player.directorInCommand && !player.directorDeployedOnce) {
        const dir = getCardMech(player.directorCardNumId, format) as DirectorCardMech;
        const arenaCount =
          dir.arena === "SURFACE" ? player.surface.length : player.orbital.length;
        if (
          player.totalResources >= dir.deployCost &&
          arenaCount < format.rulesFlags.maxArenaUnits
        ) {
          actions.push({ type: "DEPLOY_DIRECTOR" });
        }
      }

      // 5. CLAIM_PRIORITY
      if (state.priorityClaimedBy === null) {
        actions.push({ type: "CLAIM_PRIORITY" });
      }

      // 6. PASS
      actions.push({ type: "PASS" });

      return actions;
    }
  }
}

function advanceActionTurn(state: GameState): void {
  state.passedConsecutively = 0;
  if (state.priorityClaimedBy === null) {
    state.activePlayer = (1 - state.activePlayer) as PlayerId;
  } else {
    state.activePlayer = (1 - state.priorityClaimedBy) as PlayerId;
  }
}

function enterRegroup(state: GameState, format: CompiledFormat): void {
  const prioP = state.priorityPlayer;
  const otherP = (1 - prioP) as PlayerId;

  // Both players draw 2 cards (3-damage fatigue per missing card)
  drawCards(state, prioP, 2, format);
  drawCards(state, otherP, 2, format);

  if (checkTerminal(state, format)) {
    return;
  }

  const maxHand = format.rulesFlags.maxHandSize;
  const overflow: PlayerId[] = [];
  if (state.players[prioP].hand.length > maxHand) overflow.push(prioP);
  if (state.players[otherP].hand.length > maxHand) overflow.push(otherP);

  if (overflow.length > 0) {
    state.phase = "REGROUP_DISCARD";
    state.setupPendingPlayers = overflow;
    state.activePlayer = overflow[0]!;
    state.pendingDiscardCount = state.players[state.activePlayer].hand.length - maxHand;
    state.returnPhaseAfterDiscard = "REGROUP_RESOURCE";
    return;
  }

  state.phase = "REGROUP_RESOURCE";
  state.setupPendingPlayers = [prioP, otherP];
  state.activePlayer = prioP;
  state.pendingDiscardCount = 0;
}

function finishRegroupAndStartNextRound(state: GameState, format: CompiledFormat): void {
  for (let pIdx = 0; pIdx < 2; pIdx++) {
    const p = state.players[pIdx as PlayerId];
    // Bank up to 1 unspent ready resource into the Capacitor (cap 2) for Events & Command Actions
    if (p.readyResources > 0) {
      p.capacitor = Math.min(2, p.capacitor + 1);
    }
    p.eventCostTaxThisRound = 0;
    p.nextPlayDiscount = null;
    p.playedOrbitalThisRound = false;
    p.playedEventThisRound = false;
    p.readyResources = p.totalResources;
    if (p.directorInCommand) {
      p.directorExhausted = false;
    }

    for (let i = 0; i < p.surface.length; i++) {
      const u = p.surface[i]!;
      u.tempAtkMod = 0;
      u.tempHpMod = 0;
      u.tempKeywordsMask = 0;
      u.tempArmorMod = 0;
      u.exhausted = false;
    }
    for (let i = 0; i < p.orbital.length; i++) {
      const u = p.orbital[i]!;
      u.tempAtkMod = 0;
      u.tempHpMod = 0;
      u.tempKeywordsMask = 0;
      u.tempArmorMod = 0;
      u.exhausted = false;
    }
  }

  // Sweep any units that became lethal after temporary HP buffs expired
  defeatSweep(state, format);
  if (state.phase === "GAME_OVER") {
    return;
  }

  state.enemyUnitDamagedThisRound = [false, false];
  if (state.priorityClaimedBy !== null) {
    state.priorityPlayer = state.priorityClaimedBy;
  }
  state.priorityClaimedBy = null;
  state.passedConsecutively = 0;
  state.round += 1;
  state.phase = "ACTION";
  state.activePlayer = state.priorityPlayer;
  state.setupPendingPlayers = [];
  state.pendingDiscardCount = 0;
  state.pendingAmbushUnitUid = null;
}

/**
 * Pure deterministic state transition: clones `state`, applies `action`, and returns next state.
 */
export function step(
  state: GameState,
  action: GameAction,
  format: CompiledFormat,
): GameState {
  if (state.phase === "GAME_OVER") {
    throw new Error("Cannot apply action to a GAME_OVER state");
  }

  const next = cloneState(state);
  const active = next.activePlayer;
  const player = next.players[active];

  switch (next.phase) {
    case "SETUP_MULLIGAN": {
      if (action.type === "MULLIGAN") {
        for (let i = 0; i < player.hand.length; i++) {
          player.deck.push(player.hand[i]!);
        }
        player.hand = [];
        shuffleInPlace(next.rng, player.deck);
        const drawCount = Math.min(6, player.deck.length);
        for (let i = 0; i < drawCount; i++) {
          player.hand.push(player.deck.pop()!);
        }
      } else if (action.type !== "KEEP_HAND") {
        throw new Error(`Invalid action ${action.type} in SETUP_MULLIGAN`);
      }

      next.setupPendingPlayers.shift();
      if (next.setupPendingPlayers.length > 0) {
        next.activePlayer = next.setupPendingPlayers[0]!;
      } else {
        const other = (1 - next.priorityPlayer) as PlayerId;
        next.phase = "SETUP_RESOURCES";
        next.setupPendingPlayers = [next.priorityPlayer, other];
        next.activePlayer = next.priorityPlayer;
      }
      break;
    }

    case "SETUP_RESOURCES": {
      if (action.type !== "SETUP_RESOURCE") {
        throw new Error(`Invalid action ${action.type} in SETUP_RESOURCES`);
      }
      const [i, j] = action.cardIndices;
      if (i < 0 || j <= i || j >= player.hand.length) {
        throw new Error(`Invalid SETUP_RESOURCE indices [${i}, ${j}]`);
      }
      const cardJ = player.hand.splice(j, 1)[0]!;
      const cardI = player.hand.splice(i, 1)[0]!;
      player.resourcedCardNumIds.push(cardI, cardJ);
      player.totalResources += 2;
      player.readyResources += 2;

      next.setupPendingPlayers.shift();
      if (next.setupPendingPlayers.length > 0) {
        next.activePlayer = next.setupPendingPlayers[0]!;
      } else {
        next.phase = "ACTION";
        next.activePlayer = next.priorityPlayer;
        next.passedConsecutively = 0;
        next.priorityClaimedBy = null;
      }
      break;
    }

    case "PENDING_DISCARD": {
      if (action.type !== "DISCARD_CARD") {
        throw new Error(`Invalid action ${action.type} in PENDING_DISCARD`);
      }
      if (action.handIndex < 0 || action.handIndex >= player.hand.length) {
        throw new Error(`Invalid handIndex ${action.handIndex} in PENDING_DISCARD`);
      }
      const discarded = player.hand.splice(action.handIndex, 1)[0]!;
      player.discard.push(discarded);
      next.pendingDiscardCount -= 1;

      if (next.pendingDiscardCount <= 0 || player.hand.length === 0) {
        next.pendingDiscardCount = 0;
        next.phase = next.returnPhaseAfterDiscard;
        if (next.phase === "ACTION") {
          advanceActionTurn(next);
        }
      }
      break;
    }

    case "REGROUP_DISCARD": {
      if (action.type !== "DISCARD_CARD") {
        throw new Error(`Invalid action ${action.type} in REGROUP_DISCARD`);
      }
      if (action.handIndex < 0 || action.handIndex >= player.hand.length) {
        throw new Error(`Invalid handIndex ${action.handIndex} in REGROUP_DISCARD`);
      }
      const discarded = player.hand.splice(action.handIndex, 1)[0]!;
      player.discard.push(discarded);
      next.pendingDiscardCount -= 1;

      if (
        next.pendingDiscardCount <= 0 ||
        player.hand.length <= format.rulesFlags.maxHandSize
      ) {
        next.setupPendingPlayers.shift();
        if (next.setupPendingPlayers.length > 0) {
          const nextP = next.setupPendingPlayers[0]!;
          next.activePlayer = nextP;
          next.pendingDiscardCount =
            next.players[nextP].hand.length - format.rulesFlags.maxHandSize;
        } else {
          const prioP = next.priorityPlayer;
          const otherP = (1 - prioP) as PlayerId;
          next.phase = "REGROUP_RESOURCE";
          next.setupPendingPlayers = [prioP, otherP];
          next.activePlayer = prioP;
          next.pendingDiscardCount = 0;
        }
      }
      break;
    }

    case "REGROUP_RESOURCE": {
      if (action.type === "REGROUP_RESOURCE") {
        if (action.handIndex < 0 || action.handIndex >= player.hand.length) {
          throw new Error(`Invalid handIndex ${action.handIndex} in REGROUP_RESOURCE`);
        }
        const cardNumId = player.hand.splice(action.handIndex, 1)[0]!;
        player.resourcedCardNumIds.push(cardNumId);
        player.totalResources += 1;
        player.readyResources += 1;
      } else if (action.type !== "SKIP_RESOURCE") {
        throw new Error(`Invalid action ${action.type} in REGROUP_RESOURCE`);
      }

      next.setupPendingPlayers.shift();
      if (next.setupPendingPlayers.length > 0) {
        next.activePlayer = next.setupPendingPlayers[0]!;
      } else {
        finishRegroupAndStartNextRound(next, format);
      }
      break;
    }

    case "PENDING_AMBUSH": {
      if (action.type === "SKIP_AMBUSH") {
        next.pendingAmbushUnitUid = null;
        next.phase = "ACTION";
        advanceActionTurn(next);
      } else if (action.type === "AMBUSH_ATTACK") {
        const uid = next.pendingAmbushUnitUid;
        if (uid === null) {
          throw new Error("AMBUSH_ATTACK without pendingAmbushUnitUid");
        }
        next.pendingAmbushUnitUid = null;
        next.phase = "ACTION";
        resolveCombat(
          next,
          uid,
          { kind: "UNIT", uid: action.defenderUid },
          {
            isAmbush: true,
            ...(action.targets !== undefined ? { targets: action.targets } : {}),
            ...(action.optionalCostUid !== undefined
              ? { optionalCostUid: action.optionalCostUid }
              : {}),
            ...(action.takeOptional !== undefined ? { takeOptional: action.takeOptional } : {}),
          },
          format,
        );
        if (next.phase === "ACTION") {
          advanceActionTurn(next);
        }
      } else {
        throw new Error(`Invalid action ${action.type} in PENDING_AMBUSH`);
      }
      break;
    }

    case "ACTION": {
      switch (action.type) {
        case "PLAY_CARD": {
          if (action.handIndex < 0 || action.handIndex >= player.hand.length) {
            throw new Error(`Invalid handIndex ${action.handIndex} in PLAY_CARD`);
          }
          const cardNumId = player.hand[action.handIndex]!;
          const card = getCardMech(cardNumId, format);
          const effCost = computeEffectiveCost(next, active, cardNumId, format);
          const allowCap = card.cardType === "EVENT";
          if (!canAffordCost(player, effCost, allowCap)) {
            throw new Error(
              `Insufficient ready resources (${player.readyResources} < ${effCost}) for ${card.id}`,
            );
          }

          spendResourcesForCost(player, effCost, allowCap);
          if (
            player.nextPlayDiscount !== null &&
            player.nextPlayDiscount.cardNumId === cardNumId
          ) {
            player.nextPlayDiscount = null;
          }
          player.hand.splice(action.handIndex, 1);

          if (card.cardType === "UNIT") {
            const arenaArr = card.arena === "SURFACE" ? player.surface : player.orbital;
            if (arenaArr.length >= format.rulesFlags.maxArenaUnits) {
              throw new Error(`Arena ${card.arena} is full`);
            }
            const unit = makeUnitInstance(next.nextUid++, cardNumId, next.round, format, true);
            arenaArr.push(unit);
            if (card.arena === "ORBITAL") {
              player.playedOrbitalThisRound = true;
            }

            if (card.trigger && card.trigger.timing === "ON_PLAY") {
              resolveAbility(
                next,
                card.trigger,
                {
                  controller: active,
                  sourceUnitUid: unit.uid,
                  sourceArena: card.arena,
                  ...(action.targets !== undefined ? { targets: action.targets } : {}),
                  ...(action.optionalCostUid !== undefined
                    ? { optionalCostUid: action.optionalCostUid }
                    : {}),
                },
                format,
              );
            }

            if (next.phase !== "ACTION") {
              break;
            }

            // Check Ambush trigger
            if (
              unitHasKeyword(unit, "AMBUSH", format) &&
              findUnitByUid(next, unit.uid) !== null
            ) {
              const ambushDefs = getLegalAttackDefenders(next, unit.uid, format, true);
              if (ambushDefs.length > 0) {
                next.phase = "PENDING_AMBUSH";
                next.pendingAmbushUnitUid = unit.uid;
                next.passedConsecutively = 0;
                break;
              }
            }

            advanceActionTurn(next);
          } else if (card.cardType === "EVENT") {
            player.playedEventThisRound = true;
            player.discard.push(cardNumId);
            resolveAbility(
              next,
              card.ability,
              {
                controller: active,
                ...(action.targets !== undefined ? { targets: action.targets } : {}),
                ...(action.optionalCostUid !== undefined
                  ? { optionalCostUid: action.optionalCostUid }
                  : {}),
              },
              format,
            );
            if (next.phase === "ACTION") {
              advanceActionTurn(next);
            }
          } else {
            throw new Error(`Cannot play card of type ${card.cardType}`);
          }
          break;
        }

        case "ATTACK": {
          resolveCombat(
            next,
            action.attackerUid,
            action.defender,
            {
              isAmbush: false,
              ...(action.targets !== undefined ? { targets: action.targets } : {}),
              ...(action.optionalCostUid !== undefined
                ? { optionalCostUid: action.optionalCostUid }
                : {}),
              ...(action.takeOptional !== undefined
                ? { takeOptional: action.takeOptional }
                : {}),
            },
            format,
          );
          if (next.phase === "ACTION") {
            advanceActionTurn(next);
          }
          break;
        }

        case "ACTIVATE_DIRECTOR": {
          if (!player.directorInCommand || player.directorExhausted) {
            throw new Error("Director is not available in Command Zone");
          }
          const dir = getCardMech(player.directorCardNumId, format) as DirectorCardMech;
          const resCost = dir.commandAction.cost?.resourceCost ?? 0;
          if (!canAffordCost(player, resCost, true)) {
            throw new Error("Insufficient ready resources for Director Command Action");
          }
          spendResourcesForCost(player, resCost, true);
          if (dir.commandAction.cost?.exhaustDirector !== false) {
            player.directorExhausted = true;
          }
          resolveAbility(
            next,
            dir.commandAction,
            {
              controller: active,
              ...(action.targets !== undefined ? { targets: action.targets } : {}),
              ...(action.optionalCostUid !== undefined
                ? { optionalCostUid: action.optionalCostUid }
                : {}),
            },
            format,
          );
          if (next.phase === "ACTION") {
            advanceActionTurn(next);
          }
          break;
        }

        case "DEPLOY_DIRECTOR": {
          if (!player.directorInCommand || player.directorDeployedOnce) {
            throw new Error("Director cannot be deployed");
          }
          const dir = getCardMech(player.directorCardNumId, format) as DirectorCardMech;
          if (player.totalResources < dir.deployCost) {
            throw new Error("Insufficient total resources to deploy Director");
          }
          const arenaArr = dir.arena === "SURFACE" ? player.surface : player.orbital;
          if (arenaArr.length >= format.rulesFlags.maxArenaUnits) {
            throw new Error(`Arena ${dir.arena} is full`);
          }

          player.directorInCommand = false;
          player.directorExhausted = false;
          player.directorDeployedOnce = true;

          // Newly deployed Director enters READY
          const dirUnit = makeUnitInstance(
            next.nextUid++,
            player.directorCardNumId,
            next.round,
            format,
            false,
          );
          arenaArr.push(dirUnit);
          advanceActionTurn(next);
          break;
        }

        case "CLAIM_PRIORITY": {
          if (next.priorityClaimedBy !== null) {
            throw new Error("Priority was already claimed this round");
          }
          next.priorityClaimedBy = active;
          next.passedConsecutively = 0;
          next.activePlayer = (1 - active) as PlayerId;
          break;
        }

        case "PASS": {
          if (next.priorityClaimedBy !== null) {
            enterRegroup(next, format);
          } else {
            next.passedConsecutively += 1;
            if (next.passedConsecutively >= 2) {
              enterRegroup(next, format);
            } else {
              next.activePlayer = (1 - active) as PlayerId;
            }
          }
          break;
        }

        default:
          throw new Error(`Invalid action ${action.type} in ACTION phase`);
      }
      break;
    }
  }

  next.ply += 1;
  return next;
}
