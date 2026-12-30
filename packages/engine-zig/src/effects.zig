const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const st = @import("state.zig");

pub const VirtualSelf = struct {
    unit: t.UnitInstance,
    arena: t.Arena,
};

pub const AbilityContext = struct {
    controller: t.PlayerId,
    source_unit_uid: ?u16 = null,
    source_arena: ?t.Arena = null,
    defender: ?t.AttackDefender = null,
    targets: []const t.TargetRef = &.{},
    optional_cost_uid: ?u16 = null,
    optional_cost_paid: bool = false,
    has_take_optional: bool = false,
    take_optional: bool = false,
    virtual_self: ?VirtualSelf = null,
};

pub const AbilityBinding = struct {
    targets: [t.MAX_TARGETS]t.TargetRef = undefined,
    targets_len: u8 = 0,
    has_optional_cost: bool = false,
    optional_cost_uid: u16 = 0,
    has_take_optional: bool = false,
    take_optional: bool = false,
};

pub const MAX_BINDINGS = 128;

pub const BindingList = struct {
    items: [MAX_BINDINGS]AbilityBinding = undefined,
    len: usize = 0,

    pub inline fn append(self: *BindingList, b: AbilityBinding) void {
        if (self.len < MAX_BINDINGS) {
            self.items[self.len] = b;
            self.len += 1;
        }
    }

    pub inline fn slice(self: *const BindingList) []const AbilityBinding {
        return self.items[0..self.len];
    }
};

const CandidateUnit = struct {
    unit: t.UnitInstance,
    owner: t.PlayerId,
    arena: t.Arena,
};

const CandidateList = struct {
    items: [26]CandidateUnit = undefined,
    len: usize = 0,

    inline fn append(self: *CandidateList, c: CandidateUnit) void {
        if (self.len < self.items.len) {
            self.items[self.len] = c;
            self.len += 1;
        }
    }
};

const BoundSlotInfo = struct {
    active: bool = false,
    ref: t.TargetRef = .{},
    arena: ?t.Arena = null,
};

const MAX_SLOTS = 4;

pub fn drawCards(state: *t.GameState, player_id: t.PlayerId, count: usize) void {
    const player = &state.players[player_id];
    var i: usize = 0;
    while (i < count) : (i += 1) {
        if (player.deck_len > 0) {
            player.pushHand(player.popDeck());
        } else {
            player.colony_damage += cd.RULES_FLAGS.fatigue_damage;
        }
    }
}

pub fn evaluateCondition(
    state: *const t.GameState,
    cond: t.ConditionAST,
    ctx: *const AbilityContext,
) bool {
    const player = &state.players[ctx.controller];
    switch (cond.op) {
        .played_card_this_round => {
            if (cond.arena) |ar| {
                if (ar == .orbital) return player.played_orbital_this_round;
                return false;
            }
            if (cond.card_type == .event) return player.played_event_this_round;
            if (cond.arena == null and cond.card_type == .none) {
                return player.played_orbital_this_round or player.played_event_this_round;
            }
            return false;
        },
        .controls_unit => {
            const checkSlice = struct {
                fn run(units: []const t.UnitInstance, c: t.ConditionAST, src_uid: ?u16) bool {
                    for (units) |*u| {
                        if (c.exclude_self and src_uid != null and u.uid == src_uid.?) continue;
                        if (c.keyword) |kw| {
                            if (kw == .shielded) {
                                if (!u.has_shield and !st.unitHasKeyword(u, .shielded)) continue;
                            } else {
                                if (!st.unitHasKeyword(u, kw)) continue;
                            }
                        }
                        return true;
                    }
                    return false;
                }
            };

            if (cond.arena) |ar| {
                if (ar == .surface) {
                    if (checkSlice.run(player.surface[0..player.surface_len], cond, ctx.source_unit_uid)) return true;
                    if (ctx.virtual_self) |vs| {
                        if (vs.arena == .surface) {
                            const arr = [_]t.UnitInstance{vs.unit};
                            if (checkSlice.run(&arr, cond, ctx.source_unit_uid)) return true;
                        }
                    }
                    return false;
                } else {
                    if (checkSlice.run(player.orbital[0..player.orbital_len], cond, ctx.source_unit_uid)) return true;
                    if (ctx.virtual_self) |vs| {
                        if (vs.arena == .orbital) {
                            const arr = [_]t.UnitInstance{vs.unit};
                            if (checkSlice.run(&arr, cond, ctx.source_unit_uid)) return true;
                        }
                    }
                    return false;
                }
            }
            if (checkSlice.run(player.surface[0..player.surface_len], cond, ctx.source_unit_uid)) return true;
            if (checkSlice.run(player.orbital[0..player.orbital_len], cond, ctx.source_unit_uid)) return true;
            if (ctx.virtual_self) |vs| {
                const arr = [_]t.UnitInstance{vs.unit};
                if (checkSlice.run(&arr, cond, ctx.source_unit_uid)) return true;
            }
            return false;
        },
        .controls_both_arenas => {
            const has_surface = player.surface_len > 0 or (ctx.virtual_self != null and ctx.virtual_self.?.arena == .surface);
            const has_orbital = player.orbital_len > 0 or (ctx.virtual_self != null and ctx.virtual_self.?.arena == .orbital);
            return has_surface and has_orbital;
        },
        .enemy_unit_damaged_this_round => {
            return state.enemy_unit_damaged_this_round[ctx.controller];
        },
        .min_resources => {
            return player.total_resources >= cond.count;
        },
        .defender_is_colony => {
            return ctx.defender != null and ctx.defender.?.kind == .colony;
        },
        .defender_is_exhausted => {
            if (ctx.defender == null or ctx.defender.?.kind != .unit) return false;
            const found = st.findUnitByUidConst(state, ctx.defender.?.uid);
            return found != null and found.?.unit.exhausted;
        },
        .optional_cost_paid => {
            return ctx.optional_cost_paid;
        },
    }
}

