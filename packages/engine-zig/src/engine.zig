const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eff = @import("effects.zig");
const cbt = @import("combat.zig");

fn buildPlayCardAction(hand_index: u8, binding: *const eff.AbilityBinding) t.GameAction {
    return .{
        .action_type = .play_card,
        .idx0 = hand_index,
        .targets = binding.targets,
        .targets_len = binding.targets_len,
        .has_optional_cost = binding.has_optional_cost,
        .optional_cost_uid = binding.optional_cost_uid,
    };
}

fn buildAttackAction(
    attacker_uid: u16,
    defender: t.AttackDefender,
    binding: *const eff.AbilityBinding,
) t.GameAction {
    return .{
        .action_type = .attack,
        .attacker_uid = attacker_uid,
        .defender = defender,
        .targets = binding.targets,
        .targets_len = binding.targets_len,
        .has_optional_cost = binding.has_optional_cost,
        .optional_cost_uid = binding.optional_cost_uid,
        .has_take_optional = binding.has_take_optional,
        .take_optional = binding.take_optional,
    };
}

fn buildAmbushAttackAction(defender_uid: u16, binding: *const eff.AbilityBinding) t.GameAction {
    return .{
        .action_type = .ambush_attack,
        .defender = .{ .kind = .unit, .uid = defender_uid },
        .targets = binding.targets,
        .targets_len = binding.targets_len,
        .has_optional_cost = binding.has_optional_cost,
        .optional_cost_uid = binding.optional_cost_uid,
        .has_take_optional = binding.has_take_optional,
        .take_optional = binding.take_optional,
    };
}

fn buildActivateDirectorAction(binding: *const eff.AbilityBinding) t.GameAction {
    return .{
        .action_type = .activate_director,
        .targets = binding.targets,
        .targets_len = binding.targets_len,
        .has_optional_cost = binding.has_optional_cost,
        .optional_cost_uid = binding.optional_cost_uid,
    };
}

pub fn appendPlayCardActionsForHandIndex(
    state: *const t.GameState,
    h: u8,
    actions: *t.ActionList,
    bindings: *eff.BindingList,
) void {
    const active = state.active_player;
    const player = &state.players[active];
    const card_num_id = player.hand[h];
    const card = &cd.CARDS[card_num_id];
    const eff_cost = st.computeEffectiveCost(state, active, card_num_id);
    if (!st.canAffordCost(player, eff_cost, card.card_type == .event)) return;

    if (card.card_type == .unit) {
        const arena_count = if (card.arena == .surface) player.surface_len else player.orbital_len;
        if (arena_count >= cd.RULES_FLAGS.max_arena_units) return;

        if (card.trigger) |*trig| {
            if (trig.timing == .on_play) {
                const v_unit = st.makeUnitInstance(state.next_uid, card_num_id, state.round, true);
                const ctx = eff.AbilityContext{
                    .controller = active,
                    .source_unit_uid = state.next_uid,
                    .source_arena = card.arena,
                    .virtual_self = .{ .unit = v_unit, .arena = card.arena },
                };
                eff.enumerateAbilityBindingsInto(state, trig, &ctx, false, bindings);
                for (bindings.slice()) |*b| {
                    actions.append(buildPlayCardAction(h, b));
                }
            } else {
                actions.append(.{ .action_type = .play_card, .idx0 = h });
            }
        } else {
            actions.append(.{ .action_type = .play_card, .idx0 = h });
        }
    } else if (card.card_type == .event) {
        if (card.ability) |*ab| {
            const ctx = eff.AbilityContext{ .controller = active };
            eff.enumerateAbilityBindingsInto(state, ab, &ctx, true, bindings);
            for (bindings.slice()) |*b| {
                actions.append(buildPlayCardAction(h, b));
            }
        }
    }
}

pub fn getPlayCardActionsForSingleCard(state: *const t.GameState, hand_idx: u8, actions: *t.ActionList) void {
    actions.len = 0;
    if (state.phase != .action) return;
    var bindings: eff.BindingList = undefined;
    appendPlayCardActionsForHandIndex(state, hand_idx, actions, &bindings);
}

pub fn getLegalActions(state: *const t.GameState) t.ActionList {
    var actions: t.ActionList = undefined;
    getLegalActionsInto(state, &actions);
    return actions;
}

