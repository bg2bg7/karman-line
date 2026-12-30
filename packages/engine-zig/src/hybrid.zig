const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const eval = @import("evaluator.zig");
const det = @import("determinize.zig");
const greedy = @import("greedy.zig");
const blp = @import("ballistic_lock.zig");

const FORCED_TERMINAL_BASE: f64 = 1000.0;
const FORCED_THRESHOLD: f64 = 900.0;
const ALPHA_BETA_DEPTH: u8 = 4;
const ALPHA_BETA_MAX_NODES: u32 = 1800;
const ISMCTS_EXPLORATION_C: f64 = 0.5;
const ISMCTS_MAX_ROLLOUT_ROUNDS: u16 = 2;
const ISMCTS_MAX_ROLLOUT_PLIES: usize = 12;

inline fn tacticalMoveOrder(action: t.GameAction) i32 {
    return switch (action.action_type) {
        .attack => if (action.defender.kind == .colony) 10 else 8,
        .ambush_attack => 9,
        .play_card => 7,
        .deploy_director => 6,
        .activate_director => 5,
        .claim_priority => 2,
        .pass, .skip_ambush => 1,
        else => 0,
    };
}

fn cmpTacticalDesc(_: void, a: t.GameAction, b: t.GameAction) bool {
    return tacticalMoveOrder(a) > tacticalMoveOrder(b);
}

const SearchContext = struct {
    viewer: t.PlayerId,
    start_round: u16,
    nodes: u32 = 0,
    max_nodes: u32 = ALPHA_BETA_MAX_NODES,
    deadline_ns: i128 = 0,
    check_deadline: bool = false,
    aborted: bool = false,
};

inline fn isRoundBoundary(state: *const t.GameState, start_round: u16) bool {
    return state.round > start_round or
        state.phase == .regroup_discard or
        state.phase == .regroup_resource;
}

fn alphaBeta(
    state: *const t.GameState,
    depth: u8,
    alpha_in: f64,
    beta_in: f64,
    ctx: *SearchContext,
) f64 {
    ctx.nodes += 1;
    if (ctx.nodes >= ctx.max_nodes or (ctx.check_deadline and (ctx.nodes & 63) == 0 and std.time.nanoTimestamp() >= ctx.deadline_ns)) {
        ctx.aborted = true;
        return eval.evaluateState(state, ctx.viewer);
    }

    if (state.winner) |w| {
        const d_f: f64 = @floatFromInt(depth);
        return if (w == ctx.viewer) FORCED_TERMINAL_BASE + d_f else -(FORCED_TERMINAL_BASE + d_f);
    }

    if (depth == 0 or isRoundBoundary(state, ctx.start_round)) {
        return eval.evaluateState(state, ctx.viewer);
    }

    var legal: t.ActionList = undefined;
    eng.getLegalActionsInto(state, &legal);
    if (legal.len == 0) {
        return eval.evaluateState(state, ctx.viewer);
    }

    if (legal.len > 1) {
        std.sort.insertion(t.GameAction, legal.sliceMut(), {}, cmpTacticalDesc);
    }

    var alpha = alpha_in;
    var beta = beta_in;
    const is_max = state.active_player == ctx.viewer;

    if (is_max) {
        var best: f64 = -std.math.inf(f64);
        for (legal.slice()) |act| {
            const next = eng.step(state, act);
            const next_depth: u8 = if (next.phase == .pending_ambush) depth else depth - 1;
            const val = alphaBeta(&next, next_depth, alpha, beta, ctx);
            if (val > best) best = val;
            if (best > alpha) alpha = best;
            if (beta <= alpha or ctx.aborted) break;
        }
        return best;
    } else {
        var best: f64 = std.math.inf(f64);
        for (legal.slice()) |act| {
            const next = eng.step(state, act);
            const next_depth: u8 = if (next.phase == .pending_ambush) depth else depth - 1;
            const val = alphaBeta(&next, next_depth, alpha, beta, ctx);
            if (val < best) best = val;
            if (best < beta) beta = best;
            if (beta <= alpha or ctx.aborted) break;
        }
        return best;
    }
}

const RootScoreEntry = struct {
    key: u64,
    score: f64,
};

