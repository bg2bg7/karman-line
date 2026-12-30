const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const det = @import("determinize.zig");
const hybrid = @import("hybrid.zig");

const N_MONO: usize = cd.STARTER_DECKS.len; // 8 mono-Doctrine starters
const N_APEX: usize = 5; // 5 fixed Apex Dual-Doctrine benchmarks
const N_FIELD: usize = (N_MONO - 1) + N_APEX; // 12 field opponents per shell
const ARCHIVE_SIZE: usize = 4; // #1 champ + 3 diverse runner-ups
const MUTANTS_PER_SHELL: usize = 4; // 32 mutants/gen
const MAX_COPIES: u8 = 3;
const DECK_SIZE: usize = 40;
const MAX_NEU_STN: usize = 9;
const MIN_ARCHIVE_DIST: usize = 6; // minimum card-slot distance for diverse runner-ups

const ShellInfo = struct {
    name: []const u8,
    director_id: u16,
    colony_id: u16,
    zero_pen_cards: [cd.NUM_CARDS]u16 = undefined,
    zero_pen_len: usize = 0,
    doctrine_cards: [cd.NUM_CARDS]u16 = undefined,
    doctrine_len: usize = 0,
};

const DeckGenome = struct {
    shell_idx: usize = 0,
    colony_id: u16 = 0,
    director_id: u16 = 0,
    cards: [DECK_SIZE]u16 = undefined,
    gen_born: u32 = 0,
    promotions: u32 = 0,

    fn toDeckConfig(self: *const DeckGenome, name: []const u8) t.DeckConfig {
        return .{
            .name = name,
            .colony_num_id = self.colony_id,
            .director_num_id = self.director_id,
            .main_deck = self.cards,
        };
    }

    fn countCopies(self: *const DeckGenome, cid: u16) u8 {
        var c: u8 = 0;
        for (self.cards) |x| {
            if (x == cid) c += 1;
        }
        return c;
    }

    fn countNeuStn(self: *const DeckGenome) usize {
        var c: usize = 0;
        for (self.cards) |cid| {
            if (isNeuOrStn(cid)) c += 1;
        }
        return c;
    }

    fn sortCards(self: *DeckGenome) void {
        std.mem.sort(u16, &self.cards, {}, std.sort.asc(u16));
    }
};

const CardTel = struct {
    in_deck_games: u32 = 0,
    in_deck_wins: u32 = 0,
    oh_games: u32 = 0,
    oh_wins: u32 = 0,
    played_games: u32 = 0,
    played_wins: u32 = 0,
};

const ShellTel = struct {
    cards: [cd.NUM_CARDS]CardTel = [_]CardTel{.{}} ** cd.NUM_CARDS,

    fn mergeFrom(self: *ShellTel, other: *const ShellTel) void {
        for (0..cd.NUM_CARDS) |i| {
            self.cards[i].in_deck_games += other.cards[i].in_deck_games;
            self.cards[i].in_deck_wins += other.cards[i].in_deck_wins;
            self.cards[i].oh_games += other.cards[i].oh_games;
            self.cards[i].oh_wins += other.cards[i].oh_wins;
            self.cards[i].played_games += other.cards[i].played_games;
            self.cards[i].played_wins += other.cards[i].played_wins;
        }
    }

    fn decayHalf(self: *ShellTel) void {
        for (0..cd.NUM_CARDS) |i| {
            self.cards[i].in_deck_games >>= 1;
            self.cards[i].in_deck_wins >>= 1;
            self.cards[i].oh_games >>= 1;
            self.cards[i].oh_wins >>= 1;
            self.cards[i].played_games >>= 1;
            self.cards[i].played_wins >>= 1;
        }
    }

    fn ohIwd(self: *const ShellTel, cid: u16) f64 {
        const cs = self.cards[cid];
        if (cs.oh_games < 8 or cs.in_deck_games <= cs.oh_games + 8) return 0.0;
        const oh_wr = @as(f64, @floatFromInt(cs.oh_wins)) / @as(f64, @floatFromInt(cs.oh_games));
        const not_oh_wr = @as(f64, @floatFromInt(cs.in_deck_wins - cs.oh_wins)) /
            @as(f64, @floatFromInt(cs.in_deck_games - cs.oh_games));
        return (oh_wr - not_oh_wr) * 100.0;
    }
};

fn cardDoctrine(cid: u16) ?t.Aspect {
    const c = &cd.CARDS[cid];
    var i: usize = 0;
    while (i < c.aspects_len) : (i += 1) {
        if (!c.aspects[i].isStance()) return c.aspects[i];
    }
    return null;
}

/// Returns true for NEU-* (0 aspects) and STN-* (Stance-only, no Doctrine aspect).
fn isNeuOrStn(cid: u16) bool {
    return cardDoctrine(cid) == null;
}

fn cardIdToNumId(id: []const u8) u16 {
    for (0..cd.NUM_CARDS) |i| {
        if (std.mem.eql(u8, cd.CARDS[i].id, id)) return @intCast(i);
    }
    return 0;
}

/// Multiset L1 distance / 2 = number of card slots that differ between two sorted 40-card decks.
fn deckSlotDistance(a: *const DeckGenome, b: *const DeckGenome) usize {
    var ca = [_]u8{0} ** cd.NUM_CARDS;
    var cb = [_]u8{0} ** cd.NUM_CARDS;
    for (a.cards) |c| ca[c] += 1;
    for (b.cards) |c| cb[c] += 1;
    var diff: usize = 0;
    for (0..cd.NUM_CARDS) |i| {
        if (ca[i] > cb[i]) diff += ca[i] - cb[i];
    }
    return diff;
}

fn deckAvgCost(g: *const DeckGenome) f64 {
    var sum: u32 = 0;
    for (g.cards) |cid| sum += cd.CARDS[cid].cost;
    return @as(f64, @floatFromInt(sum)) / @as(f64, @floatFromInt(DECK_SIZE));
}