pub fn getLegalActionsInto(state: *const t.GameState, actions: *t.ActionList) void {
    actions.len = 0;
    const active = state.active_player;
    const player = &state.players[active];

    switch (state.phase) {
        .game_over => return,
        .setup_mulligan => {
            actions.append(.{ .action_type = .keep_hand });
            const n: u5 = @intCast(player.hand_len);
            const max_mask: u16 = @as(u16, 1) << @intCast(n);
            var mask: u16 = 1;
            while (mask < max_mask) : (mask += 1) {
                actions.append(.{ .action_type = .mulligan, .mulligan_mask = mask });
            }
            return;
        },
        .setup_resources => {
            const n = player.hand_len;
            var i: u8 = 0;
            while (i < n) : (i += 1) {
                var j: u8 = i + 1;
                while (j < n) : (j += 1) {
                    actions.append(.{ .action_type = .setup_resource, .idx0 = i, .idx1 = j });
                }
            }
            return;
        },
        .pending_discard, .regroup_discard => {
            var i: u8 = 0;
            while (i < player.hand_len) : (i += 1) {
                actions.append(.{ .action_type = .discard_card, .idx0 = i });
            }
            return;
        },
        .regroup_resource => {
            actions.append(.{ .action_type = .skip_resource });
            var i: u8 = 0;
            while (i < player.hand_len) : (i += 1) {
                actions.append(.{ .action_type = .regroup_resource, .idx0 = i });
            }
            return;
        },
        .pending_ambush => {
            actions.append(.{ .action_type = .skip_ambush });
            if (state.pending_ambush_unit_uid) |auid| {
                if (st.findUnitByUidConst(state, auid)) |found| {
                    if (found.player_id == active) {
                        const defenders = cbt.getLegalAttackDefenders(state, found.unit.uid, true);
                        const on_atk = cbt.getOnAttackAbility(found.unit);
                        var bindings: eff.BindingList = undefined;
                        for (defenders.slice()) |def| {
                            if (def.kind != .unit) continue;
                            if (on_atk) |oa| {
                                const ctx = eff.AbilityContext{
                                    .controller = active,
                                    .source_unit_uid = found.unit.uid,
                                    .source_arena = found.arena,
                                    .defender = def,
                                };
                                eff.enumerateAbilityBindingsInto(state, oa, &ctx, false, &bindings);
                                for (bindings.slice()) |*b| {
                                    actions.append(buildAmbushAttackAction(def.uid, b));
                                }
                            } else {
                                actions.append(.{
                                    .action_type = .ambush_attack,
                                    .defender = .{ .kind = .unit, .uid = def.uid },
                                });
                            }
                        }
                    }
                }
            }
            return;
        },
        .action => {
            var bindings: eff.BindingList = undefined;

            // 1. PLAY_CARD
            var h: u8 = 0;
            while (h < player.hand_len) : (h += 1) {
                appendPlayCardActionsForHandIndex(state, h, actions, &bindings);
            }

            // 2. ATTACK (SURFACE then ORBITAL)
            inline for ([_]t.Arena{ .surface, .orbital }) |arena| {
                const units = if (arena == .surface)
                    player.surface[0..player.surface_len]
                else
                    player.orbital[0..player.orbital_len];
                for (units) |*u| {
                    if (u.exhausted) continue;
                    const defenders = cbt.getLegalAttackDefenders(state, u.uid, false);
                    const on_atk = cbt.getOnAttackAbility(u);
                    for (defenders.slice()) |def| {
                        if (on_atk) |oa| {
                            const ctx = eff.AbilityContext{
                                .controller = active,
                                .source_unit_uid = u.uid,
                                .source_arena = arena,
                                .defender = def,
                            };
                            eff.enumerateAbilityBindingsInto(state, oa, &ctx, false, &bindings);
                            for (bindings.slice()) |*b| {
                                actions.append(buildAttackAction(u.uid, def, b));
                            }
                        } else {
                            actions.append(.{
                                .action_type = .attack,
                                .attacker_uid = u.uid,
                                .defender = def,
                            });
                        }
                    }
                }
            }

            // 3. ACTIVATE_DIRECTOR
            if (player.director_in_command and !player.director_exhausted) {
                const dir = &cd.CARDS[player.director_card_num_id];
                if (dir.command_action) |*ca| {
                    if (st.canAffordCost(player, ca.resource_cost, true)) {
                        const ctx = eff.AbilityContext{ .controller = active };
                        eff.enumerateAbilityBindingsInto(state, ca, &ctx, true, &bindings);
                        for (bindings.slice()) |*b| {
                            actions.append(buildActivateDirectorAction(b));
                        }
                    }
                }
            }

            // 4. DEPLOY_DIRECTOR
            if (player.director_in_command and player.director_deploy_count < 2) {
                const dir = &cd.CARDS[player.director_card_num_id];
                const req_res: u8 = dir.cost + (if (player.director_deploy_count == 1) @as(u8, 2) else 0);
                const arena_count = if (dir.arena == .surface) player.surface_len else player.orbital_len;
                if (player.total_resources >= req_res and arena_count < cd.RULES_FLAGS.max_arena_units) {
                    actions.append(.{ .action_type = .deploy_director });
                }
            }

            // 5. CLAIM_PRIORITY
            if (state.priority_claimed_by == null) {
                actions.append(.{ .action_type = .claim_priority });
            }

            // 6. PASS
            actions.append(.{ .action_type = .pass });

            return;
        },
    }
}

