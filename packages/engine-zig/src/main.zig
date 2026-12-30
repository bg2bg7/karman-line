const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const det = @import("determinize.zig");
const greedy = @import("greedy.zig");
const hybrid = @import("hybrid.zig");
const evolve = @import("evolve.zig");
const evolve_mono = @import("evolve_mono.zig");

fn formatActionTag(buf: []u8, a: t.GameAction) []const u8 {
    var fbs = std.io.fixedBufferStream(buf);
    const w = fbs.writer();
    switch (a.action_type) {
        .keep_hand => w.writeAll("KH") catch {},
        .mulligan => {
            w.writeAll("MU:") catch {};
            var first = true;
            var i: u4 = 0;
            while (i < 12) : (i += 1) {
                if ((a.mulligan_mask & (@as(u16, 1) << i)) != 0) {
                    if (!first) w.writeByte(',') catch {};
                    first = false;
                    w.print("{d}", .{i}) catch {};
                }
            }
        },
        .setup_resource => w.print("SR:{d},{d}", .{ a.idx0, a.idx1 }) catch {},
        .discard_card => w.print("DC:{d}", .{a.idx0}) catch {},
        .regroup_resource => w.print("RR:{d}", .{a.idx0}) catch {},
        .skip_resource => w.writeAll("SKR") catch {},
        .deploy_director => w.writeAll("DD") catch {},
        .claim_priority => w.writeAll("CP") catch {},
        .pass => w.writeAll("PA") catch {},
        .skip_ambush => w.writeAll("SKA") catch {},
        .play_card => {
            w.print("PC:{d}:", .{a.idx0}) catch {};
            writeTargets(w, a.targets[0..a.targets_len]);
            w.writeByte(':') catch {};
            if (a.has_optional_cost) w.print("{d}", .{a.optional_cost_uid}) catch {};
        },
        .attack => {
            w.print("AT:{d}:", .{a.attacker_uid}) catch {};
            if (a.defender.kind == .colony) {
                w.writeByte('C') catch {};
            } else {
                w.print("U{d}", .{a.defender.uid}) catch {};
            }
            w.writeByte(':') catch {};
            writeTargets(w, a.targets[0..a.targets_len]);
            w.writeByte(':') catch {};
            if (a.has_optional_cost) w.print("{d}", .{a.optional_cost_uid}) catch {};
            w.print(":{d}", .{@as(u8, if (a.take_optional) 1 else 0)}) catch {};
        },
        .ambush_attack => {
            w.print("AA:{d}:", .{a.defender.uid}) catch {};
            writeTargets(w, a.targets[0..a.targets_len]);
            w.writeByte(':') catch {};
            if (a.has_optional_cost) w.print("{d}", .{a.optional_cost_uid}) catch {};
            w.print(":{d}", .{@as(u8, if (a.take_optional) 1 else 0)}) catch {};
        },
        .activate_director => {
            w.writeAll("AD:") catch {};
            writeTargets(w, a.targets[0..a.targets_len]);
            w.writeByte(':') catch {};
            if (a.has_optional_cost) w.print("{d}", .{a.optional_cost_uid}) catch {};
        },
    }
    return fbs.getWritten();
}

fn writeTargets(w: anytype, targets: []const t.TargetRef) void {
    for (targets, 0..) |tr, i| {
        if (i > 0) w.writeByte(',') catch {};
        switch (tr.kind) {
            .unit => w.print("U{d}", .{tr.uid}) catch {},
            .colony => w.print("C{d}", .{tr.player}) catch {},
            .enemy_resource => w.writeByte('R') catch {},
        }
    }
}

const ParityCase = struct {
    bot: []const u8,
    deckA: usize,
    deckB: usize,
    seed: u32,
    maxIterations: u32,
    winner: ?u8,
    round: u16,
    ply: u32,
    p0Dmg: i16,
    p1Dmg: i16,
    rng: [4]u32,
    elapsedMs: f64,
    actions: [][]const u8,
};