const TacticalPreCheckResult = struct {
    forced_win_action: ?t.GameAction = null,
    surviving: t.ActionList = .{},
    root_scores: [t.MAX_LEGAL_ACTIONS]RootScoreEntry = undefined,
    root_scores_len: usize = 0,

    fn getScore(self: *const TacticalPreCheckResult, key: u64) f64 {
        for (self.root_scores[0..self.root_scores_len]) |e| {
            if (e.key == key) return e.score;
        }
        return -std.math.inf(f64);
    }

    fn setScore(self: *TacticalPreCheckResult, key: u64, score: f64) void {
        for (self.root_scores[0..self.root_scores_len]) |*e| {
            if (e.key == key) {
                e.score = score;
                return;
            }
        }
        if (self.root_scores_len < t.MAX_LEGAL_ACTIONS) {
            self.root_scores[self.root_scores_len] = .{ .key = key, .score = score };
            self.root_scores_len += 1;
        }
    }
};

fn runTacticalPreCheck(
    obs: *const det.PlayerObservation,
    legal_actions: []const t.GameAction,
    seed: u32,
    deadline_ns: i128,
    ignore_deadline: bool,
) TacticalPreCheckResult {
    var result = TacticalPreCheckResult{};
    const open_state = det.determinizeObservation(obs, seed, true);
    const viewer = obs.viewer;

    // 1-ply immediate lethal fast-path
    for (legal_actions) |act| {
        const next = eng.step(&open_state, act);
        if (next.winner != null and next.winner.? == viewer) {
            result.setScore(act.key64(), FORCED_TERMINAL_BASE + @as(f64, @floatFromInt(ALPHA_BETA_DEPTH)));
            result.forced_win_action = act;
            result.surviving.append(act);
            return result;
        }
    }

    var ordered = t.ActionList{};
    @memcpy(ordered.items[0..legal_actions.len], legal_actions);
    ordered.len = legal_actions.len;
    std.sort.insertion(t.GameAction, ordered.sliceMut(), {}, cmpTacticalDesc);

    var ctx = SearchContext{
        .viewer = viewer,
        .start_round = obs.round,
        .deadline_ns = deadline_ns,
        .check_deadline = !ignore_deadline,
    };

    var best_win_action: ?t.GameAction = null;
    var best_win_score: f64 = -std.math.inf(f64);
    var saw_forced_loss = false;

    for (ordered.slice(), 0..) |act, i| {
        const key = act.key64();
        const next = eng.step(&open_state, act);
        const next_depth: u8 = if (next.phase == .pending_ambush) ALPHA_BETA_DEPTH else ALPHA_BETA_DEPTH - 1;
        const score = alphaBeta(&next, next_depth, -std.math.inf(f64), std.math.inf(f64), &ctx);
        result.setScore(key, score);

        if (score >= FORCED_THRESHOLD and score > best_win_score) {
            best_win_score = score;
            best_win_action = act;
            if (!ctx.aborted) {
                result.forced_win_action = best_win_action;
                result.surviving.len = 0;
                result.surviving.append(act);
                return result;
            }
        }

        if (score <= -FORCED_THRESHOLD) {
            saw_forced_loss = true;
        } else {
            result.surviving.append(act);
        }

        if (ctx.aborted) {
            var j = i + 1;
            while (j < ordered.len) : (j += 1) {
                result.surviving.append(ordered.items[j]);
            }
            break;
        }
    }

    if (best_win_action) |wa| {
        result.forced_win_action = wa;
        result.surviving.len = 0;
        result.surviving.append(wa);
        return result;
    }

    if (!(saw_forced_loss and result.surviving.len > 0)) {
        result.surviving.len = 0;
        @memcpy(result.surviving.items[0..legal_actions.len], legal_actions);
        result.surviving.len = legal_actions.len;
    }
    return result;
}

const MAX_NODES = 4096;
const MAX_EDGES = 4096;
const NO_EDGE: u32 = 0xFFFFFFFF;

const IsmctsNode = struct {
    visits: u32 = 0,
    total_reward: f64 = 0.0,
    avail_count: u32 = 0,
    first_edge: u32 = NO_EDGE,
};