inline fn advanceActionTurn(state: *t.GameState) void {
    state.passed_consecutively = 0;
    if (state.priority_claimed_by) |claimer| {
        state.active_player = 1 - claimer;
    } else {
        state.active_player = 1 - state.active_player;
    }
}

fn enterRegroup(state: *t.GameState) void {
    const prio_p = state.priority_player;
    const other_p: t.PlayerId = 1 - prio_p;

    eff.drawCards(state, prio_p, 2);
    eff.drawCards(state, other_p, 2);

    if (st.checkTerminal(state)) return;

    const max_hand = cd.RULES_FLAGS.max_hand_size;
    var overflow_len: u8 = 0;
    var overflow: [2]t.PlayerId = .{ 0, 0 };
    if (state.players[prio_p].hand_len > max_hand) {
        overflow[overflow_len] = prio_p;
        overflow_len += 1;
    }
    if (state.players[other_p].hand_len > max_hand) {
        overflow[overflow_len] = other_p;
        overflow_len += 1;
    }

    if (overflow_len > 0) {
        state.phase = .regroup_discard;
        state.setup_pending = overflow;
        state.setup_pending_len = overflow_len;
        state.active_player = overflow[0];
        state.pending_discard_count = state.players[state.active_player].hand_len - max_hand;
        state.return_phase_after_discard = .regroup_resource;
        return;
    }

    state.phase = .regroup_resource;
    state.setup_pending = .{ prio_p, other_p };
    state.setup_pending_len = 2;
    state.active_player = prio_p;
    state.pending_discard_count = 0;
}

fn finishRegroupAndStartNextRound(state: *t.GameState) void {
    inline for (0..2) |p_idx| {
        const p = &state.players[p_idx];
        p.capacitor = if (p.ready_resources >= 1) 1 else 0;
        p.event_cost_tax_this_round = 0;
        p.next_play_discount.active = false;
        p.played_orbital_this_round = false;
        p.played_event_this_round = false;
        p.ready_resources = p.total_resources;
        if (p.director_in_command) {
            p.director_exhausted = false;
        }
        var i: usize = 0;
        while (i < p.surface_len) : (i += 1) {
            p.surface[i].temp_atk_mod = 0;
            p.surface[i].temp_hp_mod = 0;
            p.surface[i].temp_keywords_mask = 0;
            p.surface[i].temp_armor_mod = 0;
            p.surface[i].exhausted = false;
        }
        i = 0;
        while (i < p.orbital_len) : (i += 1) {
            p.orbital[i].temp_atk_mod = 0;
            p.orbital[i].temp_hp_mod = 0;
            p.orbital[i].temp_keywords_mask = 0;
            p.orbital[i].temp_armor_mod = 0;
            p.orbital[i].exhausted = false;
        }
    }

    eff.defeatSweep(state, &.{});
    if (state.phase == .game_over) return;

    state.enemy_unit_damaged_this_round = .{ false, false };
    if (state.priority_claimed_by) |claimer| {
        state.priority_player = claimer;
    }
    state.priority_claimed_by = null;
    state.passed_consecutively = 0;
    state.round += 1;
    state.phase = .action;
    state.active_player = state.priority_player;
    state.setup_pending_len = 0;
    state.pending_discard_count = 0;
    state.pending_ambush_unit_uid = null;
}