fn appendAllUnitsForPlayer(
    out: *CandidateList,
    state: *const t.GameState,
    player_id: t.PlayerId,
    virtual_self: ?VirtualSelf,
    controller: t.PlayerId,
) void {
    const p = &state.players[player_id];
    var i: usize = 0;
    while (i < p.surface_len) : (i += 1) {
        out.append(.{ .unit = p.surface[i], .owner = player_id, .arena = .surface });
    }
    if (virtual_self) |vs| {
        if (player_id == controller and vs.arena == .surface) {
            out.append(.{ .unit = vs.unit, .owner = player_id, .arena = .surface });
        }
    }
    i = 0;
    while (i < p.orbital_len) : (i += 1) {
        out.append(.{ .unit = p.orbital[i], .owner = player_id, .arena = .orbital });
    }
    if (virtual_self) |vs| {
        if (player_id == controller and vs.arena == .orbital) {
            out.append(.{ .unit = vs.unit, .owner = player_id, .arena = .orbital });
        }
    }
}

fn matchesUnitFilter(
    cand: *const CandidateUnit,
    has_filter: bool,
    filter: *const t.UnitTargetFilter,
    ctx: *const AbilityContext,
    bound_slots: *const [MAX_SLOTS]BoundSlotInfo,
    optional_cost_arena: ?t.Arena,
) bool {
    if (!has_filter) return true;
    const u = &cand.unit;

    if (filter.arena) |ar| {
        if (cand.arena != ar) return false;
    }
    if (filter.same_arena_as_self) {
        if (ctx.source_arena) |sa| {
            if (cand.arena != sa) return false;
        }
    }
    if (filter.same_arena_as_slot) |slot_idx| {
        const ref_arena: ?t.Arena = if (slot_idx < MAX_SLOTS and bound_slots[slot_idx].active and bound_slots[slot_idx].arena != null)
            bound_slots[slot_idx].arena
        else
            optional_cost_arena;
        if (ref_arena) |ra| {
            if (cand.arena != ra) return false;
        }
    }
    if (filter.distinct_from_slot) |slot_idx| {
        if (slot_idx < MAX_SLOTS and bound_slots[slot_idx].active and bound_slots[slot_idx].ref.kind == .unit) {
            if (bound_slots[slot_idx].ref.uid == u.uid) return false;
        }
    }
    if (filter.exclude_self) {
        if (ctx.source_unit_uid) |suid| {
            if (u.uid == suid) return false;
        }
    }
    if (filter.exclude_director) {
        if (cd.CARDS[u.card_num_id].card_type == .director) return false;
    }
    if (filter.max_cost) |mc| {
        if (st.getUnitPrintedCost(u) > mc) return false;
    }
    if (filter.max_remaining_hp) |mhp| {
        if (st.getUnitRemainingHp(u) > mhp) return false;
    }
    if (filter.damaged_only and u.damage <= 0) return false;
    if (filter.exhausted_only and !u.exhausted) return false;
    if (filter.ready_only and u.exhausted) return false;
    if (filter.keyword) |kw| {
        if (kw == .shielded) {
            if (!u.has_shield and !st.unitHasKeyword(u, .shielded)) return false;
        } else if (!st.unitHasKeyword(u, kw)) {
            return false;
        }
    }
    if (filter.is_drone and u.card_num_id != cd.DRONE_NUM_ID) return false;
    if (filter.is_drone_or_max_cost_1) {
        const is_drone = u.card_num_id == cd.DRONE_NUM_ID;
        const cost_le1 = st.getUnitPrintedCost(u) <= 1;
        if (!is_drone and !cost_le1) return false;
    }
    return true;
}