const IsmctsEdge = struct {
    key: u64,
    child_idx: u32,
    next_edge: u32,
};

/// Reusable zero-allocation ISMCTS tree arena (one per worker thread).
pub const HybridWorkspace = struct {
    nodes: [MAX_NODES]IsmctsNode = undefined,
    edges: [MAX_EDGES]IsmctsEdge = undefined,
    blp_tt: blp.BlpTranspositionTable = .{},
    node_count: u32 = 0,
    edge_count: u32 = 0,
    prof_blp_ns: u64 = 0,
    prof_pre_ns: u64 = 0,
    prof_det_ns: u64 = 0,
    prof_tree_ns: u64 = 0,
    prof_rollout_ns: u64 = 0,
    prof_blp_calls: u32 = 0,

    pub fn resetProfile(self: *HybridWorkspace) void {
        self.prof_blp_ns = 0;
        self.prof_pre_ns = 0;
        self.prof_det_ns = 0;
        self.prof_tree_ns = 0;
        self.prof_rollout_ns = 0;
        self.prof_blp_calls = 0;
    }

    pub fn reset(self: *HybridWorkspace) void {
        self.nodes[0] = .{};
        self.node_count = 1;
        self.edge_count = 0;
    }

    inline fn findChild(self: *const HybridWorkspace, node_idx: u32, key: u64) ?u32 {
        var e = self.nodes[node_idx].first_edge;
        while (e != NO_EDGE) {
            if (self.edges[e].key == key) return self.edges[e].child_idx;
            e = self.edges[e].next_edge;
        }
        return null;
    }

    inline fn addChild(self: *HybridWorkspace, node_idx: u32, key: u64) u32 {
        if (self.node_count >= MAX_NODES or self.edge_count >= MAX_EDGES) {
            return node_idx; // graceful saturation
        }
        const child_idx = self.node_count;
        self.node_count += 1;
        self.nodes[child_idx] = .{ .avail_count = 1 };

        const edge_idx = self.edge_count;
        self.edge_count += 1;
        self.edges[edge_idx] = .{
            .key = key,
            .child_idx = child_idx,
            .next_edge = self.nodes[node_idx].first_edge,
        };
        self.nodes[node_idx].first_edge = edge_idx;
        return child_idx;
    }
};

const CandidateSortCtx = struct {
    pre: *const TacticalPreCheckResult,
};

fn cmpCandidateByPreDesc(ctx: CandidateSortCtx, a: t.GameAction, b: t.GameAction) bool {
    return ctx.pre.getScore(a.key64()) > ctx.pre.getScore(b.key64());
}

pub const HybridBudget = struct {
    max_iterations: u32 = 48,
    max_ms: u32 = 35,
    seed: u32 = 1,
    /// When true, ignores wall-clock deadlines so execution is 100% deterministic across machines/speeds.
    ignore_deadline: bool = false,
};

