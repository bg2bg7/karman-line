const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const det = @import("determinize.zig");

pub const BallisticLockResult = struct {
    is_ballistic_lock: bool = false,
    first_action: ?t.GameAction = null,
    line_len: usize = 0,
    nodes_searched: u32 = 0,
    timed_out: bool = false,
};

pub const BLP_TT_BITS = 14;
pub const BLP_TT_SIZE = 1 << BLP_TT_BITS;
const BLP_TT_MASK = BLP_TT_SIZE - 1;

const BlpTtEntry = struct {
    hash: u64 = 0,
    gen: u32 = 0,
    refuted_plies: u8 = 0,
};

/// Reusable generation-stamped transposition table for exact `locked == false` caching.
/// Caching only refutations (`locked == false` at `plies_left`) is 100% sound and
/// preserves exact winning line discovery order.
pub const BlpTranspositionTable = struct {
    entries: [BLP_TT_SIZE]BlpTtEntry = [_]BlpTtEntry{.{}} ** BLP_TT_SIZE,
    gen: u32 = 0,

    pub fn nextGen(self: *BlpTranspositionTable) void {
        self.gen +%= 1;
        if (self.gen == 0) {
            @memset(&self.entries, .{});
            self.gen = 1;
        }
    }

    inline fn isRefuted(self: *const BlpTranspositionTable, hash: u64, plies_left: u8) bool {
        const e = &self.entries[hash & BLP_TT_MASK];
        return e.gen == self.gen and e.hash == hash and e.refuted_plies >= plies_left;
    }

    inline fn storeRefuted(self: *BlpTranspositionTable, hash: u64, plies_left: u8) void {
        const e = &self.entries[hash & BLP_TT_MASK];
        if (e.gen == self.gen and e.hash == hash) {
            if (plies_left > e.refuted_plies) e.refuted_plies = plies_left;
        } else {
            e.* = .{ .hash = hash, .gen = self.gen, .refuted_plies = plies_left };
        }
    }
};

inline fn hashMix(h: u64, val: u64) u64 {
    return (h ^ val) *% 0x100000001b3;
}