fn runParityCheck(alloc: std.mem.Allocator) !void {
    const data = try std.fs.cwd().readFileAlloc(alloc, "parity-baseline.json", 64 * 1024 * 1024);
    defer alloc.free(data);

    const parsed = try std.json.parseFromSlice([]ParityCase, alloc, data, .{ .ignore_unknown_fields = true });
    defer parsed.deinit();

    const ws = try alloc.create(hybrid.HybridWorkspace);
    defer alloc.destroy(ws);
    ws.* = .{};

    const bots = [_][]const u8{ "random", "greedy", "hybrid" };
    var total_failed: usize = 0;

    for (bots) |bot_name| {
        var passed: usize = 0;
        var failed: usize = 0;
        var ts_total_ms: f64 = 0.0;
        ws.resetProfile();
        var timer = try std.time.Timer.start();

        for (parsed.value) |c| {
            if (!std.mem.eql(u8, c.bot, bot_name)) continue;
            ts_total_ms += c.elapsedMs;
            var state = st.createMatch(&cd.STARTER_DECKS[c.deckA], &cd.STARTER_DECKS[c.deckB], c.seed, true);
            var mismatch = false;
            var step_idx: usize = 0;
            var tag_buf: [128]u8 = undefined;

            while (state.phase != .game_over and state.ply < 600) {
                const active = state.active_player;
                const legal = eng.getLegalActions(&state);
                if (legal.len == 0) break;
                const action_seed = prng.jsActionSeed(c.seed, state.ply, active);

                const chosen = blk: {
                    if (std.mem.eql(u8, bot_name, "random")) {
                        if (legal.len == 1) break :blk legal.items[0];
                        var brng = prng.seedPrng(action_seed);
                        break :blk legal.items[prng.nextInt(&brng, legal.len)];
                    } else if (std.mem.eql(u8, bot_name, "greedy")) {
                        const obs = det.redactStateForPlayer(&state, active);
                        break :blk greedy.chooseGreedyAction(&obs, legal.slice(), action_seed);
                    } else {
                        const obs = det.redactStateForPlayer(&state, active);
                        break :blk hybrid.chooseHybridAction(ws, &obs, legal.slice(), .{
                            .max_iterations = c.maxIterations,
                            .max_ms = 60000,
                            .seed = action_seed,
                            .ignore_deadline = true,
                        });
                    }
                };

                const tag = formatActionTag(&tag_buf, chosen);
                if (step_idx >= c.actions.len or !std.mem.eql(u8, tag, c.actions[step_idx])) {
                    std.debug.print("MISMATCH {s} seed={d} ply={d} phase={s}: zig='{s}' ts='{s}'\n", .{
                        bot_name,
                        c.seed,
                        state.ply,
                        @tagName(state.phase),
                        tag,
                        if (step_idx < c.actions.len) c.actions[step_idx] else "<EOF>",
                    });
                    mismatch = true;
                    break;
                }
                eng.stepInPlace(&state, chosen);
                step_idx += 1;
            }

            if (!mismatch) {
                const w_match = (state.winner == null and c.winner == null) or
                    (state.winner != null and c.winner != null and state.winner.? == c.winner.?);
                const all_match = w_match and state.round == c.round and state.ply == c.ply and
                    state.players[0].colony_damage == c.p0Dmg and state.players[1].colony_damage == c.p1Dmg and
                    std.mem.eql(u32, &state.rng, &c.rng);
                if (all_match) {
                    passed += 1;
                } else {
                    std.debug.print("FINAL MISMATCH {s} seed={d}: zig(w={?},r={d},ply={d},dmg={d}/{d}) ts(w={?},r={d},ply={d},dmg={d}/{d})\n", .{
                        bot_name,
                        c.seed,
                        state.winner,
                        state.round,
                        state.ply,
                        state.players[0].colony_damage,
                        state.players[1].colony_damage,
                        c.winner,
                        c.round,
                        c.ply,
                        c.p0Dmg,
                        c.p1Dmg,
                    });
                    failed += 1;
                }
            } else {
                failed += 1;
            }
        }

        const zig_ms = @as(f64, @floatFromInt(timer.read())) / 1_000_000.0;
        const speedup = if (zig_ms > 0) ts_total_ms / zig_ms else 0.0;
        std.debug.print("{s: <7}: {d}/{d} IDENTICAL | Zig {d:.2}ms vs TS {d:.1}ms ({d:.1}x faster)\n", .{
            bot_name,
            passed,
            passed + failed,
            zig_ms,
            ts_total_ms,
            speedup,
        });
        if (std.mem.eql(u8, bot_name, "hybrid")) {
            std.debug.print("  PROFILE: BLP={d:.1}ms ({d} calls) | PreCheck={d:.1}ms | Det={d:.1}ms | Tree={d:.1}ms | Rollout={d:.1}ms | GameState={d}B\n", .{
                @as(f64, @floatFromInt(ws.prof_blp_ns)) / 1e6,
                ws.prof_blp_calls,
                @as(f64, @floatFromInt(ws.prof_pre_ns)) / 1e6,
                @as(f64, @floatFromInt(ws.prof_det_ns)) / 1e6,
                @as(f64, @floatFromInt(ws.prof_tree_ns)) / 1e6,
                @as(f64, @floatFromInt(ws.prof_rollout_ns)) / 1e6,
                @sizeOf(t.GameState),
            });
        }
        total_failed += failed;
    }

    if (total_failed > 0) std.process.exit(1);
}