pub fn chooseHybridAction(
    ws: *HybridWorkspace,
    obs: *const det.PlayerObservation,
    legal_actions: []const t.GameAction,
    budget: HybridBudget,
) t.GameAction {
    if (legal_actions.len == 1) return legal_actions[0];

    const start_ns = std.time.nanoTimestamp();
    const hard_deadline_ns = start_ns + @as(i128, @max(1, budget.max_ms)) * 1_000_000;

    if (obs.phase != .action and obs.phase != .pending_ambush) {
        const det_state = det.determinizeObservation(obs, budget.seed, false);
        return greedy.chooseSetupOrRegroupAction(&det_state, legal_actions) orelse legal_actions[0];
    }

    // Step A-1: Sound Ballistic Lock Prover
    if (obs.phase == .action) {
        const opp_col = &cd.CARDS[obs.opponent.colony_card_num_id];
        const opp_col_hp: i16 = (if (opp_col.card_type == .colony) opp_col.hp else 30) - obs.opponent.colony_damage;
        var board_atk: i16 = 0;
        for (obs.self.surface[0..obs.self.surface_len]) |*u| {
            const m = &cd.CARDS[u.card_num_id];
            const base: i16 = if (m.card_type == .unit or m.card_type == .director) m.atk else 0;
            board_atk += base + u.plus_one_counters + u.temp_atk_mod;
        }
        for (obs.self.orbital[0..obs.self.orbital_len]) |*u| {
            const m = &cd.CARDS[u.card_num_id];
            const base: i16 = if (m.card_type == .unit or m.card_type == .director) m.atk else 0;
            board_atk += base + u.plus_one_counters + u.temp_atk_mod;
        }

        if (opp_col_hp <= 12 or opp_col_hp <= board_atk * 2 + 4) {
            const lock_budget_ms: u32 = @max(5, @min(120, budget.max_ms / 4));
            const _t_blp = std.time.nanoTimestamp();
            const lock_res = blp.proveBallisticLock(&ws.blp_tt, obs, 6, lock_budget_ms, budget.ignore_deadline);
            ws.prof_blp_ns += @intCast(std.time.nanoTimestamp() - _t_blp);
            ws.prof_blp_calls += 1;
            if (lock_res.is_ballistic_lock) {
                if (lock_res.first_action) |fa| {
                    const lock_key = fa.key64();
                    for (legal_actions) |la| {
                        if (la.key64() == lock_key) return la;
                    }
                    return fa;
                }
            }
        }
    }

    // Step A-2: Tactical Lethal & Survival Pre-Check
    const rem_ms_raw = @divFloor(hard_deadline_ns - std.time.nanoTimestamp(), 1_000_000);
    const rem_ms: i128 = @max(4, @min(@as(i128, @intCast(budget.max_ms / 4)), @min(35, rem_ms_raw)));
    const pre_deadline_ns = std.time.nanoTimestamp() + rem_ms * 1_000_000;
    const _t_pre = std.time.nanoTimestamp();
    const pre_check = runTacticalPreCheck(obs, legal_actions, budget.seed, pre_deadline_ns, budget.ignore_deadline);
    ws.prof_pre_ns += @intCast(std.time.nanoTimestamp() - _t_pre);

    if (pre_check.forced_win_action) |fwa| {
        return fwa;
    }

    var candidates = pre_check.surviving;
    std.sort.insertion(t.GameAction, candidates.sliceMut(), CandidateSortCtx{ .pre = &pre_check }, cmpCandidateByPreDesc);
    if (candidates.len == 1) return candidates.items[0];

    // Step B & C: Single-Observer ISMCTS with flat arena & stepInPlace rollouts
    ws.reset();
    var master_rng = prng.seedPrng(budget.seed ^ 0x51f15e53);
    const max_round: u16 = obs.round + ISMCTS_MAX_ROLLOUT_ROUNDS;
    const max_iters: u32 = @max(1, budget.max_iterations);

    const PathEntry = struct {
        node_idx: u32,
        acting_player: t.PlayerId,
    };

    var iter: u32 = 0;
    while (iter < max_iters) : (iter += 1) {
        if (!budget.ignore_deadline and iter > 0 and std.time.nanoTimestamp() >= hard_deadline_ns) {
            break;
        }

        const iter_seed = prng.nextUint32(&master_rng);
        const _t_det = std.time.nanoTimestamp();
        var state = det.determinizeObservation(obs, iter_seed, false);
        ws.prof_det_ns += @intCast(std.time.nanoTimestamp() - _t_det);
        const _t_tree = std.time.nanoTimestamp();
        var iter_rng = prng.seedPrng(iter_seed ^ 0x9e3779b9);

        var path: [64]PathEntry = undefined;
        var path_len: usize = 0;
        var node_idx: u32 = 0;

        // 1. Selection & Expansion
        while (state.phase != .game_over and state.round <= max_round) {
            var legal_buf: t.ActionList = undefined;
            const legal_slice: []const t.GameAction = if (node_idx == 0)
                candidates.slice()
            else blk: {
                eng.getLegalActionsInto(&state, &legal_buf);
                break :blk legal_buf.slice();
            };
            if (legal_slice.len == 0) break;

            var untried: [t.MAX_LEGAL_ACTIONS]t.GameAction = undefined;
            var untried_len: usize = 0;
            for (legal_slice) |act| {
                if (ws.findChild(node_idx, act.key64()) == null) {
                    untried[untried_len] = act;
                    untried_len += 1;
                }
            }

            const acting_player = state.active_player;

            if (untried_len > 0) {
                const chosen = if (node_idx == 0)
                    untried[0]
                else
                    untried[prng.nextInt(&iter_rng, untried_len)];
                const child_idx = ws.addChild(node_idx, chosen.key64());
                eng.stepInPlace(&state, chosen);
                if (path_len < path.len) {
                    path[path_len] = .{ .node_idx = child_idx, .acting_player = acting_player };
                    path_len += 1;
                }
                break;
            }

            var best_action = legal_slice[0];
            var best_child_idx = ws.findChild(node_idx, best_action.key64()).?;
            var best_ucb: f64 = -std.math.inf(f64);

            for (legal_slice) |act| {
                const cidx = ws.findChild(node_idx, act.key64()).?;
                const child = &ws.nodes[cidx];
                child.avail_count += 1;

                const mean: f64 = if (child.visits > 0)
                    child.total_reward / @as(f64, @floatFromInt(child.visits))
                else
                    0.0;
                const explore: f64 = if (child.visits > 0)
                    ISMCTS_EXPLORATION_C * @sqrt(@log(@as(f64, @floatFromInt(child.avail_count))) / @as(f64, @floatFromInt(child.visits)))
                else
                    10.0;
                const ucb = mean + explore;
                if (ucb > best_ucb) {
                    best_ucb = ucb;
                    best_action = act;
                    best_child_idx = cidx;
                }
            }

            eng.stepInPlace(&state, best_action);
            if (path_len < path.len) {
                path[path_len] = .{ .node_idx = best_child_idx, .acting_player = acting_player };
                path_len += 1;
            }
            node_idx = best_child_idx;
        }

        ws.prof_tree_ns += @intCast(std.time.nanoTimestamp() - _t_tree);
        const _t_roll = std.time.nanoTimestamp();
        // 2. Truncated Rollout (stepInPlace: zero clones!)
        var rollout_plies: usize = 0;
        var rollout_legal: t.ActionList = undefined;
        while (state.phase != .game_over and state.round <= max_round and rollout_plies < ISMCTS_MAX_ROLLOUT_PLIES) {
            eng.getLegalActionsInto(&state, &rollout_legal);
            if (rollout_legal.len == 0) break;
            const rollout_act = greedy.chooseEpsilonGreedyAction(&state, rollout_legal.slice(), &iter_rng, 0.15);
            eng.stepInPlace(&state, rollout_act);
            rollout_plies += 1;
        }

        ws.prof_rollout_ns += @intCast(std.time.nanoTimestamp() - _t_roll);
        // 3. Leaf Evaluation & Backpropagation
        const reward_p0 = eval.evaluateState(&state, 0);
        ws.nodes[0].visits += 1;
        for (path[0..path_len]) |entry| {
            ws.nodes[entry.node_idx].visits += 1;
            ws.nodes[entry.node_idx].total_reward += if (entry.acting_player == 0) reward_p0 else -reward_p0;
        }
    }

    // Select robust child
    var best_action = candidates.items[0];
    var best_visits: i64 = -1;
    var best_mean: f64 = -std.math.inf(f64);
    var best_pre_score: f64 = -std.math.inf(f64);

    for (candidates.slice()) |act| {
        const key = act.key64();
        const cidx_opt = ws.findChild(0, key);
        const visits: i64 = if (cidx_opt) |cidx| @intCast(ws.nodes[cidx].visits) else 0;
        const mean: f64 = if (cidx_opt) |cidx|
            (if (ws.nodes[cidx].visits > 0) ws.nodes[cidx].total_reward / @as(f64, @floatFromInt(ws.nodes[cidx].visits)) else -std.math.inf(f64))
        else
            -std.math.inf(f64);
        const pre_score = pre_check.getScore(key);

        if (visits > best_visits or
            (visits == best_visits and mean > best_mean) or
            (visits == best_visits and mean == best_mean and pre_score > best_pre_score))
        {
            best_visits = visits;
            best_mean = mean;
            best_pre_score = pre_score;
            best_action = act;
        }
    }

    return best_action;
}