fn hashBlpState(
    state: *const t.GameState,
    attacker: t.PlayerId,
    defender_virtual_hand: u8,
    remaining_copies: *const [cd.NUM_CARDS]i32,
    interactive_ids: []const u16,
) u64 {
    var h: u64 = 0xcbf29ce484222325;
    h = hashMix(h, @intFromEnum(state.phase));
    h = hashMix(h, state.round);
    h = hashMix(h, state.active_player);
    h = hashMix(h, state.priority_player);
    h = hashMix(h, if (state.priority_claimed_by) |c| @as(u64, c) + 1 else 0);
    h = hashMix(h, state.passed_consecutively);
    h = hashMix(h, state.pending_discard_count);
    h = hashMix(h, if (state.pending_ambush_unit_uid) |u| u else 0);
    h = hashMix(h, (@as(u64, @intFromBool(state.enemy_unit_damaged_this_round[0])) << 1) | @intFromBool(state.enemy_unit_damaged_this_round[1]));
    h = hashMix(h, defender_virtual_hand);

    inline for (0..2) |pid| {
        const p = &state.players[pid];
        h = hashMix(h, @as(u64, @bitCast(@as(i64, p.colony_damage))));
        const flags: u64 = (@as(u64, @intFromBool(p.director_in_command))) |
            (@as(u64, @intFromBool(p.director_exhausted)) << 1) |
            (@as(u64, p.director_deploy_count) << 2) |
            (@as(u64, p.total_resources) << 4) |
            (@as(u64, p.ready_resources) << 12) |
            (@as(u64, p.capacitor) << 20) |
            (@as(u64, @intFromBool(p.has_delta_v_cell)) << 22) |
            (@as(u64, p.event_cost_tax_this_round) << 24) |
            (@as(u64, @intFromBool(p.played_orbital_this_round)) << 32) |
            (@as(u64, @intFromBool(p.played_event_this_round)) << 33);
        h = hashMix(h, flags);
        if (p.next_play_discount.active) {
            h = hashMix(h, (@as(u64, p.next_play_discount.card_num_id) << 8) | p.next_play_discount.amount);
        }
        if (pid == attacker) {
            h = hashMix(h, p.hand_len);
            for (p.hand[0..p.hand_len]) |cid| h = hashMix(h, cid);
        }
        h = hashMix(h, p.surface_len);
        for (p.surface[0..p.surface_len]) |*u| {
            h = hashMix(h, u.uid);
            h = hashMix(h, u.card_num_id);
            h = hashMix(h, @as(u64, @bitCast(@as(i64, u.damage))) ^ (@as(u64, @bitCast(@as(i64, u.plus_one_counters))) << 16));
            h = hashMix(h, @as(u64, @bitCast(@as(i64, u.temp_atk_mod))) ^ (@as(u64, @bitCast(@as(i64, u.temp_hp_mod))) << 16));
            h = hashMix(h, (@as(u64, u.temp_keywords_mask)) | (@as(u64, u.temp_armor_mod) << 8) | (@as(u64, @intFromBool(u.has_shield)) << 16) | (@as(u64, @intFromBool(u.exhausted)) << 17) | (@as(u64, u.entered_round) << 18));
        }
        h = hashMix(h, p.orbital_len);
        for (p.orbital[0..p.orbital_len]) |*u| {
            h = hashMix(h, u.uid);
            h = hashMix(h, u.card_num_id);
            h = hashMix(h, @as(u64, @bitCast(@as(i64, u.damage))) ^ (@as(u64, @bitCast(@as(i64, u.plus_one_counters))) << 16));
            h = hashMix(h, @as(u64, @bitCast(@as(i64, u.temp_atk_mod))) ^ (@as(u64, @bitCast(@as(i64, u.temp_hp_mod))) << 16));
            h = hashMix(h, (@as(u64, u.temp_keywords_mask)) | (@as(u64, u.temp_armor_mod) << 8) | (@as(u64, @intFromBool(u.has_shield)) << 16) | (@as(u64, @intFromBool(u.exhausted)) << 17) | (@as(u64, u.entered_round) << 18));
        }
    }

    if (defender_virtual_hand > 0) {
        for (interactive_ids) |cid| {
            const rem: u64 = @intCast(@max(0, remaining_copies[cid]));
            h = hashMix(h, (@as(u64, cid) << 4) | rem);
        }
    }
    return h;
}

const VirtualInteractivePool = struct {
    remaining_copies: [cd.NUM_CARDS]i32 = [_]i32{0} ** cd.NUM_CARDS,
    interactive_ids: [cd.NUM_CARDS]u16 = undefined,
    interactive_len: usize = 0,
};

fn buildVirtualInteractivePool(obs: *const det.PlayerObservation) VirtualInteractivePool {
    var pool = VirtualInteractivePool{};

    if (obs.opponent_decklist_len > 0) {
        for (obs.opponent_decklist[0..obs.opponent_decklist_len]) |id| {
            if (id < cd.NUM_CARDS) pool.remaining_copies[id] += 1;
        }
    } else {
        for (0..cd.NUM_CARDS) |id| {
            const ct = cd.CARDS[id].card_type;
            if (ct == .unit or ct == .event) pool.remaining_copies[id] = 3;
        }
    }

    const subtract = struct {
        inline fn run(rem: *[cd.NUM_CARDS]i32, id: u16) void {
            if (id < cd.NUM_CARDS and rem[id] > 0) rem[id] -= 1;
        }
    };

    for (obs.opponent.surface[0..obs.opponent.surface_len]) |*u| subtract.run(&pool.remaining_copies, u.card_num_id);
    for (obs.opponent.orbital[0..obs.opponent.orbital_len]) |*u| subtract.run(&pool.remaining_copies, u.card_num_id);
    for (obs.opponent.discard[0..obs.opponent.discard_len]) |id| subtract.run(&pool.remaining_copies, id);
    for (obs.opponent.resourced[0..obs.opponent.resourced_len]) |id| subtract.run(&pool.remaining_copies, id);

    for (0..cd.NUM_CARDS) |id| {
        if (pool.remaining_copies[id] <= 0) continue;
        if (cd.CARDS[id].is_interactive_disruptor) {
            pool.interactive_ids[pool.interactive_len] = @intCast(id);
            pool.interactive_len += 1;
        }
    }

    return pool;
}