const PairTask = struct {
    deck_a: usize,
    deck_b: usize,
    seeds: u32,
    base_seed: u32,
    bot_kind: enum { greedy, hybrid },
    max_iters: u32,
};

const PairResult = struct {
    wins_a: u32 = 0,
    wins_b: u32 = 0,
    total_rounds: u64 = 0,
};

fn runPairWorker(task: PairTask, out: *PairResult) void {
    var ws = hybrid.HybridWorkspace{};
    var w_a: u32 = 0;
    var w_b: u32 = 0;
    var rounds: u64 = 0;

    var s: u32 = 0;
    while (s < task.seeds) : (s += 1) {
        const seed = task.base_seed + s;
        for (0..2) |seat| {
            const p0 = if (seat == 0) task.deck_a else task.deck_b;
            const p1 = if (seat == 0) task.deck_b else task.deck_a;
            var state = st.createMatch(&cd.STARTER_DECKS[p0], &cd.STARTER_DECKS[p1], seed, true);
            while (state.phase != .game_over and state.ply < 600) {
                const active = state.active_player;
                const legal = eng.getLegalActions(&state);
                if (legal.len == 0) break;
                const action_seed = prng.jsActionSeed(seed, state.ply, active);
                const obs = det.redactStateForPlayer(&state, active);
                const chosen = if (task.bot_kind == .greedy)
                    greedy.chooseGreedyAction(&obs, legal.slice(), action_seed)
                else
                    hybrid.chooseHybridAction(&ws, &obs, legal.slice(), .{
                        .max_iterations = task.max_iters,
                        .max_ms = 60000,
                        .seed = action_seed,
                        .ignore_deadline = true,
                    });
                eng.stepInPlace(&state, chosen);
            }
            rounds += state.round;
            if (state.winner) |w| {
                const a_won = (seat == 0 and w == 0) or (seat == 1 and w == 1);
                if (a_won) w_a += 1 else w_b += 1;
            }
        }
    }
    out.* = .{ .wins_a = w_a, .wins_b = w_b, .total_rounds = rounds };
}