fn getOptionalCostCandidates(
    state: *const t.GameState,
    opt_cost: *const t.OptionalCostSpec,
    ctx: *const AbilityContext,
) CandidateList {
    var friendly = CandidateList{};
    appendAllUnitsForPlayer(&friendly, state, ctx.controller, ctx.virtual_self, ctx.controller);

    const empty_slots = [_]BoundSlotInfo{.{}} ** MAX_SLOTS;
    var out = CandidateList{};
    var i: usize = 0;
    while (i < friendly.len) : (i += 1) {
        const cand = &friendly.items[i];
        if (opt_cost.kind == .exhaust_friendly_unit and cand.unit.exhausted) continue;
        if (opt_cost.kind == .bounce_friendly_unit and cd.CARDS[cand.unit.card_num_id].card_type == .director) continue;
        if (!matchesUnitFilter(cand, opt_cost.has_filter, &opt_cost.filter, ctx, &empty_slots, null)) continue;
        out.append(cand.*);
    }
    return out;
}

const SlotCandidate = struct {
    ref: t.TargetRef,
    arena: ?t.Arena = null,
    uid: ?u16 = null,
};

const SlotCandidateList = struct {
    items: [28]SlotCandidate = undefined,
    len: usize = 0,

    inline fn append(self: *SlotCandidateList, c: SlotCandidate) void {
        if (self.len < self.items.len) {
            self.items[self.len] = c;
            self.len += 1;
        }
    }
};

