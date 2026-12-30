const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const eval = @import("evaluator.zig");
const det = @import("determinize.zig");

fn cardResourceDesirability(state: *const t.GameState, card_num_id: u16) f64 {
    const active = state.active_player;
    const player = &state.players[active];
    const card = &cd.CARDS[card_num_id];
    const eff_cost = st.computeEffectiveCost(state, active, card_num_id);
    const eff_f: f64 = @floatFromInt(eff_cost);

    if (state.phase == .setup_resources) {
        var score: f64 = eff_f * 2.0;
        if (card.card_type == .unit and eff_cost <= 2) {
            score -= 5.0;
        } else if (card.card_type == .unit and eff_cost == 3) {
            score -= 2.0;
        } else if (card.card_type == .event and eff_cost >= 3) {
            score += 1.5;
        }
        return score;
    }

    const next_res: i16 = @as(i16, player.total_resources) + 1;
    if (eff_cost > next_res + 2) {
        return eff_f * 2.0 + 3.0;
    }
    if (eff_cost > next_res) {
        return eff_f * 1.4 + 1.0;
    }
    const diff: f64 = @floatFromInt(@max(0, next_res - eff_cost));
    var score: f64 = diff * 0.55;
    if (card.card_type == .unit) {
        score -= 1.5;
    }
    return score;
}

const ScoredMullCard = struct {
    idx: u8,
    score: f64,
    eff_cost: i16,
    is_unit: bool,
};

fn cmpScoredMullDesc(_: void, a: ScoredMullCard, b: ScoredMullCard) bool {
    return a.score > b.score;
}