fn runAll28Benchmark(alloc: std.mem.Allocator, is_hybrid: bool, seeds_per_pair: u32, max_iters: u32) !void {
    const n_decks = cd.STARTER_DECKS.len;
    const n_pairs = (n_decks * (n_decks - 1)) / 2;
    var tasks = try alloc.alloc(PairTask, n_pairs);
    defer alloc.free(tasks);
    var results = try alloc.alloc(PairResult, n_pairs);
    defer alloc.free(results);

    var idx: usize = 0;
    for (0..n_decks) |a| {
        for (a + 1..n_decks) |b| {
            tasks[idx] = .{
                .deck_a = a,
                .deck_b = b,
                .seeds = seeds_per_pair,
                .base_seed = if (is_hybrid) 90000 + @as(u32, @intCast(idx)) * 100 else 50000 + @as(u32, @intCast(idx)) * 100,
                .bot_kind = if (is_hybrid) .hybrid else .greedy,
                .max_iters = max_iters,
            };
            idx += 1;
        }
    }

    var pool: std.Thread.Pool = undefined;
    try pool.init(.{ .allocator = alloc });
    defer pool.deinit();

    var wg: std.Thread.WaitGroup = .{};
        var timer = try std.time.Timer.start();

    for (0..n_pairs) |i| {
        pool.spawnWg(&wg, runPairWorker, .{ tasks[i], &results[i] });
    }
    pool.waitAndWork(&wg);

    const elapsed_s = @as(f64, @floatFromInt(timer.read())) / 1_000_000_000.0;
    const total_games = n_pairs * seeds_per_pair * 2;
    std.debug.print("\n=== Zig All-28 {s} ({d} games, {d} iters, {d} threads) in {d:.3}s ({d:.1} games/sec) ===\n", .{
        if (is_hybrid) "HYBRID" else "GREEDY",
        total_games,
        max_iters,
        pool.threads.len,
        elapsed_s,
        @as(f64, @floatFromInt(total_games)) / elapsed_s,
    });

    var wins = [_]u32{0} ** cd.STARTER_DECKS.len;
    var losses = [_]u32{0} ** cd.STARTER_DECKS.len;
    for (0..n_pairs) |i| {
        wins[tasks[i].deck_a] += results[i].wins_a;
        losses[tasks[i].deck_a] += results[i].wins_b;
        wins[tasks[i].deck_b] += results[i].wins_b;
        losses[tasks[i].deck_b] += results[i].wins_a;
    }
    for (0..n_decks) |d| {
        const g = wins[d] + losses[d];
        const wr = if (g > 0) @as(f64, @floatFromInt(wins[d])) * 100.0 / @as(f64, @floatFromInt(g)) else 0.0;
        std.debug.print("  {s: <32} {d: >3}-{d: <3} ({d:.1}%)\n", .{ cd.STARTER_DECKS[d].name, wins[d], losses[d], wr });
    }

    if (is_hybrid) {
        const mf = try std.fs.cwd().createFile("starter-matchup-matrix.json", .{});
        defer mf.close();
        const mw = mf.writer();
        try mw.print("{{\"gamesPerPair\":{d},\"totalGames\":{d},\"maxIters\":{d},\"decks\":[", .{
            seeds_per_pair * 2,
            total_games,
            max_iters,
        });
        for (0..n_decks) |d| {
            if (d > 0) try mw.writeByte(',');
            try mw.print("{{\"id\":\"{s}\",\"wins\":{d},\"losses\":{d}}}", .{ cd.STARTER_DECKS[d].name, wins[d], losses[d] });
        }
        try mw.writeAll("],\"pairs\":[");
        for (0..n_pairs) |i| {
            if (i > 0) try mw.writeByte(',');
            const g = results[i].wins_a + results[i].wins_b;
            const avg_r = if (g > 0) @as(f64, @floatFromInt(results[i].total_rounds)) / @as(f64, @floatFromInt(g)) else 0.0;
            try mw.print("{{\"a\":\"{s}\",\"b\":\"{s}\",\"winsA\":{d},\"winsB\":{d},\"avgRounds\":{d:.2}}}", .{
                cd.STARTER_DECKS[tasks[i].deck_a].name,
                cd.STARTER_DECKS[tasks[i].deck_b].name,
                results[i].wins_a,
                results[i].wins_b,
                avg_r,
            });
        }
        try mw.writeAll("]}\n");
    }
}