fn attackerActionPriority(state: *const t.GameState, action: t.GameAction) i32 {
    return switch (action.action_type) {
        .attack => blk: {
            const active = &state.players[state.active_player];
            var score: i32 = if (action.defender.kind == .colony) 50 else 35;
            var found: ?*const t.UnitInstance = null;
            for (active.surface[0..active.surface_len]) |*u| {
                if (u.uid == action.attacker_uid) {
                    found = u;
                    break;
                }
            }
            if (found == null) {
                for (active.orbital[0..active.orbital_len]) |*u| {
                    if (u.uid == action.attacker_uid) {
                        found = u;
                        break;
                    }
                }
            }
            if (found) |u| {
                if (st.unitHasKeyword(u, .saboteur)) score += 18;
                if (st.unitHasKeyword(u, .overwhelm)) score += 12;
            }
            break :blk score;
        },
        .ambush_attack => 45,
        .play_card => blk: {
            const p = &state.players[state.active_player];
            if (action.idx0 < p.hand_len) {
                const card = &cd.CARDS[p.hand[action.idx0]];
                if (card.card_type == .event) break :blk 42;
                if (card.card_type == .unit and (card.keywords_mask & t.KEYWORD_AMBUSH) != 0) break :blk 40;
            }
            break :blk 28;
        },
        .deploy_director => 34,
        .activate_director => 30,
        .claim_priority => 22,
        .pass, .skip_ambush => 5,
        else => 0,
    };
}

fn defenderActionPriority(action: t.GameAction) i32 {
    return switch (action.action_type) {
        .play_card => 50,
        .ambush_attack => 45,
        .attack => if (action.defender.kind == .colony) 42 else 35,
        .activate_director => 30,
        .deploy_director => 25,
        .claim_priority => 20,
        .pass, .skip_ambush => 1,
        else => 0,
    };
}

const ProverContext = struct {
    attacker: t.PlayerId,
    defender: t.PlayerId,
    interactive_ids: []const u16,
    tt: *BlpTranspositionTable,
    deadline_ns: i128,
    check_deadline: bool,
    nodes_searched: u32 = 0,
    timed_out: bool = false,
};

const RegroupAdvance = struct {
    state: t.GameState,
    defender_virtual_hand: u8,
};

fn advanceThroughRegroup(
    state: *const t.GameState,
    defender_virtual_hand: u8,
    ctx: *const ProverContext,
) RegroupAdvance {
    var cur = state.*;
    var virt_hand = defender_virtual_hand;
    var guard: usize = 0;

    while ((cur.phase == .regroup_discard or cur.phase == .regroup_resource or cur.phase == .pending_discard) and guard < 16) : (guard += 1) {
        if (cur.phase == .regroup_resource) {
            eng.stepInPlace(&cur, .{ .action_type = .skip_resource });
            if (cur.phase == .action) {
                virt_hand = @min(cd.RULES_FLAGS.max_hand_size, virt_hand + 2);
                cur.players[ctx.defender].hand_len = 0;
            }
        } else {
            var legal: t.ActionList = undefined;
            eng.getLegalActionsInto(&cur, &legal);
            if (legal.len == 0) break;
            eng.stepInPlace(&cur, legal.items[0]);
        }
    }

    return .{ .state = cur, .defender_virtual_hand = virt_hand };
}

const SearchOutcome = struct {
    locked: bool = false,
    first_action: ?t.GameAction = null,
    line_len: usize = 0,
};

const AttackerSortCtx = struct {
    state: *const t.GameState,
};