fn pickValidCard(
    shell: *const ShellInfo,
    genome: *const DeckGenome,
    target_cost: i16,
    allow_neu_stn: bool,
    rng: *prng.RngState,
) ?u16 {
    const can_neu = allow_neu_stn and genome.countNeuStn() < MAX_NEU_STN;
    const pool = if (can_neu) shell.zero_pen_cards[0..shell.zero_pen_len] else shell.doctrine_cards[0..shell.doctrine_len];
    if (pool.len == 0) return null;

    var cands: [cd.NUM_CARDS]u16 = undefined;
    var weights: [cd.NUM_CARDS]u32 = undefined;
    var cands_len: usize = 0;
    var total_w: u32 = 0;

    for (pool) |cid| {
        if (genome.countCopies(cid) >= MAX_COPIES) continue;
        if (!can_neu and isNeuOrStn(cid)) continue;
        const c_cost: i16 = @as(i16, cd.CARDS[cid].cost);
        if (target_cost < 0 or @abs(c_cost - target_cost) <= 1) {
            const w: u32 = if (isNeuOrStn(cid)) 1 else 3;
            cands[cands_len] = cid;
            weights[cands_len] = w;
            total_w += w;
            cands_len += 1;
        }
    }
    if (cands_len == 0) {
        for (pool) |cid| {
            if (genome.countCopies(cid) >= MAX_COPIES) continue;
            if (!can_neu and isNeuOrStn(cid)) continue;
            const w: u32 = if (isNeuOrStn(cid)) 1 else 3;
            cands[cands_len] = cid;
            weights[cands_len] = w;
            total_w += w;
            cands_len += 1;
        }
    }
    if (cands_len == 0 or total_w == 0) return null;
    var r: u32 = @intCast(prng.nextInt(rng, total_w));
    for (0..cands_len) |i| {
        if (r < weights[i]) return cands[i];
        r -= weights[i];
    }
    return cands[cands_len - 1];
}

/// Hard invariant repair: guarantees NEU+STN <= MAX_NEU_STN, copies <= MAX_COPIES, and 0 penalty.
fn enforceInvariants(g: *DeckGenome, shell: *const ShellInfo, rng: *prng.RngState) void {
    // 1. Repair any >MAX_COPIES or >0 penalty
    var counts = [_]u8{0} ** cd.NUM_CARDS;
    for (&g.cards) |*slot| {
        const cid = slot.*;
        const bad_pen = st.computeAspectPenaltyForPool(shell.colony_id, shell.director_id, cid) != 0;
        if (bad_pen or counts[cid] >= MAX_COPIES) {
            if (pickValidCard(shell, g, -1, false, rng)) |rep| {
                slot.* = rep;
                counts[rep] += 1;
            }
        } else {
            counts[cid] += 1;
        }
    }
    // 2. Repair NEU+STN > MAX_NEU_STN
    while (g.countNeuStn() > MAX_NEU_STN) {
        var neu_indices: [DECK_SIZE]usize = undefined;
        var neu_len: usize = 0;
        for (g.cards, 0..) |cid, idx| {
            if (isNeuOrStn(cid)) {
                neu_indices[neu_len] = idx;
                neu_len += 1;
            }
        }
        if (neu_len == 0) break;
        const drop_idx = neu_indices[prng.nextInt(rng, neu_len)];
        const drop_cost: i16 = @as(i16, cd.CARDS[g.cards[drop_idx]].cost);
        const rep = pickValidCard(shell, g, drop_cost, false, rng) orelse
            pickValidCard(shell, g, -1, false, rng) orelse break;
        g.cards[drop_idx] = rep;
    }
    g.sortCards();
}

fn buildDiverseSeed(shell_idx: usize, shell: *const ShellInfo, tel: ?*const ShellTel, rng: *prng.RngState) DeckGenome {
    var g = DeckGenome{
        .shell_idx = shell_idx,
        .colony_id = shell.colony_id,
        .director_id = shell.director_id,
        .gen_born = 0,
    };
    @memset(&g.cards, shell.doctrine_cards[0]);

    const targets = [_]i16{ 1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 5, 1, 2, 3, 4 };
    var filled: usize = 0;
    var t_idx: usize = 0;
    var counts = [_]u8{0} ** cd.NUM_CARDS;
    var neu_used: usize = 0;

    while (filled < DECK_SIZE) : (t_idx += 1) {
        const tc = targets[t_idx % targets.len];
        var best_cid: ?u16 = null;
        if (tel) |st_tel| {
            // UCB-weighted pick from 0-penalty pool
            var best_score: f64 = -1e9;
            for (shell.zero_pen_cards[0..shell.zero_pen_len]) |cid| {
                if (counts[cid] >= MAX_COPIES) continue;
                if (isNeuOrStn(cid) and neu_used >= MAX_NEU_STN) continue;
                const c_cost: i16 = @as(i16, cd.CARDS[cid].cost);
                const cost_bonus: f64 = if (@abs(c_cost - tc) <= 1) 3.0 else 0.0;
                const cs = st_tel.cards[cid];
                const ucb: f64 = if (cs.oh_games < 15) 6.0 else st_tel.ohIwd(cid);
                const noise: f64 = @as(f64, @floatFromInt(prng.nextInt(rng, 1000))) * 0.012;
                const sc = ucb + cost_bonus + noise;
                if (sc > best_score) {
                    best_score = sc;
                    best_cid = cid;
                }
            }
        }
        const cid = best_cid orelse pickValidCard(shell, &g, tc, neu_used < MAX_NEU_STN, rng) orelse shell.doctrine_cards[0];
        const room = MAX_COPIES - counts[cid];
        var want: usize = 2 + prng.nextInt(rng, 2);
        if (isNeuOrStn(cid)) want = @min(want, MAX_NEU_STN - neu_used);
        const add = @min(DECK_SIZE - filled, @min(room, want));
        if (add == 0) continue;
        var k: usize = 0;
        while (k < add) : (k += 1) {
            g.cards[filled] = cid;
            counts[cid] += 1;
            if (isNeuOrStn(cid)) neu_used += 1;
            filled += 1;
        }
    }
    enforceInvariants(&g, shell, rng);
    return g;
}

