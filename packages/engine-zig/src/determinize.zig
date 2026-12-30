const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");

pub const PlayerObsSelf = struct {
    colony_card_num_id: u16,
    colony_damage: i16,
    director_card_num_id: u16,
    director_in_command: bool,
    director_exhausted: bool,
    director_deploy_count: u8,
    total_resources: u8,
    ready_resources: u8,
    capacitor: u8,
    has_delta_v_cell: bool,
    resourced: [t.MAX_RESOURCED_SIZE]u16,
    resourced_len: u8,
    hand: [t.MAX_HAND_SIZE]u16,
    hand_len: u8,
    deck_count: u8,
    discard: [t.MAX_DISCARD_SIZE]u16,
    discard_len: u8,
    surface: [t.MAX_ARENA_UNITS]t.UnitInstance,
    surface_len: u8,
    orbital: [t.MAX_ARENA_UNITS]t.UnitInstance,
    orbital_len: u8,
    event_cost_tax_this_round: u8,
    next_play_discount: t.NextPlayDiscount,
    played_orbital_this_round: bool,
    played_event_this_round: bool,
};

pub const PlayerObsOpponent = struct {
    colony_card_num_id: u16,
    colony_damage: i16,
    director_card_num_id: u16,
    director_in_command: bool,
    director_exhausted: bool,
    director_deploy_count: u8,
    total_resources: u8,
    ready_resources: u8,
    capacitor: u8,
    has_delta_v_cell: bool,
    resourced: [t.MAX_RESOURCED_SIZE]u16,
    resourced_len: u8,
    hand_count: u8,
    deck_count: u8,
    discard: [t.MAX_DISCARD_SIZE]u16,
    discard_len: u8,
    surface: [t.MAX_ARENA_UNITS]t.UnitInstance,
    surface_len: u8,
    orbital: [t.MAX_ARENA_UNITS]t.UnitInstance,
    orbital_len: u8,
    event_cost_tax_this_round: u8,
    played_orbital_this_round: bool,
    played_event_this_round: bool,
};

pub const PlayerObservation = struct {
    open_decklists: bool,
    viewer: t.PlayerId,
    round: u16,
    phase: t.GamePhase,
    active_player: t.PlayerId,
    priority_player: t.PlayerId,
    priority_claimed_by: ?t.PlayerId,
    passed_consecutively: u8,
    winner: ?t.PlayerId,
    self: PlayerObsSelf,
    opponent: PlayerObsOpponent,
    self_decklist: [t.MAX_DECK_SIZE]u16,
    self_decklist_len: u8,
    opponent_decklist: [t.MAX_DECK_SIZE]u16,
    opponent_decklist_len: u8,
    pending_discard_count: u8,
    pending_ambush_unit_uid: ?u16,
    enemy_unit_damaged_this_round: [2]bool,
    ply: u32,
};