/// Mutates `next` in place (zero clones!) — used directly in rollouts and wrapped by `step()`.
pub fn stepInPlace(next: *t.GameState, action: t.GameAction) void {
    if (next.phase == .game_over) return;
    const active = next.active_player;
    const player = &next.players[active];

    switch (next.phase) {
        .setup_mulligan => {
            if (action.action_type == .mulligan) {
                const hand_len = player.hand_len;
                const mask: u16 = if (action.mulligan_mask == 0)
                    (@as(u16, 1) << @intCast(hand_len)) - 1
                else
                    action.mulligan_mask;

                var kept: [t.MAX_HAND_SIZE]u16 = undefined;
                var kept_len: u8 = 0;
                var tossed: u8 = 0;

                var i: u8 = 0;
                while (i < hand_len) : (i += 1) {
                    if ((mask & (@as(u16, 1) << @intCast(i))) != 0) {
                        player.pushDeck(player.hand[i]);
                        tossed += 1;
                    } else {
                        kept[kept_len] = player.hand[i];
                        kept_len += 1;
                    }
                }
                if (tossed > 0) {
                    @memcpy(player.hand[0..kept_len], kept[0..kept_len]);
                    player.hand_len = kept_len;
                    prng.shuffleInPlace(u16, &next.rng, player.deck[0..player.deck_len]);
                    const draw_count = @min(tossed, player.deck_len);
                    var d: u8 = 0;
                    while (d < draw_count) : (d += 1) {
                        player.pushHand(player.popDeck());
                    }
                }
            }

            next.shiftSetupPending();
            if (next.setup_pending_len > 0) {
                next.active_player = next.setup_pending[0];
            } else {
                const other: t.PlayerId = 1 - next.priority_player;
                next.phase = .setup_resources;
                next.setup_pending = .{ next.priority_player, other };
                next.setup_pending_len = 2;
                next.active_player = next.priority_player;
            }
        },
        .setup_resources => {
            const card_j = player.removeHandAt(action.idx1);
            const card_i = player.removeHandAt(action.idx0);
            player.pushResourced(card_i);
            player.pushResourced(card_j);
            player.total_resources += 2;
            player.ready_resources += 2;

            next.shiftSetupPending();
            if (next.setup_pending_len > 0) {
                next.active_player = next.setup_pending[0];
            } else {
                next.phase = .action;
                next.active_player = next.priority_player;
                next.passed_consecutively = 0;
                next.priority_claimed_by = null;
            }
        },
        .pending_discard => {
            const discarded = player.removeHandAt(action.idx0);
            player.pushDiscard(discarded);
            next.pending_discard_count -= 1;

            if (next.pending_discard_count == 0 or player.hand_len == 0) {
                next.pending_discard_count = 0;
                next.phase = next.return_phase_after_discard;
                if (next.phase == .action) {
                    advanceActionTurn(next);
                }
            }
        },
        .regroup_discard => {
            const discarded = player.removeHandAt(action.idx0);
            player.pushDiscard(discarded);
            next.pending_discard_count -= 1;

            if (next.pending_discard_count == 0 or player.hand_len <= cd.RULES_FLAGS.max_hand_size) {
                next.shiftSetupPending();
                if (next.setup_pending_len > 0) {
                    const next_p = next.setup_pending[0];
                    next.active_player = next_p;
                    next.pending_discard_count = next.players[next_p].hand_len - cd.RULES_FLAGS.max_hand_size;
                } else {
                    const prio_p = next.priority_player;
                    const other_p: t.PlayerId = 1 - prio_p;
                    next.phase = .regroup_resource;
                    next.setup_pending = .{ prio_p, other_p };
                    next.setup_pending_len = 2;
                    next.active_player = prio_p;
                    next.pending_discard_count = 0;
                }
            }
        },
        .regroup_resource => {
            if (action.action_type == .regroup_resource) {
                const card_num_id = player.removeHandAt(action.idx0);
                player.pushResourced(card_num_id);
                player.total_resources += 1;
                player.ready_resources += 1;
            }

            next.shiftSetupPending();
            if (next.setup_pending_len > 0) {
                next.active_player = next.setup_pending[0];
            } else {
                finishRegroupAndStartNextRound(next);
            }
        },
        .pending_ambush => {
            if (action.action_type == .skip_ambush) {
                next.pending_ambush_unit_uid = null;
                next.phase = .action;
                advanceActionTurn(next);
            } else if (action.action_type == .ambush_attack) {
                const uid = next.pending_ambush_unit_uid.?;
                next.pending_ambush_unit_uid = null;
                next.phase = .action;
                cbt.resolveCombat(next, uid, action.defender, .{
                    .is_ambush = true,
                    .targets = action.targets[0..action.targets_len],
                    .optional_cost_uid = if (action.has_optional_cost) action.optional_cost_uid else null,
                    .has_take_optional = action.has_take_optional,
                    .take_optional = action.take_optional,
                });
                if (next.phase == .action) {
                    advanceActionTurn(next);
                }
            }
        },
        .action => {
            switch (action.action_type) {
                .play_card => {
                    const card_num_id = player.hand[action.idx0];
                    const card = &cd.CARDS[card_num_id];
                    const eff_cost = st.computeEffectiveCost(next, active, card_num_id);
                    const allow_cap = card.card_type == .event;

                    st.spendResourcesForCost(player, eff_cost, allow_cap);
                    if (player.next_play_discount.active and player.next_play_discount.card_num_id == card_num_id) {
                        player.next_play_discount.active = false;
                    }
                    _ = player.removeHandAt(action.idx0);

                    if (card.card_type == .unit) {
                        const uid = next.next_uid;
                        next.next_uid += 1;
                        const unit = st.makeUnitInstance(uid, card_num_id, next.round, true);
                        player.pushUnit(card.arena, unit);
                        if (card.arena == .orbital) {
                            player.played_orbital_this_round = true;
                        }

                        if (card.trigger) |*trig| {
                            if (trig.timing == .on_play) {
                                const ctx = eff.AbilityContext{
                                    .controller = active,
                                    .source_unit_uid = uid,
                                    .source_arena = card.arena,
                                    .targets = action.targets[0..action.targets_len],
                                    .optional_cost_uid = if (action.has_optional_cost) action.optional_cost_uid else null,
                                };
                                eff.resolveAbility(next, trig, &ctx, false);
                            }
                        }

                        if (next.phase == .action) {
                            if (st.findUnitByUidConst(next, uid)) |still| {
                                if (st.unitHasKeyword(still.unit, .ambush)) {
                                    const ambush_defs = cbt.getLegalAttackDefenders(next, uid, true);
                                    if (ambush_defs.len > 0) {
                                        next.phase = .pending_ambush;
                                        next.pending_ambush_unit_uid = uid;
                                        next.passed_consecutively = 0;
                                        next.ply += 1;
                                        return;
                                    }
                                }
                            }
                            advanceActionTurn(next);
                        }
                    } else if (card.card_type == .event) {
                        player.played_event_this_round = true;
                        player.pushDiscard(card_num_id);
                        if (card.ability) |*ab| {
                            const ctx = eff.AbilityContext{
                                .controller = active,
                                .targets = action.targets[0..action.targets_len],
                                .optional_cost_uid = if (action.has_optional_cost) action.optional_cost_uid else null,
                            };
                            eff.resolveAbility(next, ab, &ctx, false);
                        }
                        if (next.phase == .action) {
                            advanceActionTurn(next);
                        }
                    }
                },
                .attack => {
                    cbt.resolveCombat(next, action.attacker_uid, action.defender, .{
                        .is_ambush = false,
                        .targets = action.targets[0..action.targets_len],
                        .optional_cost_uid = if (action.has_optional_cost) action.optional_cost_uid else null,
                        .has_take_optional = action.has_take_optional,
                        .take_optional = action.take_optional,
                    });
                    if (next.phase == .action) {
                        advanceActionTurn(next);
                    }
                },
                .activate_director => {
                    const dir = &cd.CARDS[player.director_card_num_id];
                    if (dir.command_action) |*ca| {
                        st.spendResourcesForCost(player, ca.resource_cost, true);
                        if (ca.exhaust_director) {
                            player.director_exhausted = true;
                        }
                        const ctx = eff.AbilityContext{
                            .controller = active,
                            .targets = action.targets[0..action.targets_len],
                            .optional_cost_uid = if (action.has_optional_cost) action.optional_cost_uid else null,
                        };
                        eff.resolveAbility(next, ca, &ctx, false);
                    }
                    if (next.phase == .action) {
                        advanceActionTurn(next);
                    }
                },
                .deploy_director => {
                    const dir = &cd.CARDS[player.director_card_num_id];
                    player.director_in_command = false;
                    player.director_exhausted = false;
                    player.director_deploy_count += 1;
                    const uid = next.next_uid;
                    next.next_uid += 1;
                    const dir_unit = st.makeUnitInstance(uid, player.director_card_num_id, next.round, false);
                    player.pushUnit(dir.arena, dir_unit);
                    advanceActionTurn(next);
                },
                .claim_priority => {
                    next.priority_claimed_by = active;
                    next.passed_consecutively = 0;
                    next.active_player = 1 - active;
                },
                .pass => {
                    if (next.priority_claimed_by != null) {
                        enterRegroup(next);
                    } else {
                        next.passed_consecutively += 1;
                        if (next.passed_consecutively >= 2) {
                            enterRegroup(next);
                        } else {
                            next.active_player = 1 - active;
                        }
                    }
                },
                else => {},
            }
        },
        .game_over => return,
    }

    next.ply += 1;
}

/// Pure copy-and-step (~1.5 KB stack memcpy, zero heap allocations).
pub inline fn step(state: *const t.GameState, action: t.GameAction) t.GameState {
    var next = state.*;
    stepInPlace(&next, action);
    return next;
}