/// Telemetry-guided + annealed mutation operator with hard NEU+STN <= 9 invariant.
fn mutateMonoSmart(
    archive: *const [ARCHIVE_SIZE]DeckGenome,
    shell: *const ShellInfo,
    tel: *const ShellTel,
    gen: u32,
    progress: f64, // 0.0 -> 1.0 over 5 hours
    rng: *prng.RngState,
) DeckGenome {
    var child = archive[0];
    child.gen_born = gen;

    const roll = prng.nextInt(rng, 100);
    // 35% Telemetry-Guided (drop bottom-IWD card, add high-IWD or under-tested UCB card)
    if (roll < 35) {
        // Find unique cards in deck and score by OH-IWD
        var uniq: [DECK_SIZE]u16 = undefined;
        var scores: [DECK_SIZE]f64 = undefined;
        var ulen: usize = 0;
        for (child.cards) |cid| {
            var seen = false;
            for (uniq[0..ulen]) |u| {
                if (u == cid) {
                    seen = true;
                    break;
                }
            }
            if (!seen) {
                uniq[ulen] = cid;
                const noise = @as(f64, @floatFromInt(prng.nextInt(rng, 100))) * 0.04;
                scores[ulen] = tel.ohIwd(cid) + noise;
                ulen += 1;
            }
        }
        // Pick lowest-scoring card to trim (1-2 copies)
        var worst_i: usize = 0;
        for (1..ulen) |i| {
            if (scores[i] < scores[worst_i]) worst_i = i;
        }
        const drop_cid = uniq[worst_i];
        const drop_cost: i16 = @as(i16, cd.CARDS[drop_cid].cost);

        // Pick best UCB replacement from 0-penalty pool
        const can_neu = child.countNeuStn() < MAX_NEU_STN or isNeuOrStn(drop_cid);
        var best_add: ?u16 = null;
        var best_add_sc: f64 = -1e9;
        for (shell.zero_pen_cards[0..shell.zero_pen_len]) |cid| {
            if (cid == drop_cid or child.countCopies(cid) >= MAX_COPIES) continue;
            if (isNeuOrStn(cid) and !can_neu) continue;
            const cs = tel.cards[cid];
            const ucb: f64 = if (cs.oh_games < 20) 5.5 else tel.ohIwd(cid);
            const curve_fit: f64 = if (@abs(@as(i16, cd.CARDS[cid].cost) - drop_cost) <= 1) 2.5 else 0.0;
            const noise: f64 = @as(f64, @floatFromInt(prng.nextInt(rng, 1000))) * 0.008;
            const sc = ucb + curve_fit + noise;
            if (sc > best_add_sc) {
                best_add_sc = sc;
                best_add = cid;
            }
        }
        if (best_add) |add_cid| {
            const want_swap: u8 = if (progress < 0.5) (1 + @as(u8, @intCast(prng.nextInt(rng, 2)))) else 1;
            var swapped: u8 = 0;
            const max_add = MAX_COPIES - child.countCopies(add_cid);
            for (&child.cards) |*slot| {
                if (slot.* == drop_cid and swapped < want_swap and swapped < max_add) {
                    slot.* = add_cid;
                    swapped += 1;
                }
            }
        }
        enforceInvariants(&child, shell, rng);
        return child;
    }

    // Annealed remaining 65%
    const xover_cut: u32 = if (progress < 0.4) 55 else 42; // 20% early -> 7% late
    const pkg_cut: u32 = if (progress < 0.4) 80 else 58; // 25% early -> 16% late
    const shift_cut: u32 = if (progress < 0.4) 90 else 78; // 10% early -> 20% late

    if (roll < xover_cut) {
        // Crossover with a diverse archive runner-up
        const mate_idx = 1 + prng.nextInt(rng, ARCHIVE_SIZE - 1);
        const mate = &archive[mate_idx];
        var counts = [_]u8{0} ** cd.NUM_CARDS;
        var filled: usize = 0;
        var i: usize = 0;
        while (i < DECK_SIZE) : (i += 1) {
            const pick = if (prng.nextInt(rng, 100) < 65) archive[0].cards[i] else mate.cards[i];
            if (counts[pick] < MAX_COPIES) {
                child.cards[filled] = pick;
                counts[pick] += 1;
                filled += 1;
            }
        }
        while (filled < DECK_SIZE) {
            const cid = pickValidCard(shell, &child, -1, false, rng) orelse shell.doctrine_cards[0];
            if (counts[cid] < MAX_COPIES) {
                child.cards[filled] = cid;
                counts[cid] += 1;
                filled += 1;
            }
        }
    } else if (roll < pkg_cut) {
        // Package swap (2-3 copies)
        const drop_cid = child.cards[prng.nextInt(rng, DECK_SIZE)];
        const drop_cost: i16 = @as(i16, cd.CARDS[drop_cid].cost);
        const can_neu = child.countNeuStn() < MAX_NEU_STN or isNeuOrStn(drop_cid);
        if (pickValidCard(shell, &child, drop_cost, can_neu, rng)) |add_cid| {
            if (add_cid != drop_cid) {
                const max_add = MAX_COPIES - child.countCopies(add_cid);
                var replaced: u8 = 0;
                for (&child.cards) |*slot| {
                    if (slot.* == drop_cid and replaced < max_add) {
                        slot.* = add_cid;
                        replaced += 1;
                    }
                }
            }
        }
    } else if (roll < shift_cut) {
        // Count shift (2-of -> 3-of, trim 1-of)
        const drop_idx = prng.nextInt(rng, DECK_SIZE);
        const drop_cid = child.cards[drop_idx];
        var tries: usize = 0;
        while (tries < 16) : (tries += 1) {
            const cand = child.cards[prng.nextInt(rng, DECK_SIZE)];
            if (cand != drop_cid and child.countCopies(cand) < MAX_COPIES) {
                if (!isNeuOrStn(cand) or isNeuOrStn(drop_cid) or child.countNeuStn() < MAX_NEU_STN) {
                    child.cards[drop_idx] = cand;
                    break;
                }
            }
        }
    } else {
        // Surgical 1-2 card swap
        const num_swaps: usize = if (progress < 0.6) (1 + prng.nextInt(rng, 2)) else 1;
        var s: usize = 0;
        while (s < num_swaps) : (s += 1) {
            const drop_idx = prng.nextInt(rng, DECK_SIZE);
            const drop_cid = child.cards[drop_idx];
            const drop_cost: i16 = @as(i16, cd.CARDS[drop_cid].cost);
            const can_neu = child.countNeuStn() < MAX_NEU_STN or isNeuOrStn(drop_cid);
            if (pickValidCard(shell, &child, drop_cost, can_neu, rng)) |add_cid| {
                child.cards[drop_idx] = add_cid;
            }
        }
    }

    enforceInvariants(&child, shell, rng);
    return child;
}