fn getSlotCandidates(
    state: *const t.GameState,
    spec: *const t.TargetSlotSpec,
    ctx: *const AbilityContext,
    bound_slots: *const [MAX_SLOTS]BoundSlotInfo,
    optional_cost_arena: ?t.Arena,
    excluded_uid: ?u16,
) SlotCandidateList {
    const opp_id: t.PlayerId = 1 - ctx.controller;
    var out = SlotCandidateList{};

    const addUnits = struct {
        fn run(
            dst: *SlotCandidateList,
            units: *const CandidateList,
            sp: *const t.TargetSlotSpec,
            c: *const AbilityContext,
            bs: *const [MAX_SLOTS]BoundSlotInfo,
            oca: ?t.Arena,
            ex_uid: ?u16,
        ) void {
            var i: usize = 0;
            while (i < units.len) : (i += 1) {
                const cand = &units.items[i];
                if (ex_uid != null and cand.unit.uid == ex_uid.?) continue;
                if (!matchesUnitFilter(cand, sp.has_filter, &sp.filter, c, bs, oca)) continue;
                dst.append(.{
                    .ref = .{ .kind = .unit, .uid = cand.unit.uid },
                    .arena = cand.arena,
                    .uid = cand.unit.uid,
                });
            }
        }
    };

    switch (spec.scope) {
        .friendly_unit => {
            var units = CandidateList{};
            appendAllUnitsForPlayer(&units, state, ctx.controller, ctx.virtual_self, ctx.controller);
            addUnits.run(&out, &units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
        },
        .enemy_unit => {
            var units = CandidateList{};
            appendAllUnitsForPlayer(&units, state, opp_id, null, ctx.controller);
            addUnits.run(&out, &units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
        },
        .any_unit => {
            var my_units = CandidateList{};
            appendAllUnitsForPlayer(&my_units, state, ctx.controller, ctx.virtual_self, ctx.controller);
            addUnits.run(&out, &my_units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
            var opp_units = CandidateList{};
            appendAllUnitsForPlayer(&opp_units, state, opp_id, null, ctx.controller);
            addUnits.run(&out, &opp_units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
        },
        .any_unit_or_friendly_colony => {
            out.append(.{ .ref = .{ .kind = .colony, .player = ctx.controller } });
            var my_units = CandidateList{};
            appendAllUnitsForPlayer(&my_units, state, ctx.controller, ctx.virtual_self, ctx.controller);
            addUnits.run(&out, &my_units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
            var opp_units = CandidateList{};
            appendAllUnitsForPlayer(&opp_units, state, opp_id, null, ctx.controller);
            addUnits.run(&out, &opp_units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
        },
        .enemy_unit_or_resource => {
            var units = CandidateList{};
            appendAllUnitsForPlayer(&units, state, opp_id, null, ctx.controller);
            addUnits.run(&out, &units, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);
            if (state.players[opp_id].ready_resources > 0) {
                out.append(.{ .ref = .{ .kind = .enemy_resource } });
            }
        },
    }

    return out;
}

const TargetCombo = struct {
    targets: [t.MAX_TARGETS]t.TargetRef = undefined,
    len: u8 = 0,
};

const TargetComboList = struct {
    items: [MAX_BINDINGS]TargetCombo = undefined,
    len: usize = 0,

    inline fn append(self: *TargetComboList, tc: TargetCombo) void {
        if (self.len < self.items.len) {
            self.items[self.len] = tc;
            self.len += 1;
        }
    }
};

fn enumerateSlotCombinations(
    state: *const t.GameState,
    slots: []const t.TargetSlotSpec,
    slot_idx: usize,
    ctx: *const AbilityContext,
    bound_slots: *[MAX_SLOTS]BoundSlotInfo,
    acc: *TargetCombo,
    optional_cost_arena: ?t.Arena,
    excluded_uid: ?u16,
    strict_requirement: bool,
    out: *TargetComboList,
) void {
    if (slot_idx >= slots.len) {
        out.append(acc.*);
        return;
    }

    const spec = &slots[slot_idx];
    const min_count: usize = spec.min_count;
    const max_count: usize = spec.max_count;
    const candidates = getSlotCandidates(state, spec, ctx, bound_slots, optional_cost_arena, excluded_uid);

    if (candidates.len < min_count) {
        if (strict_requirement) return;
        enumerateSlotCombinations(state, slots, slot_idx + 1, ctx, bound_slots, acc, optional_cost_arena, excluded_uid, strict_requirement, out);
        return;
    }

    const upper = @min(max_count, candidates.len);

    if (min_count == 0) {
        enumerateSlotCombinations(state, slots, slot_idx + 1, ctx, bound_slots, acc, optional_cost_arena, excluded_uid, strict_requirement, out);
    }

    if (upper >= 1 and min_count <= 1) {
        var i: usize = 0;
        while (i < candidates.len) : (i += 1) {
            const c = candidates.items[i];
            if (spec.slot < MAX_SLOTS) {
                bound_slots[spec.slot] = .{ .active = true, .ref = c.ref, .arena = c.arena };
            }
            acc.targets[acc.len] = c.ref;
            acc.len += 1;
            enumerateSlotCombinations(state, slots, slot_idx + 1, ctx, bound_slots, acc, optional_cost_arena, excluded_uid, strict_requirement, out);
            acc.len -= 1;
            if (spec.slot < MAX_SLOTS) {
                bound_slots[spec.slot].active = false;
            }
        }
    }

    if (upper >= 2) {
        var i: usize = 0;
        while (i < candidates.len) : (i += 1) {
            const a = candidates.items[i];
            var j: usize = i + 1;
            while (j < candidates.len) : (j += 1) {
                const b = candidates.items[j];
                if (spec.has_filter and spec.filter.same_arena_group and a.arena != b.arena) continue;
                var first = a;
                var second = b;
                if (a.uid != null and b.uid != null and a.uid.? > b.uid.?) {
                    first = b;
                    second = a;
                }
                if (spec.slot < MAX_SLOTS) {
                    bound_slots[spec.slot] = .{ .active = true, .ref = first.ref, .arena = first.arena };
                }
                acc.targets[acc.len] = first.ref;
                acc.targets[acc.len + 1] = second.ref;
                acc.len += 2;
                enumerateSlotCombinations(state, slots, slot_idx + 1, ctx, bound_slots, acc, optional_cost_arena, excluded_uid, strict_requirement, out);
                acc.len -= 2;
                if (spec.slot < MAX_SLOTS) {
                    bound_slots[spec.slot].active = false;
                }
            }
        }
    }
}

pub fn enumerateAbilityBindings(
    state: *const t.GameState,
    ability: *const t.AbilitySpec,
    ctx: *const AbilityContext,
    strict_requirement: bool,
) BindingList {
    var results: BindingList = undefined;
    enumerateAbilityBindingsInto(state, ability, ctx, strict_requirement, &results);
    return results;
}

pub fn enumerateAbilityBindingsInto(
    state: *const t.GameState,
    ability: *const t.AbilitySpec,
    ctx: *const AbilityContext,
    strict_requirement: bool,
    results: *BindingList,
) void {
    results.len = 0;

    if (ability.has_condition and ability.condition.op != .optional_cost_paid) {
        if (!evaluateCondition(state, ability.condition, ctx)) {
            if (!strict_requirement) {
                results.append(.{});
            }
            return;
        }
    }

    const slots = ability.target_slots;

    if (ability.has_optional_cost) {
        const opt_cost = &ability.optional_cost;
        const cost_cands = getOptionalCostCandidates(state, opt_cost, ctx);
        const cost_is_optional = !strict_requirement or ability.optional;

        if (cost_is_optional) {
            results.append(.{
                .has_take_optional = true,
                .take_optional = false,
            });
        }

        const leaves_play = opt_cost.kind == .defeat_friendly_unit or opt_cost.kind == .bounce_friendly_unit;

        var i: usize = 0;
        while (i < cost_cands.len) : (i += 1) {
            const cand = &cost_cands.items[i];
            var combos: TargetComboList = undefined;
            combos.len = 0;
            if (slots.len == 0) {
                combos.append(.{});
            } else {
                var bound_slots = [_]BoundSlotInfo{.{}} ** MAX_SLOTS;
                var acc = TargetCombo{};
                enumerateSlotCombinations(
                    state,
                    slots,
                    0,
                    ctx,
                    &bound_slots,
                    &acc,
                    cand.arena,
                    if (leaves_play) cand.unit.uid else null,
                    strict_requirement,
                    &combos,
                );
            }
            var ti: usize = 0;
            while (ti < combos.len) : (ti += 1) {
                var b = AbilityBinding{
                    .targets = combos.items[ti].targets,
                    .targets_len = combos.items[ti].len,
                    .has_optional_cost = true,
                    .optional_cost_uid = cand.unit.uid,
                };
                if (cost_is_optional) {
                    b.has_take_optional = true;
                    b.take_optional = true;
                }
                results.append(b);
            }
        }
        return;
    }

    var combos: TargetComboList = undefined;
    combos.len = 0;
    if (slots.len == 0) {
        combos.append(.{});
    } else {
        var bound_slots = [_]BoundSlotInfo{.{}} ** MAX_SLOTS;
        var acc = TargetCombo{};
        enumerateSlotCombinations(state, slots, 0, ctx, &bound_slots, &acc, null, null, strict_requirement, &combos);
    }

    if (ability.optional) {
        results.append(.{
            .has_take_optional = true,
            .take_optional = false,
        });
    }
    var i: usize = 0;
    while (i < combos.len) : (i += 1) {
        var b = AbilityBinding{
            .targets = combos.items[i].targets,
            .targets_len = combos.items[i].len,
        };
        if (ability.optional) {
            b.has_take_optional = true;
            b.take_optional = true;
        }
        results.append(b);
    }
}

fn refMatchesScope(
    state: *const t.GameState,
    ref: t.TargetRef,
    spec: *const t.TargetSlotSpec,
    controller: t.PlayerId,
) bool {
    const opp_id: t.PlayerId = 1 - controller;
    if (ref.kind == .colony) {
        return spec.scope == .any_unit_or_friendly_colony and ref.player == controller;
    }
    if (ref.kind == .enemy_resource) {
        return spec.scope == .enemy_unit_or_resource;
    }
    const found = st.findUnitByUidConst(state, ref.uid);
    if (found == null) return false;
    return switch (spec.scope) {
        .friendly_unit => found.?.player_id == controller,
        .enemy_unit, .enemy_unit_or_resource => found.?.player_id == opp_id,
        .any_unit, .any_unit_or_friendly_colony => true,
    };
}

const SlotTargets = struct {
    items: [t.MAX_TARGETS]t.TargetRef = undefined,
    len: u8 = 0,
};

fn mapTargetsToSlots(
    state: *const t.GameState,
    target_slots: []const t.TargetSlotSpec,
    targets: []const t.TargetRef,
    controller: t.PlayerId,
) [MAX_SLOTS]SlotTargets {
    var map = [_]SlotTargets{.{}} ** MAX_SLOTS;
    if (target_slots.len == 0 or targets.len == 0) return map;

    if (target_slots.len == 1) {
        const s = target_slots[0].slot;
        if (s < MAX_SLOTS) {
            const n = @min(targets.len, t.MAX_TARGETS);
            @memcpy(map[s].items[0..n], targets[0..n]);
            map[s].len = @intCast(n);
        }
        return map;
    }

    if (targets.len == target_slots.len) {
        for (target_slots, 0..) |spec, i| {
            if (spec.slot < MAX_SLOTS) {
                map[spec.slot].items[0] = targets[i];
                map[spec.slot].len = 1;
            }
        }
        return map;
    }

    var t_idx: usize = 0;
    for (target_slots) |*spec| {
        if (t_idx >= targets.len) break;
        const ref = targets[t_idx];
        if (refMatchesScope(state, ref, spec, controller)) {
            if (spec.slot < MAX_SLOTS) {
                map[spec.slot].items[0] = ref;
                map[spec.slot].len = 1;
            }
            t_idx += 1;
        }
    }
    return map;
}

const ResolvedTargets = struct {
    items: [24]t.TargetRef = undefined,
    len: usize = 0,

    inline fn append(self: *ResolvedTargets, ref: t.TargetRef) void {
        if (self.len < self.items.len) {
            self.items[self.len] = ref;
            self.len += 1;
        }
    }
};

fn resolveEffectTargets(
    state: *const t.GameState,
    target: t.EffectTarget,
    slot_map: *const [MAX_SLOTS]SlotTargets,
    ctx: *const AbilityContext,
) ResolvedTargets {
    const opp_id: t.PlayerId = 1 - ctx.controller;
    var out = ResolvedTargets{};

    switch (target.kind) {
        .slot => {
            if (target.slot < MAX_SLOTS) {
                const sl = &slot_map[target.slot];
                var i: usize = 0;
                while (i < sl.len) : (i += 1) {
                    out.append(sl.items[i]);
                }
            }
        },
        .self => {
            if (ctx.source_unit_uid) |uid| {
                out.append(.{ .kind = .unit, .uid = uid });
            }
        },
        .friendly_colony => {
            out.append(.{ .kind = .colony, .player = ctx.controller });
        },
        .enemy_colony => {
            out.append(.{ .kind = .colony, .player = opp_id });
        },
        .all_units => {
            const players_order = [2]t.PlayerId{ ctx.controller, opp_id };
            for (players_order) |pid| {
                const p = &state.players[pid];
                if (target.arena == null or target.arena.? == .surface) {
                    var i: usize = 0;
                    while (i < p.surface_len) : (i += 1) {
                        const u = &p.surface[i];
                        if (target.exclude_self and ctx.source_unit_uid != null and u.uid == ctx.source_unit_uid.?) continue;
                        out.append(.{ .kind = .unit, .uid = u.uid });
                    }
                }
                if (target.arena == null or target.arena.? == .orbital) {
                    var i: usize = 0;
                    while (i < p.orbital_len) : (i += 1) {
                        const u = &p.orbital[i];
                        if (target.exclude_self and ctx.source_unit_uid != null and u.uid == ctx.source_unit_uid.?) continue;
                        out.append(.{ .kind = .unit, .uid = u.uid });
                    }
                }
            }
        },
        .all_friendly_units => {
            const p = &state.players[ctx.controller];
            if (target.arena == null or target.arena.? == .surface) {
                var i: usize = 0;
                while (i < p.surface_len) : (i += 1) {
                    const u = &p.surface[i];
                    if (target.exclude_self and ctx.source_unit_uid != null and u.uid == ctx.source_unit_uid.?) continue;
                    out.append(.{ .kind = .unit, .uid = u.uid });
                }
            }
            if (target.arena == null or target.arena.? == .orbital) {
                var i: usize = 0;
                while (i < p.orbital_len) : (i += 1) {
                    const u = &p.orbital[i];
                    if (target.exclude_self and ctx.source_unit_uid != null and u.uid == ctx.source_unit_uid.?) continue;
                    out.append(.{ .kind = .unit, .uid = u.uid });
                }
            }
        },
        .all_enemy_units => {
            const p = &state.players[opp_id];
            if (target.arena == null or target.arena.? == .surface) {
                var i: usize = 0;
                while (i < p.surface_len) : (i += 1) {
                    out.append(.{ .kind = .unit, .uid = p.surface[i].uid });
                }
            }
            if (target.arena == null or target.arena.? == .orbital) {
                var i: usize = 0;
                while (i < p.orbital_len) : (i += 1) {
                    out.append(.{ .kind = .unit, .uid = p.orbital[i].uid });
                }
            }
        },
    }
    return out;
}

fn bounceUnitByUid(state: *t.GameState, uid: u16, cost_discount: u8) bool {
    const found = st.findUnitByUid(state, uid) orelse return false;
    const card = &cd.CARDS[found.unit.card_num_id];
    if (card.card_type == .director) return false;

    const owner = &state.players[found.player_id];
    const removed = owner.removeUnitAt(found.arena, found.index);

    if (card.card_type == .token) return true;

    owner.pushHand(removed.card_num_id);
    if (cost_discount > 0) {
        owner.next_play_discount = .{
            .active = true,
            .card_num_id = removed.card_num_id,
            .amount = cost_discount,
        };
    }
    return true;
}

const DefeatedEntry = struct {
    owner: t.PlayerId,
    arena: t.Arena,
    unit: t.UnitInstance,
};

pub fn defeatSweep(state: *t.GameState, explicit_uids: []const u16) void {
    var explicit_buf: [24]u16 = undefined;
    var explicit_len: usize = @min(explicit_uids.len, explicit_buf.len);
    if (explicit_len > 0) {
        @memcpy(explicit_buf[0..explicit_len], explicit_uids[0..explicit_len]);
    }

    var pass: usize = 0;
    while (pass < 64) : (pass += 1) {
        const order = [2]t.PlayerId{ state.active_player, 1 - state.active_player };
        var batch: [24]DefeatedEntry = undefined;
        var batch_len: usize = 0;

        for (order) |pid| {
            const p = &state.players[pid];

            // Sweep SURFACE
            {
                var write_idx: u8 = 0;
                var i: u8 = 0;
                while (i < p.surface_len) : (i += 1) {
                    const u = p.surface[i];
                    var is_explicit = false;
                    for (explicit_buf[0..explicit_len]) |ex| {
                        if (ex == u.uid) {
                            is_explicit = true;
                            break;
                        }
                    }
                    const is_dead = is_explicit or u.damage >= st.getUnitMaxHp(&u);
                    if (is_dead) {
                        batch[batch_len] = .{ .owner = pid, .arena = .surface, .unit = u };
                        batch_len += 1;
                    } else {
                        p.surface[write_idx] = u;
                        write_idx += 1;
                    }
                }
                p.surface_len = write_idx;
            }

            // Sweep ORBITAL
            {
                var write_idx: u8 = 0;
                var i: u8 = 0;
                while (i < p.orbital_len) : (i += 1) {
                    const u = p.orbital[i];
                    var is_explicit = false;
                    for (explicit_buf[0..explicit_len]) |ex| {
                        if (ex == u.uid) {
                            is_explicit = true;
                            break;
                        }
                    }
                    const is_dead = is_explicit or u.damage >= st.getUnitMaxHp(&u);
                    if (is_dead) {
                        batch[batch_len] = .{ .owner = pid, .arena = .orbital, .unit = u };
                        batch_len += 1;
                    } else {
                        p.orbital[write_idx] = u;
                        write_idx += 1;
                    }
                }
                p.orbital_len = write_idx;
            }
        }

        explicit_len = 0;
        if (batch_len == 0) break;

        for (batch[0..batch_len]) |entry| {
            const owner_state = &state.players[entry.owner];
            const card = &cd.CARDS[entry.unit.card_num_id];
            if (card.card_type == .director) {
                owner_state.director_in_command = true;
                owner_state.director_exhausted = true;
                if (owner_state.director_deploy_count == 0) {
                    owner_state.director_deploy_count = 1;
                }
            } else if (card.card_type == .unit) {
                owner_state.pushDiscard(entry.unit.card_num_id);
            }
        }

        for (batch[0..batch_len]) |entry| {
            const card = &cd.CARDS[entry.unit.card_num_id];
            if (card.card_type == .unit) {
                if (card.trigger) |*trig| {
                    if (trig.timing == .on_defeat) {
                        const ctx = AbilityContext{
                            .controller = entry.owner,
                            .source_unit_uid = entry.unit.uid,
                            .source_arena = entry.arena,
                        };
                        resolveAbility(state, trig, &ctx, true);
                    }
                }
            }
        }
    }

    _ = st.checkTerminal(state);
}

pub fn resolveEffect(
    state: *t.GameState,
    effect: *const t.AtomicEffectAST,
    ctx: *const AbilityContext,
    slot_map: *const [MAX_SLOTS]SlotTargets,
) void {
    if (effect.has_condition and !evaluateCondition(state, effect.condition, ctx)) {
        return;
    }

    const opp_id: t.PlayerId = 1 - ctx.controller;

    switch (effect.op) {
        .deal_damage => {
            var base_amount: i16 = undefined;
            if (effect.amount_is_source_atk) {
                var src_uid = ctx.source_unit_uid;
                if (effect.source_slot) |ss| {
                    if (ss < MAX_SLOTS and slot_map[ss].len > 0 and slot_map[ss].items[0].kind == .unit) {
                        src_uid = slot_map[ss].items[0].uid;
                    }
                }
                if (src_uid) |su| {
                    if (st.findUnitByUidConst(state, su)) |f| {
                        base_amount = st.getUnitAtk(f.unit, false);
                    } else {
                        base_amount = 0;
                    }
                } else {
                    base_amount = 0;
                }
            } else {
                base_amount = effect.amount;
            }

            if (effect.has_conditional_amount and evaluateCondition(state, effect.conditional_amount_cond, ctx)) {
                base_amount = effect.conditional_amount_val;
            }

            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind == .colony) {
                    if (base_amount > 0) {
                        state.players[ref.player].colony_damage += base_amount;
                    }
                } else if (ref.kind == .unit) {
                    const found = st.findUnitByUid(state, ref.uid) orelse continue;
                    var dmg = base_amount;
                    if (effect.arena_bonus_arena) |aba| {
                        if (found.arena == aba) dmg += effect.arena_bonus_amount;
                    }
                    if (dmg > 0) {
                        if (found.unit.has_shield) {
                            found.unit.has_shield = false;
                        } else {
                            found.unit.damage += dmg;
                            const attacker_side: t.PlayerId = 1 - found.player_id;
                            state.enemy_unit_damaged_this_round[attacker_side] = true;
                        }
                    }
                }
            }
        },
        .heal_damage => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind == .colony) {
                    const amt = effect.colony_amount orelse effect.amount;
                    const p = &state.players[ref.player];
                    p.colony_damage = @max(0, p.colony_damage - amt);
                } else if (ref.kind == .unit) {
                    const found = st.findUnitByUid(state, ref.uid) orelse continue;
                    found.unit.damage = @max(0, found.unit.damage - effect.amount);
                }
            }
        },
        .defeat_unit => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            var uids: [24]u16 = undefined;
            var uids_len: usize = 0;
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind == .unit) {
                    uids[uids_len] = ref.uid;
                    uids_len += 1;
                }
            }
            if (uids_len > 0) {
                defeatSweep(state, uids[0..uids_len]);
            }
        },
        .modify_temp_stats => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind != .unit) continue;
                const found = st.findUnitByUid(state, ref.uid) orelse continue;
                found.unit.temp_atk_mod += effect.atk_delta;
                found.unit.temp_hp_mod += effect.hp_delta;
            }
        },
        .grant_temp_keyword => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind != .unit) continue;
                const found = st.findUnitByUid(state, ref.uid) orelse continue;
                if (effect.temp_keyword == .overwhelm) {
                    found.unit.temp_keywords_mask |= t.KEYWORD_OVERWHELM;
                } else if (effect.temp_keyword == .armor_1) {
                    found.unit.temp_armor_mod += 1;
                }
            }
        },
        .add_counters => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind != .unit) continue;
                const found = st.findUnitByUid(state, ref.uid) orelse continue;
                found.unit.plus_one_counters += @as(i16, effect.count);
            }
        },
        .grant_shield => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind != .unit) continue;
                const found = st.findUnitByUid(state, ref.uid) orelse continue;
                found.unit.has_shield = true;
            }
        },
        .create_tokens => {
            const is_drone = effect.token == .drone;
            const token_num_id = if (is_drone) cd.DRONE_NUM_ID else cd.MICROSAT_NUM_ID;
            const p = &state.players[ctx.controller];
            const arena: t.Arena = if (is_drone) .surface else .orbital;
            const cur_len: usize = if (is_drone) p.surface_len else p.orbital_len;
            const max_u: usize = cd.RULES_FLAGS.max_arena_units;
            const free_slots = if (max_u > cur_len) max_u - cur_len else 0;
            const count = @min(@as(usize, effect.count), free_slots);
            var i: usize = 0;
            while (i < count) : (i += 1) {
                const uid = state.next_uid;
                state.next_uid += 1;
                p.pushUnit(arena, st.makeUnitInstance(uid, token_num_id, state.round, true));
            }
        },
        .ramp_top_deck => {
            const p = &state.players[ctx.controller];
            if (p.deck_len > 0) {
                const card_num_id = p.popDeck();
                p.pushResourced(card_num_id);
                p.total_resources += 1;
            }
        },
        .ready_resources => {
            const p = &state.players[ctx.controller];
            p.ready_resources = @min(p.total_resources, p.ready_resources + effect.count);
        },
        .exhaust_enemy_res => {
            const opp = &state.players[opp_id];
            opp.ready_resources = if (opp.ready_resources > effect.count) opp.ready_resources - effect.count else 0;
        },
        .exhaust_units => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind == .enemy_resource) {
                    const opp = &state.players[opp_id];
                    if (opp.ready_resources > 0) opp.ready_resources -= 1;
                } else if (ref.kind == .unit) {
                    const found = st.findUnitByUid(state, ref.uid) orelse continue;
                    found.unit.exhausted = true;
                }
            }
        },
        .bounce_unit => {
            const targets = resolveEffectTargets(state, effect.target, slot_map, ctx);
            for (targets.items[0..targets.len]) |ref| {
                if (ref.kind != .unit) continue;
                _ = bounceUnitByUid(state, ref.uid, effect.cost_discount_this_round);
            }
        },
        .draw_cards => {
            drawCards(state, ctx.controller, effect.count);
            if (effect.tax_opponent_events > 0) {
                state.players[opp_id].event_cost_tax_this_round += effect.tax_opponent_events;
            }
            if (st.checkTerminal(state)) return;
            if (effect.then_discard > 0) {
                const p = &state.players[ctx.controller];
                if (p.hand_len > 0) {
                    state.pending_discard_count = @min(effect.then_discard, p.hand_len);
                    state.return_phase_after_discard = .action;
                    state.phase = .pending_discard;
                    state.active_player = ctx.controller;
                }
            }
        },
    }
}