pub fn chooseSetupOrRegroupAction(
    state: *const t.GameState,
    legal_actions: []const t.GameAction,
) ?t.GameAction {
    const active = state.active_player;
    const player = &state.players[active];

    switch (state.phase) {
        .setup_mulligan => {
            const opp = &state.players[1 - active];
            const opp_dir = &cd.CARDS[opp.director_card_num_id];

            var opp_avg_cost: f64 = 2.9;
            var opp_cheap_count: usize = 0;
            if (state.open_decklists and opp.starting_deck_len > 0) {
                var sum_cost: f64 = 0.0;
                for (opp.starting_deck[0..opp.starting_deck_len]) |cid| {
                    const oc = &cd.CARDS[cid];
                    const c: u8 = if (oc.card_type == .unit or oc.card_type == .event) oc.cost else 0;
                    sum_cost += @floatFromInt(c);
                    if (c <= 2) opp_cheap_count += 1;
                }
                opp_avg_cost = sum_cost / @as(f64, @floatFromInt(opp.starting_deck_len));
            }
            const opp_deploy: u8 = if (opp_dir.card_type == .director) opp_dir.cost else 5;
            const opp_is_aggro = opp_deploy <= 4 or opp_avg_cost <= 2.65 or opp_cheap_count >= 18;
            const opp_is_control = !opp_is_aggro and (opp_deploy >= 6 or opp_avg_cost >= 3.3);

            const wants_orbital_early = player.director_card_num_id == cd.DIR_02_NUM_ID;
            const wants_shielded_early = player.director_card_num_id == cd.DIR_06_NUM_ID;

            var cheap_elusive_count: usize = 0;
            for (player.hand[0..player.hand_len]) |cid| {
                const cm = &cd.CARDS[cid];
                if (cm.card_type == .unit and cm.cost <= 2 and (cm.keywords_mask & t.KEYWORD_ELUSIVE) != 0) {
                    cheap_elusive_count += 1;
                }
            }

            var seen_in_hand = [_]u8{0} ** cd.NUM_CARDS;
            var gave_orbital_bonus = false;
            var gave_shielded_bonus = false;
            var scored: [t.MAX_HAND_SIZE]ScoredMullCard = undefined;
            const n: usize = player.hand_len;

            var i: usize = 0;
            while (i < n) : (i += 1) {
                const cid = player.hand[i];
                const card = &cd.CARDS[cid];
                const eff_cost = st.computeEffectiveCost(state, active, cid);
                const copy_idx = seen_in_hand[cid];
                seen_in_hand[cid] += 1;

                var score: f64 = 0.0;
                const is_unit = card.card_type == .unit;
                if (is_unit) {
                    if (eff_cost <= 1) score += 4.0
                    else if (eff_cost == 2) score += 4.5
                    else if (eff_cost == 3) score += 2.6
                    else if (eff_cost == 4) score += 0.4
                    else score -= 3.5;

                    const has_sentinel = (card.keywords_mask & t.KEYWORD_SENTINEL) != 0;
                    const has_shielded = (card.keywords_mask & t.KEYWORD_SHIELDED) != 0;
                    const has_restore = card.restore > 0;
                    const has_evasion = (card.keywords_mask & (t.KEYWORD_SABOTEUR | t.KEYWORD_ELUSIVE | t.KEYWORD_OVERWHELM)) != 0;

                    if (opp_is_aggro) {
                        if (has_sentinel and eff_cost <= 3) score += 2.5;
                        if ((has_restore or card.heals_colony_on_trigger) and eff_cost <= 3) score += 2.0;
                        if (eff_cost >= 4) score -= 1.4;
                    } else if (opp_is_control) {
                        if (has_evasion and eff_cost <= 3) score += 1.2;
                        if (card.ramps_on_trigger and eff_cost <= 4) score += 1.8;
                        if (card.atk == 0) score -= 1.5;
                    }

                    if (wants_orbital_early and !gave_orbital_bonus and card.arena == .orbital and eff_cost <= 3) {
                        score += 2.0;
                        gave_orbital_bonus = true;
                    }
                    if (wants_shielded_early and !gave_shielded_bonus and has_shielded and eff_cost <= 3) {
                        score += 2.5;
                        gave_shielded_bonus = true;
                    }
                    if (cid == cd.SUB_15_NUM_ID and cheap_elusive_count >= 2) {
                        score += 2.0;
                    }
                } else if (card.card_type == .event) {
                    if (eff_cost <= 2) {
                        score += if (opp_is_aggro and card.removes_on_event) 2.4 else 1.4;
                    } else if (eff_cost == 3) {
                        score += if (opp_is_control and card.ramps_on_trigger) 2.2 else 0.4;
                    } else {
                        score -= 2.6;
                    }
                }

                if (copy_idx == 1) score -= 0.6 else if (copy_idx >= 2) score -= 2.2;

                scored[i] = .{
                    .idx = @intCast(i),
                    .score = score,
                    .eff_cost = eff_cost,
                    .is_unit = is_unit,
                };
            }

            var sorted = scored;
            std.sort.insertion(ScoredMullCard, sorted[0..n], {}, cmpScoredMullDesc);
            const top4_len = @min(4, n);
            var early_units_in_top4: usize = 0;
            var playable_early_in_top4: usize = 0;
            for (sorted[0..top4_len]) |c| {
                if (c.is_unit and c.eff_cost <= 2) early_units_in_top4 += 1;
                if (c.eff_cost <= 3) playable_early_in_top4 += 1;
            }
            const top4_min_score: f64 = if (top4_len > 0) sorted[top4_len - 1].score else -std.math.inf(f64);

            if (early_units_in_top4 >= 2 and playable_early_in_top4 >= 3 and top4_min_score >= 1.0) {
                return .{ .action_type = .keep_hand };
            }

            const threshold: f64 = if (early_units_in_top4 == 0) 2.0 else 1.0;
            var mask: u16 = 0;
            for (scored[0..n]) |entry| {
                if (entry.score < threshold) {
                    mask |= (@as(u16, 1) << @intCast(entry.idx));
                }
            }
            if (mask == 0) return .{ .action_type = .keep_hand };
            return .{ .action_type = .mulligan, .mulligan_mask = mask };
        },
        .setup_resources => {
            var scores: [t.MAX_HAND_SIZE]f64 = undefined;
            for (0..player.hand_len) |i| {
                scores[i] = cardResourceDesirability(state, player.hand[i]);
            }
            var best_action = legal_actions[0];
            var best_score: f64 = -std.math.inf(f64);
            for (legal_actions) |act| {
                if (act.action_type != .setup_resource) continue;
                const pair_score = scores[act.idx0] + scores[act.idx1];
                if (pair_score > best_score) {
                    best_score = pair_score;
                    best_action = act;
                }
            }
            return best_action;
        },
        .regroup_resource => {
            const should_resource = player.hand_len > 0 and
                (player.total_resources < 7 or (player.total_resources < 9 and player.hand_len >= 4));
            if (!should_resource) {
                for (legal_actions) |act| {
                    if (act.action_type == .skip_resource) return act;
                }
            }
            var best_action: ?t.GameAction = null;
            var best_score: f64 = -std.math.inf(f64);
            for (legal_actions) |act| {
                if (act.action_type != .regroup_resource) continue;
                const s = cardResourceDesirability(state, player.hand[act.idx0]);
                if (s > best_score) {
                    best_score = s;
                    best_action = act;
                }
            }
            return best_action orelse legal_actions[0];
        },
        .pending_discard, .regroup_discard => {
            var best_action = legal_actions[0];
            var best_score: f64 = -std.math.inf(f64);
            for (legal_actions) |act| {
                if (act.action_type != .discard_card) continue;
                const s = cardResourceDesirability(state, player.hand[act.idx0]);
                if (s > best_score) {
                    best_score = s;
                    best_action = act;
                }
            }
            return best_action;
        },
        else => return null,
    }
}