pub fn main() !void {
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    defer _ = gpa.deinit();
    const alloc = gpa.allocator();

    const args = try std.process.argsAlloc(alloc);
    defer std.process.argsFree(alloc, args);

    if (args.len >= 2 and std.mem.eql(u8, args[1], "bench-greedy")) {
        const seeds: u32 = if (args.len >= 3) try std.fmt.parseInt(u32, args[2], 10) else 50;
        try runAll28Benchmark(alloc, false, seeds, 1);
    } else if (args.len >= 2 and std.mem.eql(u8, args[1], "bench-hybrid")) {
        const seeds: u32 = if (args.len >= 3) try std.fmt.parseInt(u32, args[2], 10) else 10;
        const iters: u32 = if (args.len >= 4) try std.fmt.parseInt(u32, args[3], 10) else 48;
        try runAll28Benchmark(alloc, true, seeds, iters);
    } else if (args.len >= 2 and std.mem.eql(u8, args[1], "test-focus")) {
        const jpath: []const u8 = if (args.len >= 3) args[2] else "focus-decks.json";
        const seeds: u32 = if (args.len >= 4) try std.fmt.parseInt(u32, args[3], 10) else 8;
        const iters: u32 = if (args.len >= 5) try std.fmt.parseInt(u32, args[4], 10) else 24;
        try evolve.runFocusTest(alloc, jpath, seeds, iters);
    } else if (args.len >= 2 and std.mem.eql(u8, args[1], "evolve-mono-5hr")) {
        const secs: u64 = if (args.len >= 3) try std.fmt.parseInt(u64, args[2], 10) else 18000;
        const screen_iters: u32 = if (args.len >= 4) try std.fmt.parseInt(u32, args[3], 10) else 24;
        const gate_iters: u32 = if (args.len >= 5) try std.fmt.parseInt(u32, args[4], 10) else 48;
        const seed: u32 = if (args.len >= 6) try std.fmt.parseInt(u32, args[5], 10) else 2026;
        const apex_path: []const u8 = if (args.len >= 7) args[6] else "apex-benchmarks.json";
        const ckpt_path: []const u8 = if (args.len >= 8) args[7] else "evolve-mono-5hr-checkpoint.json";
        const val_seeds: u32 = if (args.len >= 9) try std.fmt.parseInt(u32, args[8], 10) else 10;
        try evolve_mono.runMono5HrEvolution(alloc, secs, screen_iters, gate_iters, seed, apex_path, ckpt_path, val_seeds);
    } else if (args.len >= 2 and std.mem.eql(u8, args[1], "evolve-mono")) {
        const secs: u64 = if (args.len >= 3) try std.fmt.parseInt(u64, args[2], 10) else 240;
        const iters: u32 = if (args.len >= 4) try std.fmt.parseInt(u32, args[3], 10) else 24;
        const seed: u32 = if (args.len >= 5) try std.fmt.parseInt(u32, args[4], 10) else 101;
        try evolve.runMonoEvolution(alloc, secs, iters, seed);
    } else if (args.len >= 2 and std.mem.eql(u8, args[1], "evolve")) {
        const secs: u64 = if (args.len >= 3) try std.fmt.parseInt(u64, args[2], 10) else 300;
        const iters: u32 = if (args.len >= 4) try std.fmt.parseInt(u32, args[3], 10) else 24;
        const seed: u32 = if (args.len >= 5) try std.fmt.parseInt(u32, args[4], 10) else 42;
        const ckpt: []const u8 = if (args.len >= 6) args[5] else "evolve-checkpoint.json";
        try evolve.runEvolution(alloc, secs, iters, seed, ckpt);
    } else {
        try runParityCheck(alloc);
    }
}