pub fn resolveAbility(
    state: *t.GameState,
    ability: *const t.AbilitySpec,
    ctx: *const AbilityContext,
    skip_final_sweep: bool,
) void {
    if (ability.has_condition and ability.condition.op != .optional_cost_paid) {
        if (!evaluateCondition(state, ability.condition, ctx)) return;
    }

    var optional_cost_paid = ctx.optional_cost_paid;

    if (ability.has_optional_cost) {
        const opt_cost = &ability.optional_cost;
        if (ctx.optional_cost_uid != null and !(ctx.has_take_optional and !ctx.take_optional)) {
            if (st.findUnitByUid(state, ctx.optional_cost_uid.?)) |found| {
                if (found.player_id == ctx.controller) {
                    switch (opt_cost.kind) {
                        .exhaust_friendly_unit => {
                            if (!found.unit.exhausted) {
                                found.unit.exhausted = true;
                                optional_cost_paid = true;
                            }
                        },
                        .defeat_friendly_unit => {
                            optional_cost_paid = true;
                            const uids = [_]u16{found.unit.uid};
                            defeatSweep(state, &uids);
                        },
                        .damage_friendly_unit => {
                            const amt = opt_cost.amount;
                            if (amt > 0) {
                                if (found.unit.has_shield) {
                                    found.unit.has_shield = false;
                                } else {
                                    found.unit.damage += amt;
                                    const opp: t.PlayerId = 1 - found.player_id;
                                    state.enemy_unit_damaged_this_round[opp] = true;
                                }
                            }
                            optional_cost_paid = true;
                            defeatSweep(state, &.{});
                        },
                        .bounce_friendly_unit => {
                            if (bounceUnitByUid(state, found.unit.uid, 0)) {
                                optional_cost_paid = true;
                            }
                        },
                    }
                }
            }
        }
        if (ability.has_condition and ability.condition.op == .optional_cost_paid and !optional_cost_paid) {
            return;
        }
        if (!optional_cost_paid and ability.optional) {
            return;
        }
    } else if (ability.optional and ctx.has_take_optional and !ctx.take_optional) {
        return;
    }

    if (state.phase == .game_over) return;

    var exec_ctx = ctx.*;
    exec_ctx.optional_cost_paid = optional_cost_paid;

    const slot_map = mapTargetsToSlots(state, ability.target_slots, ctx.targets, ctx.controller);

    for (ability.effects) |*eff| {
        resolveEffect(state, eff, &exec_ctx, &slot_map);
        if (state.phase == .game_over) return;
    }

    if (!skip_final_sweep) {
        defeatSweep(state, &.{});
    } else {
        _ = st.checkTerminal(state);
    }
}