pub fn redactStateForPlayer(state: *const t.GameState, viewer: t.PlayerId) PlayerObservation {
    const opp_id: t.PlayerId = 1 - viewer;
    const s = &state.players[viewer];
    const o = &state.players[opp_id];

    var obs = PlayerObservation{
        .open_decklists = state.open_decklists,
        .viewer = viewer,
        .round = state.round,
        .phase = state.phase,
        .active_player = state.active_player,
        .priority_player = state.priority_player,
        .priority_claimed_by = state.priority_claimed_by,
        .passed_consecutively = state.passed_consecutively,
        .winner = state.winner,
        .self = .{
            .colony_card_num_id = s.colony_card_num_id,
            .colony_damage = s.colony_damage,
            .director_card_num_id = s.director_card_num_id,
            .director_in_command = s.director_in_command,
            .director_exhausted = s.director_exhausted,
            .director_deploy_count = s.director_deploy_count,
            .total_resources = s.total_resources,
            .ready_resources = s.ready_resources,
            .capacitor = s.capacitor,
            .has_delta_v_cell = s.has_delta_v_cell,
            .resourced = s.resourced,
            .resourced_len = s.resourced_len,
            .hand = s.hand,
            .hand_len = s.hand_len,
            .deck_count = s.deck_len,
            .discard = s.discard,
            .discard_len = s.discard_len,
            .surface = s.surface,
            .surface_len = s.surface_len,
            .orbital = s.orbital,
            .orbital_len = s.orbital_len,
            .event_cost_tax_this_round = s.event_cost_tax_this_round,
            .next_play_discount = s.next_play_discount,
            .played_orbital_this_round = s.played_orbital_this_round,
            .played_event_this_round = s.played_event_this_round,
        },
        .opponent = .{
            .colony_card_num_id = o.colony_card_num_id,
            .colony_damage = o.colony_damage,
            .director_card_num_id = o.director_card_num_id,
            .director_in_command = o.director_in_command,
            .director_exhausted = o.director_exhausted,
            .director_deploy_count = o.director_deploy_count,
            .total_resources = o.total_resources,
            .ready_resources = o.ready_resources,
            .capacitor = o.capacitor,
            .has_delta_v_cell = o.has_delta_v_cell,
            .resourced = o.resourced,
            .resourced_len = o.resourced_len,
            .hand_count = o.hand_len,
            .deck_count = o.deck_len,
            .discard = o.discard,
            .discard_len = o.discard_len,
            .surface = o.surface,
            .surface_len = o.surface_len,
            .orbital = o.orbital,
            .orbital_len = o.orbital_len,
            .event_cost_tax_this_round = o.event_cost_tax_this_round,
            .played_orbital_this_round = o.played_orbital_this_round,
            .played_event_this_round = o.played_event_this_round,
        },
        .self_decklist = s.starting_deck,
        .self_decklist_len = s.starting_deck_len,
        .opponent_decklist = undefined,
        .opponent_decklist_len = 0,
        .pending_discard_count = state.pending_discard_count,
        .pending_ambush_unit_uid = state.pending_ambush_unit_uid,
        .enemy_unit_damaged_this_round = state.enemy_unit_damaged_this_round,
        .ply = state.ply,
    };

    if (state.open_decklists) {
        obs.opponent_decklist = o.starting_deck;
        obs.opponent_decklist_len = o.starting_deck_len;
    }

    return obs;
}

const WeightedCandidate = struct {
    card_num_id: u16,
    remaining: i32,
    weight: f64,
};

fn sampleAspectWeightedCards(
    out_buf: []u16,
    count: usize,
    colony_num_id: u16,
    director_num_id: u16,
    visible_counts: *const [cd.NUM_CARDS]i32,
    rng: *prng.RngState,
) usize {
    if (count == 0) return 0;

    var cands: [cd.NUM_CARDS]WeightedCandidate = undefined;
    var cands_len: usize = 0;

    for (0..cd.NUM_CARDS) |id| {
        const card = &cd.CARDS[id];
        if (card.card_type != .unit and card.card_type != .event) continue;
        const remaining: i32 = 3 - visible_counts[id];
        if (remaining <= 0) continue;

        const penalty = st.computeAspectPenaltyForPool(colony_num_id, director_num_id, @intCast(id));
        const weight: f64 = if (penalty == 0)
            (if (card.aspects_len > 0) 12.0 else 5.0)
        else if (penalty == 1)
            3.0
        else if (penalty == 2)
            0.5
        else
            0.05;

        cands[cands_len] = .{
            .card_num_id = @intCast(id),
            .remaining = remaining,
            .weight = weight,
        };
        cands_len += 1;
    }

    var total_weight: f64 = 0.0;
    for (cands[0..cands_len]) |c| {
        total_weight += c.weight * @as(f64, @floatFromInt(c.remaining));
    }

    var s: usize = 0;
    while (s < count) : (s += 1) {
        if (total_weight <= 0.0 or cands_len == 0) {
            out_buf[s] = if (cands_len > 0) cands[0].card_num_id else 0;
            continue;
        }
        var r = (@as(f64, @floatFromInt(prng.nextUint32(rng))) / 4294967296.0) * total_weight;
        var chosen_idx: usize = cands_len - 1;
        for (cands[0..cands_len], 0..) |c, i| {
            const w = c.weight * @as(f64, @floatFromInt(c.remaining));
            if (r < w) {
                chosen_idx = i;
                break;
            }
            r -= w;
        }
        out_buf[s] = cands[chosen_idx].card_num_id;
        cands[chosen_idx].remaining -= 1;
        total_weight -= cands[chosen_idx].weight;
        if (cands[chosen_idx].remaining <= 0) {
            cands_len -= 1;
            cands[chosen_idx] = cands[cands_len];
        }
    }

    return count;
}