fn cmpAttackerPriorityDesc(ctx: AttackerSortCtx, a: t.GameAction, b: t.GameAction) bool {
    return attackerActionPriority(ctx.state, a) > attackerActionPriority(ctx.state, b);
}

fn cmpDefenderPriorityDesc(_: void, a: t.GameAction, b: t.GameAction) bool {
    return defenderActionPriority(a) > defenderActionPriority(b);
}

fn searchBallisticLock(
    state: *const t.GameState,
    plies_left: u8,
    defender_virtual_hand: u8,
    remaining_copies: *[cd.NUM_CARDS]i32,
    ctx: *ProverContext,
) SearchOutcome {
    ctx.nodes_searched += 1;
    if (ctx.check_deadline and (ctx.nodes_searched & 31) == 0 and std.time.nanoTimestamp() >= ctx.deadline_ns) {
        ctx.timed_out = true;
        return .{};
    }

    if (state.phase == .game_over or state.winner != null) {
        return .{ .locked = state.winner != null and state.winner.? == ctx.attacker };
    }

    if (plies_left == 0) return .{};

    if (state.phase == .regroup_discard or state.phase == .regroup_resource or state.phase == .pending_discard) {
        const adv = advanceThroughRegroup(state, defender_virtual_hand, ctx);
        return searchBallisticLock(&adv.state, plies_left, adv.defender_virtual_hand, remaining_copies, ctx);
    }

    // Check transposition table for already-proven refutation at >= plies_left
    const state_hash = hashBlpState(state, ctx.attacker, defender_virtual_hand, remaining_copies, ctx.interactive_ids);
    if (ctx.tt.isRefuted(state_hash, plies_left)) {
        return .{};
    }

    const is_attacker_turn = state.active_player == ctx.attacker;

    if (is_attacker_turn) {
        var legal: t.ActionList = undefined;
        eng.getLegalActionsInto(state, &legal);
        if (legal.len == 0) {
            ctx.tt.storeRefuted(state_hash, plies_left);
            return .{};
        }

        // Fast 1-ply immediate lethal check
        for (legal.slice()) |act| {
            const next = eng.step(state, act);
            if (next.winner != null and next.winner.? == ctx.attacker) {
                return .{ .locked = true, .first_action = act, .line_len = 1 };
            }
        }

        if (plies_left <= 1) {
            ctx.tt.storeRefuted(state_hash, plies_left);
            return .{};
        }

        if (legal.len > 1) {
            std.sort.insertion(t.GameAction, legal.sliceMut(), AttackerSortCtx{ .state = state }, cmpAttackerPriorityDesc);
        }

        for (legal.slice()) |act| {
            if (ctx.timed_out) return .{};
            const next = eng.step(state, act);
            const next_plies: u8 = if (next.phase == .pending_ambush) plies_left else plies_left - 1;
            const res = searchBallisticLock(&next, next_plies, defender_virtual_hand, remaining_copies, ctx);
            if (ctx.timed_out) return .{};
            if (res.locked) {
                return .{ .locked = true, .first_action = act, .line_len = res.line_len + 1 };
            }
        }

        ctx.tt.storeRefuted(state_hash, plies_left);
        return .{};
    } else {
        const def_player = &state.players[ctx.defender];

        // 1. Conjured virtual out-set actions (single-card enumerator!)
        if (state.phase == .action and defender_virtual_hand > 0) {
            var all_conjured: t.ActionList = undefined;
            for (ctx.interactive_ids) |cid| {
                if (ctx.timed_out) return .{};
                if (remaining_copies[cid] <= 0) continue;

                const card = &cd.CARDS[cid];
                const eff_cost = st.computeEffectiveCost(state, ctx.defender, cid);
                if (!st.canAffordCost(def_player, eff_cost, card.card_type == .event)) continue;

                var conjured_state = state.*;
                conjured_state.players[ctx.defender].hand[0] = cid;
                conjured_state.players[ctx.defender].hand_len = 1;
                eng.getPlayCardActionsForSingleCard(&conjured_state, 0, &all_conjured);

                for (all_conjured.slice()) |act| {
                    if (ctx.timed_out) return .{};

                    const next = eng.step(&conjured_state, act);
                    remaining_copies[cid] -= 1;
                    const next_plies: u8 = if (next.phase == .pending_ambush) plies_left else plies_left - 1;
                    const res = searchBallisticLock(&next, next_plies, defender_virtual_hand - 1, remaining_copies, ctx);
                    remaining_copies[cid] += 1;

                    if (ctx.timed_out) return .{};
                    if (!res.locked) {
                        ctx.tt.storeRefuted(state_hash, plies_left);
                        return .{};
                    }
                }
            }
        }

        // 2. Real board / Director / Priority / Pass actions
        var real_state_buf: t.GameState = undefined;
        const real_state_ptr: *const t.GameState = if (def_player.hand_len == 0) state else blk: {
            real_state_buf = state.*;
            real_state_buf.players[ctx.defender].hand_len = 0;
            break :blk &real_state_buf;
        };
        var real_legal: t.ActionList = undefined;
        eng.getLegalActionsInto(real_state_ptr, &real_legal);
        if (real_legal.len == 0) {
            ctx.tt.storeRefuted(state_hash, plies_left);
            return .{};
        }

        if (real_legal.len > 1) {
            std.sort.insertion(t.GameAction, real_legal.sliceMut(), {}, cmpDefenderPriorityDesc);
        }

        var longest_len: usize = 0;
        var best_cont_act: ?t.GameAction = null;

        for (real_legal.slice()) |act| {
            if (ctx.timed_out) return .{};
            const next = eng.step(real_state_ptr, act);
            const next_plies: u8 = if (next.phase == .pending_ambush) plies_left else plies_left - 1;
            const res = searchBallisticLock(&next, next_plies, defender_virtual_hand, remaining_copies, ctx);
            if (ctx.timed_out) return .{};
            if (!res.locked) {
                ctx.tt.storeRefuted(state_hash, plies_left);
                return .{};
            }
            if (res.line_len >= longest_len) {
                longest_len = res.line_len + 1;
                best_cont_act = act;
            }
        }

        return .{ .locked = true, .first_action = best_cont_act, .line_len = longest_len };
    }
}