inline fn rolloutActionPriority(action: t.GameAction) i32 {
    return switch (action.action_type) {
        .attack => if (action.defender.kind == .colony) 5 else 4,
        .ambush_attack => 4,
        .deploy_director => 4,
        .play_card => 3,
        .activate_director => 2,
        .claim_priority => 1,
        else => 0,
    };
}

fn cmpRolloutPriorityDesc(_: void, a: t.GameAction, b: t.GameAction) bool {
    return rolloutActionPriority(a) > rolloutActionPriority(b);
}

pub fn chooseEpsilonGreedyAction(
    state: *const t.GameState,
    legal_actions: []const t.GameAction,
    rng: *prng.RngState,
    epsilon: f64,
) t.GameAction {
    if (legal_actions.len == 1) return legal_actions[0];

    if (chooseSetupOrRegroupAction(state, legal_actions)) |picked| {
        return picked;
    }

    if (epsilon > 0.0 and (@as(f64, @floatFromInt(prng.nextUint32(rng))) / 4294967296.0) < epsilon) {
        return legal_actions[prng.nextInt(rng, legal_actions.len)];
    }

    const active = state.active_player;

    var sorted_buf: [t.MAX_LEGAL_ACTIONS]t.GameAction = undefined;
    var candidates: []const t.GameAction = legal_actions;
    if (legal_actions.len > 14) {
        @memcpy(sorted_buf[0..legal_actions.len], legal_actions);
        std.sort.insertion(t.GameAction, sorted_buf[0..legal_actions.len], {}, cmpRolloutPriorityDesc);
        candidates = sorted_buf[0..14];
    }

    var best_action = candidates[0];
    var best_score: f64 = -std.math.inf(f64);
    var best_raw: f64 = -std.math.inf(f64);

    for (candidates) |action| {
        const next = eng.step(state, action);
        if (next.winner) |w| {
            if (w == active) return action;
            const score: f64 = -1.0;
            if (score > best_score) {
                best_score = score;
                best_raw = -1e9;
                best_action = action;
            }
            continue;
        }
        const raw = eval.evaluateStateRaw(&next, active);
        if (raw < best_raw - 1e-11) continue;
        const score = eval.squashRawScore(raw);
        if (score > best_score) {
            best_score = score;
            best_raw = raw;
            best_action = action;
        }
    }
    return best_action;
}

pub fn chooseGreedyAction(
    obs: *const det.PlayerObservation,
    legal_actions: []const t.GameAction,
    seed: u32,
) t.GameAction {
    if (legal_actions.len == 1) return legal_actions[0];

    const det_state = det.determinizeObservation(obs, seed, false);

    if (chooseSetupOrRegroupAction(&det_state, legal_actions)) |picked| {
        return picked;
    }

    const viewer = obs.viewer;
    var best_action = legal_actions[0];
    var best_score: f64 = -std.math.inf(f64);
    var best_raw: f64 = -std.math.inf(f64);

    for (legal_actions) |action| {
        const next = eng.step(&det_state, action);
        if (next.winner) |w| {
            if (w == viewer) return action;
            const score: f64 = -1.0;
            if (score > best_score) {
                best_score = score;
                best_raw = -1e9;
                best_action = action;
            }
            continue;
        }
        const raw = eval.evaluateStateRaw(&next, viewer);
        if (raw < best_raw - 1e-11) continue;
        const score = eval.squashRawScore(raw);
        if (score > best_score) {
            best_score = score;
            best_raw = raw;
            best_action = action;
        }
    }
    return best_action;
}