fn sampleFromDeclaredDecklist(
    out_buf: []u16,
    count: usize,
    declared: []const u16,
    visible_counts: *const [cd.NUM_CARDS]i32,
    rng: *prng.RngState,
) usize {
    if (count == 0) return 0;
    var seen_copy = visible_counts.*;
    var pool: [t.MAX_DECK_SIZE]u16 = undefined;
    var pool_len: usize = 0;

    for (declared) |id| {
        if (seen_copy[id] > 0) {
            seen_copy[id] -= 1;
        } else {
            pool[pool_len] = id;
            pool_len += 1;
        }
    }

    prng.shuffleInPlace(u16, rng, pool[0..pool_len]);
    const take = @min(count, pool_len);
    @memcpy(out_buf[0..take], pool[0..take]);
    return take;
}

fn countBoardCards(
    surface: []const t.UnitInstance,
    orbital: []const t.UnitInstance,
    counts: *[cd.NUM_CARDS]i32,
) u16 {
    var max_uid: u16 = 0;
    for (surface) |*u| {
        if (u.uid > max_uid) max_uid = u.uid;
        const ct = cd.CARDS[u.card_num_id].card_type;
        if (ct == .unit or ct == .event) counts[u.card_num_id] += 1;
    }
    for (orbital) |*u| {
        if (u.uid > max_uid) max_uid = u.uid;
        const ct = cd.CARDS[u.card_num_id].card_type;
        if (ct == .unit or ct == .event) counts[u.card_num_id] += 1;
    }
    return max_uid;
}