pub fn proveBallisticLock(
    tt: *BlpTranspositionTable,
    obs: *const det.PlayerObservation,
    max_plies: u8,
    max_ms: u32,
    ignore_deadline: bool,
) BallisticLockResult {
    if (obs.phase == .game_over or obs.winner != null) {
        return .{
            .is_ballistic_lock = obs.winner != null and obs.winner.? == obs.viewer,
            .nodes_searched = 1,
        };
    }

    if (obs.phase != .action and obs.phase != .pending_ambush) {
        return .{};
    }

    const attacker = obs.viewer;
    const defender: t.PlayerId = 1 - attacker;

    const base_state = det.determinizeObservation(obs, 0xba11157c, true);
    var pool = buildVirtualInteractivePool(obs);

    tt.nextGen();

    var ctx = ProverContext{
        .attacker = attacker,
        .defender = defender,
        .interactive_ids = pool.interactive_ids[0..pool.interactive_len],
        .tt = tt,
        .deadline_ns = std.time.nanoTimestamp() + @as(i128, @max(1, max_ms)) * 1_000_000,
        .check_deadline = !ignore_deadline,
    };

    var depth: u8 = 1;
    while (depth <= max_plies) : (depth += 1) {
        const outcome = searchBallisticLock(
            &base_state,
            depth,
            obs.opponent.hand_count,
            &pool.remaining_copies,
            &ctx,
        );
        if (ctx.timed_out) {
            return .{ .nodes_searched = ctx.nodes_searched, .timed_out = true };
        }
        if (outcome.locked) {
            return .{
                .is_ballistic_lock = true,
                .first_action = outcome.first_action,
                .line_len = outcome.line_len,
                .nodes_searched = ctx.nodes_searched,
            };
        }
    }

    return .{ .nodes_searched = ctx.nodes_searched };
}