/// Plays a single Hybrid game and records card telemetry ONLY for `track_side` (0 or 1).
fn playHybridTracked(
    ws: *hybrid.HybridWorkspace,
    deck0: *const t.DeckConfig,
    deck1: *const t.DeckConfig,
    seed: u32,
    max_iters: u32,
    track_side: ?t.PlayerId,
    tel: ?*ShellTel,
) ?t.PlayerId {
    var state = st.createMatch(deck0, deck1, seed, true);
    const tracked = track_side orelse 0;
    const tdeck = if (tracked == 0) deck0 else deck1;

    var in_deck_mask: u128 = 0;
    if (track_side != null) {
        for (tdeck.main_deck) |cid| in_deck_mask |= (@as(u128, 1) << @intCast(cid));
    }
    var oh_mask: u128 = 0;
    var oh_captured = false;
    var played_mask: u128 = 0;

    while (state.phase != .game_over and state.ply < 600) {
        if (!oh_captured and track_side != null and state.phase == .setup_resources) {
            oh_captured = true;
            for (state.players[tracked].hand[0..state.players[tracked].hand_len]) |cid| {
                oh_mask |= (@as(u128, 1) << @intCast(cid));
            }
        }
        const actor = state.active_player;
        var legal: t.ActionList = undefined;
        eng.getLegalActionsInto(&state, &legal);
        if (legal.len == 0) break;

        const action_seed = prng.jsActionSeed(seed, state.ply, actor);
        const obs = det.redactStateForPlayer(&state, actor);
        const action = hybrid.chooseHybridAction(ws, &obs, legal.slice(), .{
            .max_iterations = max_iters,
            .max_ms = 60000,
            .seed = action_seed,
            .ignore_deadline = true,
        });
        if (track_side != null and actor == tracked and action.action_type == .play_card) {
            if (action.idx0 < state.players[actor].hand_len) {
                const cid = state.players[actor].hand[action.idx0];
                played_mask |= (@as(u128, 1) << @intCast(cid));
            }
        }
        eng.stepInPlace(&state, action);
    }

    if (track_side) |ts| {
        if (tel) |out_tel| {
            const won: u32 = if (state.winner == ts) 1 else 0;
            for (0..cd.NUM_CARDS) |id| {
                const bit = (@as(u128, 1) << @intCast(id));
                if ((in_deck_mask & bit) != 0) {
                    out_tel.cards[id].in_deck_games += 1;
                    out_tel.cards[id].in_deck_wins += won;
                    if ((oh_mask & bit) != 0) {
                        out_tel.cards[id].oh_games += 1;
                        out_tel.cards[id].oh_wins += won;
                    }
                    if ((played_mask & bit) != 0) {
                        out_tel.cards[id].played_games += 1;
                        out_tel.cards[id].played_wins += won;
                    }
                }
            }
        }
    }
    return state.winner;
}

const FieldEvalJob = struct {
    cand: t.DeckConfig,
    opps: *const [N_FIELD]t.DeckConfig,
    seeds_per_opp: u32,
    base_seed: u32,
    max_iters: u32,
    record_tel: bool,
};

const FieldEvalRes = struct {
    wins: u32 = 0,
    games: u32 = 0,
    tel: ?*ShellTel = null,
};

fn fieldEvalWorker(job: FieldEvalJob, out: *FieldEvalRes, alloc: std.mem.Allocator) void {
    const ws = alloc.create(hybrid.HybridWorkspace) catch return;
    defer alloc.destroy(ws);
    ws.* = .{};

    var tel: ?*ShellTel = null;
    if (job.record_tel) {
        tel = alloc.create(ShellTel) catch null;
        if (tel) |pt| pt.* = .{};
    }

    var wins: u32 = 0;
    var games: u32 = 0;
    for (job.opps, 0..) |*opp, oi| {
        var s: u32 = 0;
        while (s < job.seeds_per_opp) : (s += 1) {
            const seed = job.base_seed +% @as(u32, @intCast(oi)) *% 1009 +% s *% 37;
            if (playHybridTracked(ws, &job.cand, opp, seed, job.max_iters, if (job.record_tel) 0 else null, tel)) |w| {
                games += 1;
                if (w == 0) wins += 1;
            }
            if (playHybridTracked(ws, opp, &job.cand, seed, job.max_iters, if (job.record_tel) 1 else null, tel)) |w| {
                games += 1;
                if (w == 1) wins += 1;
            }
        }
    }
    out.* = .{ .wins = wins, .games = games, .tel = tel };
}

const ApexJson = struct {
    name: []const u8,
    colony: []const u8,
    director: []const u8,
    cards: [][]const u8,
};

fn loadApexBenchmarks(alloc: std.mem.Allocator, path: []const u8) ![N_APEX]t.DeckConfig {
    const data = try std.fs.cwd().readFileAlloc(alloc, path, 4 * 1024 * 1024);
    defer alloc.free(data);
    const parsed = try std.json.parseFromSlice([]ApexJson, alloc, data, .{ .ignore_unknown_fields = true });
    defer parsed.deinit();
    var out: [N_APEX]t.DeckConfig = undefined;
    for (0..N_APEX) |i| {
        const a = parsed.value[i];
        var deck: [DECK_SIZE]u16 = undefined;
        for (0..DECK_SIZE) |ci| deck[ci] = cardIdToNumId(a.cards[ci]);
        out[i] = .{
            .name = try alloc.dupe(u8, a.name),
            .colony_num_id = cardIdToNumId(a.colony),
            .director_num_id = cardIdToNumId(a.director),
            .main_deck = deck,
        };
    }
    return out;
}

const MonoCheckpoint = struct {
    generation: u32,
    total_games: u64,
    rng: [4]u32,
    gens_since_promo: [N_MONO]u32,
    archive: [N_MONO][ARCHIVE_SIZE]struct {
        cards: [DECK_SIZE]u16,
        gen_born: u32,
        promotions: u32,
    },
};

fn saveMonoCheckpoint(
    path: []const u8,
    gen: u32,
    total_games: u64,
    rng: [4]u32,
    gens_since_promo: [N_MONO]u32,
    archive: *const [N_MONO][ARCHIVE_SIZE]DeckGenome,
) !void {
    var tmp_buf: [256]u8 = undefined;
    const tmp_path = try std.fmt.bufPrint(&tmp_buf, "{s}.tmp", .{path});
    const file = try std.fs.cwd().createFile(tmp_path, .{});
    const w = file.writer();
    try w.print("{{\"generation\":{d},\"total_games\":{d},\"rng\":[{d},{d},{d},{d}],\"gens_since_promo\":[", .{
        gen,
        total_games,
        rng[0],
        rng[1],
        rng[2],
        rng[3],
    });
    for (gens_since_promo, 0..) |gsp, i| {
        if (i > 0) try w.writeByte(',');
        try w.print("{d}", .{gsp});
    }
    try w.writeAll("],\"archive\":[");
    for (0..N_MONO) |si| {
        if (si > 0) try w.writeByte(',');
        try w.writeByte('[');
        for (0..ARCHIVE_SIZE) |ai| {
            if (ai > 0) try w.writeByte(',');
            const g = &archive[si][ai];
            try w.print("{{\"gen_born\":{d},\"promotions\":{d},\"cards\":[", .{ g.gen_born, g.promotions });
            for (g.cards, 0..) |cid, ci| {
                if (ci > 0) try w.writeByte(',');
                try w.print("{d}", .{cid});
            }
            try w.writeAll("]}");
        }
        try w.writeByte(']');
    }
    try w.writeAll("]}\n");
    file.close();
    try std.fs.cwd().rename(tmp_path, path);
}