pub fn determinizeObservation(
    obs: *const PlayerObservation,
    seed: u32,
    empty_opponent_hand: bool,
) t.GameState {
    var rng = prng.seedPrng(seed);

    var self_seen = [_]i32{0} ** cd.NUM_CARDS;
    for (obs.self.hand[0..obs.self.hand_len]) |id| self_seen[id] += 1;
    for (obs.self.discard[0..obs.self.discard_len]) |id| self_seen[id] += 1;
    for (obs.self.resourced[0..obs.self.resourced_len]) |id| self_seen[id] += 1;
    const self_max_uid = countBoardCards(
        obs.self.surface[0..obs.self.surface_len],
        obs.self.orbital[0..obs.self.orbital_len],
        &self_seen,
    );

    var opp_seen = [_]i32{0} ** cd.NUM_CARDS;
    for (obs.opponent.discard[0..obs.opponent.discard_len]) |id| opp_seen[id] += 1;
    for (obs.opponent.resourced[0..obs.opponent.resourced_len]) |id| opp_seen[id] += 1;
    const opp_max_uid = countBoardCards(
        obs.opponent.surface[0..obs.opponent.surface_len],
        obs.opponent.orbital[0..obs.opponent.orbital_len],
        &opp_seen,
    );

    const next_uid: u16 = @max(self_max_uid, opp_max_uid) + 1;

    // Self hidden deck
    var self_deck: [t.MAX_DECK_SIZE]u16 = undefined;
    var self_deck_len: usize = 0;
    if (obs.self_decklist_len > 0) {
        self_deck_len = sampleFromDeclaredDecklist(
            &self_deck,
            obs.self.deck_count,
            obs.self_decklist[0..obs.self_decklist_len],
            &self_seen,
            &rng,
        );
        if (self_deck_len < obs.self.deck_count) {
            const extra = sampleAspectWeightedCards(
                self_deck[self_deck_len..],
                obs.self.deck_count - self_deck_len,
                obs.self.colony_card_num_id,
                obs.self.director_card_num_id,
                &self_seen,
                &rng,
            );
            self_deck_len += extra;
        }
    } else {
        self_deck_len = sampleAspectWeightedCards(
            &self_deck,
            obs.self.deck_count,
            obs.self.colony_card_num_id,
            obs.self.director_card_num_id,
            &self_seen,
            &rng,
        );
    }
    prng.shuffleInPlace(u16, &rng, self_deck[0..self_deck_len]);

    // Opponent hidden hand & deck
    const opp_hand_count: usize = if (empty_opponent_hand) 0 else obs.opponent.hand_count;
    const opp_total_hidden: usize = opp_hand_count + obs.opponent.deck_count;
    var opp_hidden: [t.MAX_DECK_SIZE]u16 = undefined;
    var opp_hidden_len: usize = 0;
    if (obs.opponent_decklist_len > 0) {
        opp_hidden_len = sampleFromDeclaredDecklist(
            &opp_hidden,
            opp_total_hidden,
            obs.opponent_decklist[0..obs.opponent_decklist_len],
            &opp_seen,
            &rng,
        );
        if (opp_hidden_len < opp_total_hidden) {
            const extra = sampleAspectWeightedCards(
                opp_hidden[opp_hidden_len..],
                opp_total_hidden - opp_hidden_len,
                obs.opponent.colony_card_num_id,
                obs.opponent.director_card_num_id,
                &opp_seen,
                &rng,
            );
            opp_hidden_len += extra;
        }
    } else {
        opp_hidden_len = sampleAspectWeightedCards(
            &opp_hidden,
            opp_total_hidden,
            obs.opponent.colony_card_num_id,
            obs.opponent.director_card_num_id,
            &opp_seen,
            &rng,
        );
    }

    var opp_hand: [t.MAX_HAND_SIZE]u16 = undefined;
    var opp_hand_len: usize = 0;
    var opp_deck: [t.MAX_DECK_SIZE]u16 = undefined;
    var opp_deck_len: usize = 0;

    if (opp_hand_count == 0) {
        prng.shuffleInPlace(u16, &rng, opp_hidden[0..opp_hidden_len]);
        @memcpy(opp_deck[0..opp_hidden_len], opp_hidden[0..opp_hidden_len]);
        opp_deck_len = opp_hidden_len;
    } else if (opp_hand_count >= opp_hidden_len) {
        prng.shuffleInPlace(u16, &rng, opp_hidden[0..opp_hidden_len]);
        @memcpy(opp_hand[0..opp_hidden_len], opp_hidden[0..opp_hidden_len]);
        opp_hand_len = opp_hidden_len;
    } else {
        var pool = opp_hidden;
        var weights: [t.MAX_DECK_SIZE]f64 = undefined;
        const opp_res: i16 = @as(i16, obs.opponent.total_resources);
        const opp_ready: i16 = @as(i16, obs.opponent.ready_resources);
        const opp_passed_or_held = obs.passed_consecutively > 0 or opp_ready >= 2;

        for (0..opp_hidden_len) |i| {
            const cid = pool[i];
            const card = &cd.CARDS[cid];
            const penalty = st.computeAspectPenaltyForPool(
                obs.opponent.colony_card_num_id,
                obs.opponent.director_card_num_id,
                cid,
            );
            const base_c: i16 = if (card.card_type == .unit or card.card_type == .event) @as(i16, card.cost) else 0;
            const eff_cost = base_c + penalty;

            var w: f64 = 1.0;
            if (obs.round <= 2) {
                if (eff_cost <= 3) w *= 1.45 else if (eff_cost >= 5) w *= 0.55;
            } else {
                const is_ambush = card.card_type == .unit and (card.keywords_mask & t.KEYWORD_AMBUSH) != 0;
                if (opp_passed_or_held and card.card_type == .unit and !is_ambush and eff_cost <= opp_ready) {
                    w *= 0.65;
                } else if (card.card_type == .event or is_ambush or eff_cost > opp_ready) {
                    w *= 1.3;
                }
                if (eff_cost > opp_res + 2) {
                    w *= 0.8;
                }
            }
            weights[i] = w;
        }

        var len = opp_hidden_len;
        var pick: usize = 0;
        while (pick < opp_hand_count) : (pick += 1) {
            var total_w: f64 = 0.0;
            for (weights[0..len]) |w| total_w += w;
            var r = (@as(f64, @floatFromInt(prng.nextUint32(&rng))) / 4294967296.0) * total_w;
            var chosen_idx: usize = len - 1;
            for (weights[0..len], 0..) |w, i| {
                if (r < w) {
                    chosen_idx = i;
                    break;
                }
                r -= w;
            }
            opp_hand[pick] = pool[chosen_idx];
            len -= 1;
            pool[chosen_idx] = pool[len];
            weights[chosen_idx] = weights[len];
        }
        opp_hand_len = opp_hand_count;
        @memcpy(opp_deck[0..len], pool[0..len]);
        opp_deck_len = len;
        prng.shuffleInPlace(u16, &rng, opp_deck[0..opp_deck_len]);
    }

    var self_state = t.PlayerState{
        .colony_card_num_id = obs.self.colony_card_num_id,
        .colony_damage = obs.self.colony_damage,
        .director_card_num_id = obs.self.director_card_num_id,
        .director_in_command = obs.self.director_in_command,
        .director_exhausted = obs.self.director_exhausted,
        .director_deploy_count = obs.self.director_deploy_count,
        .total_resources = obs.self.total_resources,
        .ready_resources = obs.self.ready_resources,
        .capacitor = obs.self.capacitor,
        .has_delta_v_cell = obs.self.has_delta_v_cell,
        .resourced = obs.self.resourced,
        .resourced_len = obs.self.resourced_len,
        .starting_deck = obs.self_decklist,
        .starting_deck_len = obs.self_decklist_len,
        .hand = obs.self.hand,
        .hand_len = obs.self.hand_len,
        .deck = self_deck,
        .deck_len = @intCast(self_deck_len),
        .discard = obs.self.discard,
        .discard_len = obs.self.discard_len,
        .surface = obs.self.surface,
        .surface_len = obs.self.surface_len,
        .orbital = obs.self.orbital,
        .orbital_len = obs.self.orbital_len,
        .event_cost_tax_this_round = obs.self.event_cost_tax_this_round,
        .next_play_discount = obs.self.next_play_discount,
        .played_orbital_this_round = obs.self.played_orbital_this_round,
        .played_event_this_round = obs.self.played_event_this_round,
    };

    var opp_state = t.PlayerState{
        .colony_card_num_id = obs.opponent.colony_card_num_id,
        .colony_damage = obs.opponent.colony_damage,
        .director_card_num_id = obs.opponent.director_card_num_id,
        .director_in_command = obs.opponent.director_in_command,
        .director_exhausted = obs.opponent.director_exhausted,
        .director_deploy_count = obs.opponent.director_deploy_count,
        .total_resources = obs.opponent.total_resources,
        .ready_resources = obs.opponent.ready_resources,
        .capacitor = obs.opponent.capacitor,
        .has_delta_v_cell = obs.opponent.has_delta_v_cell,
        .resourced = obs.opponent.resourced,
        .resourced_len = obs.opponent.resourced_len,
        .starting_deck = obs.opponent_decklist,
        .starting_deck_len = obs.opponent_decklist_len,
        .hand = opp_hand,
        .hand_len = @intCast(opp_hand_len),
        .deck = opp_deck,
        .deck_len = @intCast(opp_deck_len),
        .discard = obs.opponent.discard,
        .discard_len = obs.opponent.discard_len,
        .surface = obs.opponent.surface,
        .surface_len = obs.opponent.surface_len,
        .orbital = obs.opponent.orbital,
        .orbital_len = obs.opponent.orbital_len,
        .event_cost_tax_this_round = obs.opponent.event_cost_tax_this_round,
        .next_play_discount = .{},
        .played_orbital_this_round = obs.opponent.played_orbital_this_round,
        .played_event_this_round = obs.opponent.played_event_this_round,
    };
    _ = &self_state;
    _ = &opp_state;

    const prio_p = obs.priority_player;
    const other_p: t.PlayerId = 1 - prio_p;
    var setup_pending: [2]t.PlayerId = .{ 0, 1 };
    var setup_pending_len: u8 = 0;

    switch (obs.phase) {
        .setup_mulligan, .setup_resources, .regroup_resource => {
            if (obs.active_player == prio_p) {
                setup_pending = .{ prio_p, other_p };
                setup_pending_len = 2;
            } else {
                setup_pending[0] = obs.active_player;
                setup_pending_len = 1;
            }
        },
        .regroup_discard => {
            if (obs.active_player != prio_p) {
                setup_pending[0] = obs.active_player;
                setup_pending_len = 1;
            } else {
                const other_hand = if (other_p == obs.viewer) obs.self.hand_len else obs.opponent.hand_count;
                if (other_hand > cd.RULES_FLAGS.max_hand_size) {
                    setup_pending = .{ prio_p, other_p };
                    setup_pending_len = 2;
                } else {
                    setup_pending[0] = prio_p;
                    setup_pending_len = 1;
                }
            }
        },
        else => {},
    }

    return .{
        .open_decklists = obs.open_decklists,
        .round = obs.round,
        .phase = obs.phase,
        .active_player = obs.active_player,
        .priority_player = obs.priority_player,
        .priority_claimed_by = obs.priority_claimed_by,
        .passed_consecutively = obs.passed_consecutively,
        .winner = obs.winner,
        .next_uid = next_uid,
        .rng = rng,
        .players = if (obs.viewer == 0) .{ self_state, opp_state } else .{ opp_state, self_state },
        .setup_pending = setup_pending,
        .setup_pending_len = setup_pending_len,
        .pending_discard_count = obs.pending_discard_count,
        .return_phase_after_discard = if (obs.phase == .regroup_discard) .regroup_resource else .action,
        .pending_ambush_unit_uid = obs.pending_ambush_unit_uid,
        .enemy_unit_damaged_this_round = obs.enemy_unit_damaged_this_round,
        .ply = obs.ply,
    };
}