fn loadMonoCheckpoint(
    alloc: std.mem.Allocator,
    path: []const u8,
    archive: *[N_MONO][ARCHIVE_SIZE]DeckGenome,
    rng: *[4]u32,
    gens_since_promo: *[N_MONO]u32,
) ?struct { gen: u32, total_games: u64 } {
    const data = std.fs.cwd().readFileAlloc(alloc, path, 8 * 1024 * 1024) catch return null;
    defer alloc.free(data);
    const parsed = std.json.parseFromSlice(MonoCheckpoint, alloc, data, .{ .ignore_unknown_fields = true }) catch return null;
    defer parsed.deinit();
    const ck = parsed.value;
    rng.* = ck.rng;
    gens_since_promo.* = ck.gens_since_promo;
    for (0..N_MONO) |si| {
        for (0..ARCHIVE_SIZE) |ai| {
            archive[si][ai].cards = ck.archive[si][ai].cards;
            archive[si][ai].gen_born = ck.archive[si][ai].gen_born;
            archive[si][ai].promotions = ck.archive[si][ai].promotions;
        }
    }
    return .{ .gen = ck.generation, .total_games = ck.total_games };
}

pub fn runMono5HrEvolution(
    alloc: std.mem.Allocator,
    duration_secs: u64,
    screen_iters: u32,
    gate_iters: u32,
    master_seed: u32,
    apex_path: []const u8,
    ckpt_path: []const u8,
    val_seeds: u32,
) !void {
    const apex = try loadApexBenchmarks(alloc, apex_path);
    defer {
        for (apex) |a| alloc.free(a.name);
    }

    var shells: [N_MONO]ShellInfo = undefined;
    var originals: [N_MONO]t.DeckConfig = undefined;
    var archive: [N_MONO][ARCHIVE_SIZE]DeckGenome = undefined;
    var gens_since_promo = [_]u32{0} ** N_MONO;
    var rng = prng.seedPrng(master_seed);

    for (0..N_MONO) |i| {
        const sd = cd.STARTER_DECKS[i];
        originals[i] = sd;
        std.mem.sort(u16, &originals[i].main_deck, {}, std.sort.asc(u16));
        var sh = ShellInfo{
            .name = sd.name,
            .director_id = sd.director_num_id,
            .colony_id = sd.colony_num_id,
        };
        for (0..cd.NUM_CARDS) |id| {
            const card = &cd.CARDS[id];
            if (card.card_type != .unit and card.card_type != .event) continue;
            if (st.computeAspectPenaltyForPool(sd.colony_num_id, sd.director_num_id, @intCast(id)) == 0) {
                sh.zero_pen_cards[sh.zero_pen_len] = @intCast(id);
                sh.zero_pen_len += 1;
                if (!isNeuOrStn(@intCast(id))) {
                    sh.doctrine_cards[sh.doctrine_len] = @intCast(id);
                    sh.doctrine_len += 1;
                }
            }
        }
        shells[i] = sh;

        archive[i][0] = .{
            .shell_idx = i,
            .colony_id = sd.colony_num_id,
            .director_id = sd.director_num_id,
            .cards = sd.main_deck,
            .gen_born = 0,
            .promotions = 0,
        };
        enforceInvariants(&archive[i][0], &shells[i], &rng);
        for (1..ARCHIVE_SIZE) |ai| {
            archive[i][ai] = buildDiverseSeed(i, &shells[i], null, &rng);
        }
    }

    var start_gen: u32 = 1;
    var total_games: u64 = 0;
    if (loadMonoCheckpoint(alloc, ckpt_path, &archive, &rng, &gens_since_promo)) |ck| {
        start_gen = ck.gen + 1;
        total_games = ck.total_games;
        std.debug.print("Resumed mono-5hr from '{s}' at Gen {d} ({d} prior games)\n", .{ ckpt_path, ck.gen, total_games });
    }

    var shell_tels = try alloc.alloc(ShellTel, N_MONO);
    defer alloc.free(shell_tels);
    for (0..N_MONO) |i| shell_tels[i] = .{};

    var pool: std.Thread.Pool = undefined;
    try pool.init(.{ .allocator = alloc });
    defer pool.deinit();

    const start_ns = std.time.nanoTimestamp();
    const deadline_ns = start_ns + @as(i128, duration_secs) * 1_000_000_000;
    var session_games: u64 = 0;

    std.debug.print(
        "=== 8-DECK MONO-DOCTRINE HYBRID TRAINER ===\n" ++
            "Budget: {d}s | Screen/Duel: {d} iters | Stage-3 Gate & Val: {d} iters | Field: 7 Mono + 5 Apex Dual | Cap: NEU+STN<={d} | Threads: {d}\n",
        .{ duration_secs, screen_iters, gate_iters, MAX_NEU_STN, pool.threads.len },
    );

    var gen: u32 = start_gen;
    while (std.time.nanoTimestamp() < deadline_ns) : (gen += 1) {
        const elapsed_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
        const progress = @min(1.0, elapsed_s / @as(f64, @floatFromInt(@max(duration_secs, 1))));

        // Build 12-deck mixed field per shell (other 7 mono champs + 5 fixed Apex Dual-Doctrine decks)
        var fields: [N_MONO][N_FIELD]t.DeckConfig = undefined;
        for (0..N_MONO) |si| {
            var oi: usize = 0;
            for (0..N_MONO) |oj| {
                if (oj == si) continue;
                fields[si][oi] = archive[oj][0].toDeckConfig(shells[oj].name);
                oi += 1;
            }
            for (0..N_APEX) |aj| {
                fields[si][oi] = apex[aj];
                oi += 1;
            }
        }

        // Generate 4 mutants per shell = 32 mutants
        var mutants: [N_MONO * MUTANTS_PER_SHELL]DeckGenome = undefined;
        for (0..N_MONO) |si| {
            for (0..MUTANTS_PER_SHELL) |k| {
                mutants[si * MUTANTS_PER_SHELL + k] = mutateMonoSmart(&archive[si], &shells[si], &shell_tels[si], gen, progress, &rng);
            }
        }

        // STAGE 1: Fast screen — 24 games/mutant (12 opps x 1 seed x 2 sides) at screen_iters
        var s1_jobs: [N_MONO * MUTANTS_PER_SHELL]FieldEvalJob = undefined;
        var s1_res: [N_MONO * MUTANTS_PER_SHELL]FieldEvalRes = undefined;
        {
            var wg: std.Thread.WaitGroup = .{};
            for (0..(N_MONO * MUTANTS_PER_SHELL)) |mi| {
                const si = mi / MUTANTS_PER_SHELL;
                s1_jobs[mi] = .{
                    .cand = mutants[mi].toDeckConfig(shells[si].name),
                    .opps = &fields[si],
                    .seeds_per_opp = 1,
                    .base_seed = 100000 +% gen *% 7919 +% @as(u32, @intCast(mi)) *% 97,
                    .max_iters = screen_iters,
                    .record_tel = true,
                };
                pool.spawnWg(&wg, fieldEvalWorker, .{ s1_jobs[mi], &s1_res[mi], alloc });
            }
            pool.waitAndWork(&wg);
            for (0..(N_MONO * MUTANTS_PER_SHELL)) |mi| {
                const si = mi / MUTANTS_PER_SHELL;
                session_games += s1_res[mi].games;
                if (s1_res[mi].tel) |pt| {
                    shell_tels[si].mergeFrom(pt);
                    alloc.destroy(pt);
                }
            }
        }

        if (std.time.nanoTimestamp() >= deadline_ns) break;

        // Pick top mutant per shell for Stage 2 CRN Field Duel
        var top_m: [N_MONO]usize = undefined;
        for (0..N_MONO) |si| {
            var best_idx = si * MUTANTS_PER_SHELL;
            for (1..MUTANTS_PER_SHELL) |k| {
                const idx = si * MUTANTS_PER_SHELL + k;
                if (s1_res[idx].wins > s1_res[best_idx].wins) best_idx = idx;
            }
            top_m[si] = best_idx;
        }

        // STAGE 2: Common Random Numbers (CRN) Field Duel — Mutant vs Champ on IDENTICAL 48 games (12 opps x 2 seeds x 2 sides)
        var s2_mut_jobs: [N_MONO]FieldEvalJob = undefined;
        var s2_chp_jobs: [N_MONO]FieldEvalJob = undefined;
        var s2_mut_res: [N_MONO]FieldEvalRes = undefined;
        var s2_chp_res: [N_MONO]FieldEvalRes = undefined;
        {
            var wg: std.Thread.WaitGroup = .{};
            for (0..N_MONO) |si| {
                const crn_seed = 400000 +% gen *% 104729 +% @as(u32, @intCast(si)) *% 313;
                s2_mut_jobs[si] = .{
                    .cand = mutants[top_m[si]].toDeckConfig(shells[si].name),
                    .opps = &fields[si],
                    .seeds_per_opp = 2,
                    .base_seed = crn_seed,
                    .max_iters = screen_iters,
                    .record_tel = true,
                };
                s2_chp_jobs[si] = .{
                    .cand = archive[si][0].toDeckConfig(shells[si].name),
                    .opps = &fields[si],
                    .seeds_per_opp = 2,
                    .base_seed = crn_seed, // IDENTICAL seeds!
                    .max_iters = screen_iters,
                    .record_tel = true,
                };
                pool.spawnWg(&wg, fieldEvalWorker, .{ s2_mut_jobs[si], &s2_mut_res[si], alloc });
                pool.spawnWg(&wg, fieldEvalWorker, .{ s2_chp_jobs[si], &s2_chp_res[si], alloc });
            }
            pool.waitAndWork(&wg);
            for (0..N_MONO) |si| {
                session_games += s2_mut_res[si].games + s2_chp_res[si].games;
                if (s2_mut_res[si].tel) |pt| {
                    shell_tels[si].mergeFrom(pt);
                    alloc.destroy(pt);
                }
                if (s2_chp_res[si].tel) |pt| {
                    shell_tels[si].mergeFrom(pt);
                    alloc.destroy(pt);
                }
            }
        }

        if (std.time.nanoTimestamp() >= deadline_ns) break;

        // STAGE 3: High-Depth CRN Gate (48 iters) for every shell where Mutant beat Champ in Stage 2
        var s3_shells: [N_MONO]usize = undefined;
        var s3_len: usize = 0;
        for (0..N_MONO) |si| {
            if (s2_mut_res[si].wins > s2_chp_res[si].wins) {
                s3_shells[s3_len] = si;
                s3_len += 1;
            } else {
                // Still consider adding to diverse archive if within 2 wins and distant from #1
                if (s2_mut_res[si].wins + 2 >= s2_chp_res[si].wins and
                    deckSlotDistance(&mutants[top_m[si]], &archive[si][0]) >= MIN_ARCHIVE_DIST)
                {
                    archive[si][ARCHIVE_SIZE - 1] = mutants[top_m[si]];
                }
                gens_since_promo[si] += 1;
            }
        }

        var promotions: usize = 0;
        if (s3_len > 0) {
            var s3_mut_jobs: [N_MONO]FieldEvalJob = undefined;
            var s3_chp_jobs: [N_MONO]FieldEvalJob = undefined;
            var s3_mut_res: [N_MONO]FieldEvalRes = undefined;
            var s3_chp_res: [N_MONO]FieldEvalRes = undefined;
            var wg: std.Thread.WaitGroup = .{};
            for (s3_shells[0..s3_len], 0..) |si, pi| {
                const crn_seed = 900000 +% gen *% 224737 +% @as(u32, @intCast(si)) *% 521;
                s3_mut_jobs[pi] = .{
                    .cand = mutants[top_m[si]].toDeckConfig(shells[si].name),
                    .opps = &fields[si],
                    .seeds_per_opp = 2,
                    .base_seed = crn_seed,
                    .max_iters = gate_iters,
                    .record_tel = false,
                };
                s3_chp_jobs[pi] = .{
                    .cand = archive[si][0].toDeckConfig(shells[si].name),
                    .opps = &fields[si],
                    .seeds_per_opp = 2,
                    .base_seed = crn_seed, // IDENTICAL seeds at 48 iters!
                    .max_iters = gate_iters,
                    .record_tel = false,
                };
                pool.spawnWg(&wg, fieldEvalWorker, .{ s3_mut_jobs[pi], &s3_mut_res[pi], alloc });
                pool.spawnWg(&wg, fieldEvalWorker, .{ s3_chp_jobs[pi], &s3_chp_res[pi], alloc });
            }
            pool.waitAndWork(&wg);

            for (s3_shells[0..s3_len], 0..) |si, pi| {
                session_games += s3_mut_res[pi].games + s3_chp_res[pi].games;
                const tot_mut = s2_mut_res[si].wins + s3_mut_res[pi].wins;
                const tot_chp = s2_chp_res[si].wins + s3_chp_res[pi].wins;
                if (tot_mut >= tot_chp + 4) {
                    // Promote! Shift diverse archive if old #1 is distinct
                    if (deckSlotDistance(&mutants[top_m[si]], &archive[si][0]) >= MIN_ARCHIVE_DIST) {
                        var k: usize = ARCHIVE_SIZE - 1;
                        while (k > 1) : (k -= 1) archive[si][k] = archive[si][k - 1];
                        archive[si][1] = archive[si][0];
                    }
                    const prev_p = archive[si][0].promotions;
                    archive[si][0] = mutants[top_m[si]];
                    archive[si][0].promotions = prev_p + 1;
                    gens_since_promo[si] = 0;
                    promotions += 1;
                } else {
                    if (tot_mut >= tot_chp and deckSlotDistance(&mutants[top_m[si]], &archive[si][0]) >= MIN_ARCHIVE_DIST) {
                        archive[si][ARCHIVE_SIZE - 1] = mutants[top_m[si]];
                    }
                    gens_since_promo[si] += 1;
                }
            }
        }

        // Stagnation escape & telemetry decay
        for (0..N_MONO) |si| {
            if (gens_since_promo[si] >= 20) {
                archive[si][ARCHIVE_SIZE - 1] = buildDiverseSeed(si, &shells[si], &shell_tels[si], &rng);
                gens_since_promo[si] = 10;
            }
        }
        if (gen % 25 == 0) {
            for (0..N_MONO) |si| shell_tels[si].decayHalf();
        }
        if (gen % 5 == 0) {
            try saveMonoCheckpoint(ckpt_path, gen, total_games + session_games, rng, gens_since_promo, &archive);
        }

        const now_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
        std.debug.print("Gen {d: >3} | {d: >7.1}s | games={d: >7} ({d:.1}/s) | s3={d} promo={d} | promos=[{d},{d},{d},{d},{d},{d},{d},{d}]\n", .{
            gen,
            now_s,
            total_games + session_games,
            @as(f64, @floatFromInt(session_games)) / now_s,
            s3_len,
            promotions,
            archive[0][0].promotions,
            archive[1][0].promotions,
            archive[2][0].promotions,
            archive[3][0].promotions,
            archive[4][0].promotions,
            archive[5][0].promotions,
            archive[6][0].promotions,
            archive[7][0].promotions,
        });
    }

    const last_gen = if (gen > start_gen) gen - 1 else start_gen;
    try saveMonoCheckpoint(ckpt_path, last_gen, total_games + session_games, rng, gens_since_promo, &archive);

    // === FINAL 48-ITER VALIDATION ===
    std.debug.print("\nRunning final {d}-iter validation (Evolved RR + Original vs Apex + Evolved vs Apex, {d} seeds/pair)...\n", .{ gate_iters, val_seeds });

    const PairJob = struct {
        a: usize,
        b: usize,
        da: t.DeckConfig,
        db: t.DeckConfig,
        seeds: u32,
        base_seed: u32,
        iters: u32,
    };
    const PairRes = struct { wa: u32 = 0, wb: u32 = 0 };
    const pairWorker = struct {
        fn run(job: PairJob, out: *PairRes, a: std.mem.Allocator) void {
            const ws = a.create(hybrid.HybridWorkspace) catch return;
            defer a.destroy(ws);
            ws.* = .{};
            var wa: u32 = 0;
            var wb: u32 = 0;
            var s: u32 = 0;
            while (s < job.seeds) : (s += 1) {
                const seed = job.base_seed +% s *% 31;
                if (playHybridTracked(ws, &job.da, &job.db, seed, job.iters, null, null)) |w| {
                    if (w == 0) wa += 1 else wb += 1;
                }
                if (playHybridTracked(ws, &job.db, &job.da, seed, job.iters, null, null)) |w| {
                    if (w == 1) wa += 1 else wb += 1;
                }
            }
            out.* = .{ .wa = wa, .wb = wb };
        }
    }.run;

    var evolved_cfgs: [N_MONO]t.DeckConfig = undefined;
    for (0..N_MONO) |i| evolved_cfgs[i] = archive[i][0].toDeckConfig(shells[i].name);

    const N_RR = (N_MONO * (N_MONO - 1)) / 2;
    const N_AP = N_MONO * N_APEX;
    var rr_jobs: [N_RR]PairJob = undefined;
    var rr_res: [N_RR]PairRes = undefined;
    var orig_ap_jobs: [N_AP]PairJob = undefined;
    var orig_ap_res: [N_AP]PairRes = undefined;
    var evol_ap_jobs: [N_AP]PairJob = undefined;
    var evol_ap_res: [N_AP]PairRes = undefined;

    var idx: usize = 0;
    for (0..N_MONO) |a| {
        for (a + 1..N_MONO) |b| {
            rr_jobs[idx] = .{
                .a = a,
                .b = b,
                .da = evolved_cfgs[a],
                .db = evolved_cfgs[b],
                .seeds = val_seeds,
                .base_seed = 700000 +% @as(u32, @intCast(idx)) *% 1009,
                .iters = gate_iters,
            };
            idx += 1;
        }
    }
    var ai_idx: usize = 0;
    for (0..N_MONO) |m| {
        for (0..N_APEX) |a| {
            const seed_base = 850000 +% @as(u32, @intCast(ai_idx)) *% 1013;
            orig_ap_jobs[ai_idx] = .{
                .a = m,
                .b = a,
                .da = originals[m],
                .db = apex[a],
                .seeds = val_seeds,
                .base_seed = seed_base,
                .iters = gate_iters,
            };
            evol_ap_jobs[ai_idx] = .{
                .a = m,
                .b = a,
                .da = evolved_cfgs[m],
                .db = apex[a],
                .seeds = val_seeds,
                .base_seed = seed_base, // IDENTICAL seeds vs Apex 5!
                .iters = gate_iters,
            };
            ai_idx += 1;
        }
    }

    {
        var wg: std.Thread.WaitGroup = .{};
        for (0..N_RR) |k| pool.spawnWg(&wg, pairWorker, .{ rr_jobs[k], &rr_res[k], alloc });
        for (0..N_AP) |k| pool.spawnWg(&wg, pairWorker, .{ orig_ap_jobs[k], &orig_ap_res[k], alloc });
        for (0..N_AP) |k| pool.spawnWg(&wg, pairWorker, .{ evol_ap_jobs[k], &evol_ap_res[k], alloc });
        pool.waitAndWork(&wg);
    }

    var rr_w = [_]u32{0} ** N_MONO;
    var rr_g = [_]u32{0} ** N_MONO;
    for (0..N_RR) |k| {
        rr_w[rr_jobs[k].a] += rr_res[k].wa;
        rr_g[rr_jobs[k].a] += rr_res[k].wa + rr_res[k].wb;
        rr_w[rr_jobs[k].b] += rr_res[k].wb;
        rr_g[rr_jobs[k].b] += rr_res[k].wa + rr_res[k].wb;
    }

    var oap_w = [_]u32{0} ** N_MONO;
    var oap_g = [_]u32{0} ** N_MONO;
    var eap_w = [_]u32{0} ** N_MONO;
    var eap_g = [_]u32{0} ** N_MONO;
    for (0..N_AP) |k| {
        const m = orig_ap_jobs[k].a;
        oap_w[m] += orig_ap_res[k].wa;
        oap_g[m] += orig_ap_res[k].wa + orig_ap_res[k].wb;
        eap_w[m] += evol_ap_res[k].wa;
        eap_g[m] += evol_ap_res[k].wa + evol_ap_res[k].wb;
    }

    const total_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;

    // Write Markdown report
    const md = try std.fs.cwd().createFile("evolve-mono-5hr-report.md", .{});
    defer md.close();
    const mw = md.writer();

    try mw.print("# Karman Line — 5-Hour Mono-Doctrine Hybrid Evolution Report\n\n", .{});
    try mw.print("- **Generations:** {d} | **GA Games:** {d} ({d:.1}/s) | **Elapsed:** {d:.1}s | **Cap:** `NEU+STN <= {d}` | **Validation:** `{d} iters`\n\n", .{
        last_gen,
        total_games + session_games,
        @as(f64, @floatFromInt(session_games)) / total_s,
        total_s,
        MAX_NEU_STN,
        gate_iters,
    });
    try mw.writeAll("| Deck | Evolved RR | Orig vs Apex-5 | Evolved vs Apex-5 | Delta | NEU+STN | Avg Cost | Promos |\n| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n");

    std.debug.print("\n=== MONO-DOCTRINE 5HR COMPLETE (Gen {d}, {d} GA games, {d:.1}s) ===\n", .{ last_gen, total_games + session_games, total_s });
    for (0..N_MONO) |i| {
        const rr_wr = @as(f64, @floatFromInt(rr_w[i])) * 100.0 / @as(f64, @floatFromInt(@max(rr_g[i], 1)));
        const o_wr = @as(f64, @floatFromInt(oap_w[i])) * 100.0 / @as(f64, @floatFromInt(@max(oap_g[i], 1)));
        const e_wr = @as(f64, @floatFromInt(eap_w[i])) * 100.0 / @as(f64, @floatFromInt(@max(eap_g[i], 1)));
        const delta = e_wr - o_wr;
        const ns = archive[i][0].countNeuStn();
        const avgc = deckAvgCost(&archive[i][0]);
        try mw.print("| `{s}` | {d:.1}% ({d}-{d}) | {d:.1}% ({d}-{d}) | **{d:.1}%** ({d}-{d}) | {d:.1}pp | {d}/9 | {d:.2} | {d} |\n", .{
            shells[i].name,
            rr_wr,
            rr_w[i],
            rr_g[i] - rr_w[i],
            o_wr,
            oap_w[i],
            oap_g[i] - oap_w[i],
            e_wr,
            eap_w[i],
            eap_g[i] - eap_w[i],
            delta,
            ns,
            avgc,
            archive[i][0].promotions,
        });
        std.debug.print("  {s: <32} | RR {d: >5.1}% | Apex {d: >5.1}% -> {d: >5.1}% ({d: >5.1}pp) | NEU+STN={d}/9 | promos={d}\n", .{
            shells[i].name,
            rr_wr,
            o_wr,
            e_wr,
            delta,
            ns,
            archive[i][0].promotions,
        });
    }

    // Write JSON report
    const jf = try std.fs.cwd().createFile("evolve-mono-5hr-report.json", .{});
    defer jf.close();
    const jw = jf.writer();
    try jw.print("{{\"generation\":{d},\"gaGames\":{d},\"elapsedSec\":{d:.2},\"screenIters\":{d},\"gateIters\":{d},\"maxNeuStn\":{d},\"decks\":[\n", .{
        last_gen,
        total_games + session_games,
        total_s,
        screen_iters,
        gate_iters,
        MAX_NEU_STN,
    });
    for (0..N_MONO) |i| {
        const g = &archive[i][0];
        if (i > 0) try jw.writeAll(",\n");
        try jw.print("  {{\"name\":\"{s}\",\"director\":\"{s}\",\"colony\":\"{s}\",\"neuStn\":{d},\"promotions\":{d},\"genBorn\":{d},\"rrWins\":{d},\"rrGames\":{d},\"origApexWins\":{d},\"origApexGames\":{d},\"evolApexWins\":{d},\"evolApexGames\":{d},\"cards\":[", .{
            shells[i].name,
            cd.CARDS[g.director_id].id,
            cd.CARDS[g.colony_id].id,
            g.countNeuStn(),
            g.promotions,
            g.gen_born,
            rr_w[i],
            rr_g[i],
            oap_w[i],
            oap_g[i],
            eap_w[i],
            eap_g[i],
        });
        for (g.cards, 0..) |cid, ci| {
            if (ci > 0) try jw.writeByte(',');
            try jw.print("\"{s}\"", .{cd.CARDS[cid].id});
        }
        try jw.writeAll("]}");
    }
    try jw.writeAll("\n]}\n");
    std.debug.print("Saved evolve-mono-5hr-report.md & evolve-mono-5hr-report.json\n", .{});
}
