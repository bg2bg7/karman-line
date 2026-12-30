const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");
const st = @import("state.zig");
const eng = @import("engine.zig");
const det = @import("determinize.zig");
const hybrid = @import("hybrid.zig");

pub const NUM_SHELLS = 32; // 8 Directors x 4 Colonies
const MAX_COPIES: u8 = 3;
const DECK_SIZE: usize = 40;
const HOF_SIZE: usize = 12;

pub const ShellInfo = struct {
    director_id: u16,
    colony_id: u16,
    is_mono: bool,
    zero_pen_cards: [cd.NUM_CARDS]u16 = undefined,
    zero_pen_len: usize = 0,
    splash_cards: [cd.NUM_CARDS]u16 = undefined,
    splash_len: usize = 0,
};

pub const DeckGenome = struct {
    shell_idx: usize = 0,
    colony_id: u16 = 0,
    director_id: u16 = 0,
    cards: [DECK_SIZE]u16 = undefined,
    wins: u32 = 0,
    games: u32 = 0,
    gen_born: u32 = 0,

    pub fn toDeckConfig(self: *const DeckGenome) t.DeckConfig {
        return .{
            .name = "evolved",
            .colony_num_id = self.colony_id,
            .director_num_id = self.director_id,
            .main_deck = self.cards,
        };
    }

    pub fn winRate(self: *const DeckGenome) f64 {
        if (self.games == 0) return 0.5;
        return @as(f64, @floatFromInt(self.wins)) / @as(f64, @floatFromInt(self.games));
    }

    pub fn countCopies(self: *const DeckGenome, cid: u16) u8 {
        var c: u8 = 0;
        for (self.cards) |x| {
            if (x == cid) c += 1;
        }
        return c;
    }

    pub fn sortCards(self: *DeckGenome) void {
        std.mem.sort(u16, &self.cards, {}, std.sort.asc(u16));
    }
};

pub const CardStats = struct {
    in_deck_games: u32 = 0,
    in_deck_wins: u32 = 0,
    oh_games: u32 = 0, // post-mulligan opening hand (zero game-length survivorship bias!)
    oh_wins: u32 = 0,
    drawn_games: u32 = 0,
    drawn_wins: u32 = 0,
    played_games: u32 = 0,
    played_wins: u32 = 0,
};

/// Cross-Doctrine pair stats tracked ONLY when both cards are 0-penalty in the deck,
/// comparing games where both were drawn vs. games of the SAME decks where both were not drawn.
pub const PairStats = struct {
    both_in_deck_games: u32 = 0,
    both_in_deck_wins: u32 = 0,
    both_drawn_games: u32 = 0,
    both_drawn_wins: u32 = 0,
};

pub const Telemetry = struct {
    cards: [cd.NUM_CARDS]CardStats = [_]CardStats{.{}} ** cd.NUM_CARDS,
    pairs: [cd.NUM_CARDS][cd.NUM_CARDS]PairStats = [_][cd.NUM_CARDS]PairStats{[_]PairStats{.{}} ** cd.NUM_CARDS} ** cd.NUM_CARDS,
    total_games: u64 = 0,
    total_rounds: u64 = 0,

    pub fn mergeFrom(self: *Telemetry, other: *const Telemetry) void {
        self.total_games += other.total_games;
        self.total_rounds += other.total_rounds;
        for (0..cd.NUM_CARDS) |i| {
            self.cards[i].in_deck_games += other.cards[i].in_deck_games;
            self.cards[i].in_deck_wins += other.cards[i].in_deck_wins;
            self.cards[i].oh_games += other.cards[i].oh_games;
            self.cards[i].oh_wins += other.cards[i].oh_wins;
            self.cards[i].drawn_games += other.cards[i].drawn_games;
            self.cards[i].drawn_wins += other.cards[i].drawn_wins;
            self.cards[i].played_games += other.cards[i].played_games;
            self.cards[i].played_wins += other.cards[i].played_wins;
            var j = i + 1;
            while (j < cd.NUM_CARDS) : (j += 1) {
                self.pairs[i][j].both_in_deck_games += other.pairs[i][j].both_in_deck_games;
                self.pairs[i][j].both_in_deck_wins += other.pairs[i][j].both_in_deck_wins;
                self.pairs[i][j].both_drawn_games += other.pairs[i][j].both_drawn_games;
                self.pairs[i][j].both_drawn_wins += other.pairs[i][j].both_drawn_wins;
            }
        }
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

fn buildShells() [NUM_SHELLS]ShellInfo {
    var directors: [8]u16 = undefined;
    var dir_len: usize = 0;
    var colonies: [4]u16 = undefined;
    var col_len: usize = 0;

    for (0..cd.NUM_CARDS) |id| {
        const c = &cd.CARDS[id];
        if (c.card_type == .director and dir_len < 8) {
            directors[dir_len] = @intCast(id);
            dir_len += 1;
        } else if (c.card_type == .colony and col_len < 4) {
            colonies[col_len] = @intCast(id);
            col_len += 1;
        }
    }

    var shells: [NUM_SHELLS]ShellInfo = undefined;
    var s_idx: usize = 0;
    for (directors[0..dir_len]) |did| {
        for (colonies[0..col_len]) |cid| {
            const is_mono = cd.CARDS[did].aspects[0] == cd.CARDS[cid].aspects[0];
            var sh = ShellInfo{
                .director_id = did,
                .colony_id = cid,
                .is_mono = is_mono,
            };
            for (0..cd.NUM_CARDS) |id| {
                const card = &cd.CARDS[id];
                if (card.card_type != .unit and card.card_type != .event) continue;
                const pen = st.computeAspectPenaltyForPool(cid, did, @intCast(id));
                if (pen == 0) {
                    sh.zero_pen_cards[sh.zero_pen_len] = @intCast(id);
                    sh.zero_pen_len += 1;
                } else if (pen <= 2) {
                    sh.splash_cards[sh.splash_len] = @intCast(id);
                    sh.splash_len += 1;
                }
            }
            shells[s_idx] = sh;
            s_idx += 1;
        }
    }
    return shells;
}

/// Picks a card from the shell's pool, weighting Doctrine/Stance cards `aspect_weight`x over Neutrals.
fn pickCardWeighted(
    shell: *const ShellInfo,
    genome: *const DeckGenome,
    target_cost: i16,
    allow_splash: bool,
    aspect_weight: u32,
    rng: *prng.RngState,
) ?u16 {
    const use_splash = allow_splash and shell.splash_len > 0 and (prng.nextInt(rng, 100) < 4);
    const pool = if (use_splash) shell.splash_cards[0..shell.splash_len] else shell.zero_pen_cards[0..shell.zero_pen_len];
    if (pool.len == 0) return null;

    var cands: [cd.NUM_CARDS]u16 = undefined;
    var weights: [cd.NUM_CARDS]u32 = undefined;
    var cands_len: usize = 0;
    var total_w: u32 = 0;

    for (pool) |cid| {
        if (genome.countCopies(cid) >= MAX_COPIES) continue;
        const c_cost: i16 = @as(i16, cd.CARDS[cid].cost);
        if (target_cost < 0 or @abs(c_cost - target_cost) <= 1) {
            const w: u32 = if (cd.CARDS[cid].aspects_len > 0) aspect_weight else 1;
            cands[cands_len] = cid;
            weights[cands_len] = w;
            total_w += w;
            cands_len += 1;
        }
    }
    if (cands_len == 0) {
        for (pool) |cid| {
            if (genome.countCopies(cid) < MAX_COPIES) {
                const w: u32 = if (cd.CARDS[cid].aspects_len > 0) aspect_weight else 1;
                cands[cands_len] = cid;
                weights[cands_len] = w;
                total_w += w;
                cands_len += 1;
            }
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

/// Blends the two matching mono-Doctrine starter cores (0-penalty cards only) so Dual-Doctrine
/// shells start Gen-0 with coherent, tuned curves rather than random Neutral-heavy piles.
fn buildBlendedDualSeedDeck(
    shell_idx: usize,
    shell: *const ShellInfo,
    prefer_secondary_colony: bool,
    rng: *prng.RngState,
) DeckGenome {
    var g = DeckGenome{
        .shell_idx = shell_idx,
        .colony_id = shell.colony_id,
        .director_id = shell.director_id,
        .gen_born = 0,
    };
    @memset(&g.cards, 0);

    // Find Director's mono starter and Colony's mono starter
    var dir_starter: ?*const t.DeckConfig = null;
    var col_starter: ?*const t.DeckConfig = null;
    for (&cd.STARTER_DECKS) |*sd| {
        if (sd.director_num_id == shell.director_id) dir_starter = sd;
        if (sd.colony_num_id == shell.colony_id) {
            if (col_starter == null or prefer_secondary_colony) {
                col_starter = sd;
            }
        }
    }

    var pool: [80]u16 = undefined;
    var pool_len: usize = 0;

    if (dir_starter) |ds| {
        for (ds.main_deck) |cid| {
            if (st.computeAspectPenaltyForPool(shell.colony_id, shell.director_id, cid) == 0 and pool_len < pool.len) {
                pool[pool_len] = cid;
                pool_len += 1;
            }
        }
    }
    if (col_starter) |cs| {
        for (cs.main_deck) |cid| {
            if (st.computeAspectPenaltyForPool(shell.colony_id, shell.director_id, cid) == 0 and pool_len < pool.len) {
                pool[pool_len] = cid;
                pool_len += 1;
            }
        }
    }

    prng.shuffleInPlace(u16, rng, pool[0..pool_len]);

    var counts = [_]u8{0} ** cd.NUM_CARDS;
    var filled: usize = 0;
    for (pool[0..pool_len]) |cid| {
        if (filled >= DECK_SIZE) break;
        if (counts[cid] >= MAX_COPIES) continue;
        // Prefer Doctrine/Stance cards over Neutrals when blending
        if (cd.CARDS[cid].aspects_len == 0 and prng.nextInt(rng, 3) != 0) continue;
        g.cards[filled] = cid;
        counts[cid] += 1;
        filled += 1;
    }

    while (filled < DECK_SIZE) {
        const cid = pickCardWeighted(shell, &g, -1, false, 3, rng) orelse shell.zero_pen_cards[0];
        if (counts[cid] < MAX_COPIES) {
            g.cards[filled] = cid;
            counts[cid] += 1;
            filled += 1;
        }
    }
    g.sortCards();
    return g;
}

fn buildHeuristicSeedDeck(
    shell_idx: usize,
    shell: *const ShellInfo,
    fast_bias: bool,
    rng: *prng.RngState,
) DeckGenome {
    var g = DeckGenome{
        .shell_idx = shell_idx,
        .colony_id = shell.colony_id,
        .director_id = shell.director_id,
        .gen_born = 0,
    };
    @memset(&g.cards, 0);

    const target_costs_fast = [_]i16{ 1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 5, 1, 2, 3, 4 };
    const target_costs_mid = [_]i16{ 1, 2, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 2, 3, 4, 6 };
    const targets = if (fast_bias) target_costs_fast else target_costs_mid;

    var filled: usize = 0;
    var t_idx: usize = 0;
    while (filled < DECK_SIZE) : (t_idx += 1) {
        const tc = targets[t_idx % targets.len];
        const cid = pickCardWeighted(shell, &g, tc, false, 3, rng) orelse
            pickCardWeighted(shell, &g, -1, false, 3, rng).?;
        const cur = g.countCopies(cid);
        const room_copies: usize = MAX_COPIES - cur;
        const want: usize = if (fast_bias) 3 else (2 + prng.nextInt(rng, 2));
        const add = @min(DECK_SIZE - filled, @min(room_copies, want));
        var k: usize = 0;
        while (k < add) : (k += 1) {
            g.cards[filled] = cid;
            filled += 1;
        }
    }
    g.sortCards();
    return g;
}

fn mutateGenome(
    parent_a: *const DeckGenome,
    parent_b: *const DeckGenome,
    shell: *const ShellInfo,
    gen: u32,
    allow_splash: bool,
    rng: *prng.RngState,
) DeckGenome {
    var child = parent_a.*;
    child.wins = 0;
    child.games = 0;
    child.gen_born = gen;

    const roll = prng.nextInt(rng, 100);
    if (roll < 15) {
        // Within-shell crossover
        var counts = [_]u8{0} ** cd.NUM_CARDS;
        var filled: usize = 0;
        var i: usize = 0;
        while (i < DECK_SIZE) : (i += 1) {
            const pick = if (prng.nextInt(rng, 2) == 0) parent_a.cards[i] else parent_b.cards[i];
            if (counts[pick] < MAX_COPIES) {
                child.cards[filled] = pick;
                counts[pick] += 1;
                filled += 1;
            }
        }
        while (filled < DECK_SIZE) {
            const cid = pickCardWeighted(shell, &child, -1, false, 2, rng) orelse shell.zero_pen_cards[0];
            if (counts[cid] < MAX_COPIES) {
                child.cards[filled] = cid;
                counts[cid] += 1;
                filled += 1;
            }
        }
    } else if (roll < 50) {
        // Package swap (2-3 copies)
        const drop_cid = child.cards[prng.nextInt(rng, DECK_SIZE)];
        const drop_cost: i16 = @as(i16, cd.CARDS[drop_cid].cost);
        const add_cid = pickCardWeighted(shell, &child, drop_cost, allow_splash, 2, rng) orelse return child;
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
    } else if (roll < 82) {
        // Count shift
        const drop_idx = prng.nextInt(rng, DECK_SIZE);
        const drop_cid = child.cards[drop_idx];
        var bumped = false;
        var tries: usize = 0;
        while (tries < 12) : (tries += 1) {
            const cand = child.cards[prng.nextInt(rng, DECK_SIZE)];
            if (cand != drop_cid and child.countCopies(cand) < MAX_COPIES) {
                child.cards[drop_idx] = cand;
                bumped = true;
                break;
            }
        }
        if (!bumped) {
            const drop_cost: i16 = @as(i16, cd.CARDS[drop_cid].cost);
            if (pickCardWeighted(shell, &child, drop_cost, allow_splash, 2, rng)) |add_cid| {
                child.cards[drop_idx] = add_cid;
            }
        }
    } else {
        // 1-2 curve-nearby single-card swaps
        const num_swaps: usize = 1 + prng.nextInt(rng, 2);
        var s: usize = 0;
        while (s < num_swaps) : (s += 1) {
            const drop_idx = prng.nextInt(rng, DECK_SIZE);
            const drop_cost: i16 = @as(i16, cd.CARDS[child.cards[drop_idx]].cost);
            if (pickCardWeighted(shell, &child, drop_cost, allow_splash, 2, rng)) |add_cid| {
                child.cards[drop_idx] = add_cid;
            }
        }
    }

    child.sortCards();
    return child;
}

fn playHybridGameWithTelemetry(
    ws: *hybrid.HybridWorkspace,
    deck0: *const t.DeckConfig,
    deck1: *const t.DeckConfig,
    seed: u32,
    max_iters: u32,
    tel: *Telemetry,
) ?t.PlayerId {
    var state = st.createMatch(deck0, deck1, seed, true);

    var in_deck_mask = [2]u128{ 0, 0 };
    var zero_pen_mask = [2]u128{ 0, 0 };
    const decks = [2]*const t.DeckConfig{ deck0, deck1 };
    for (0..2) |p| {
        for (decks[p].main_deck) |cid| {
            const bit = (@as(u128, 1) << @intCast(cid));
            in_deck_mask[p] |= bit;
            if (st.computeAspectPenaltyForPool(decks[p].colony_num_id, decks[p].director_num_id, cid) == 0) {
                zero_pen_mask[p] |= bit;
            }
        }
    }

    var oh_mask = [2]u128{ 0, 0 };
    var drawn_mask = [2]u128{ 0, 0 };
    var played_mask = [2]u128{ 0, 0 };
    var recorded_opening = false;

    while (state.phase != .game_over and state.ply < 600) {
        if (!recorded_opening and state.phase == .setup_resources) {
            for (0..2) |p| {
                for (state.players[p].hand[0..state.players[p].hand_len]) |cid| {
                    const bit = (@as(u128, 1) << @intCast(cid));
                    oh_mask[p] |= bit;
                    drawn_mask[p] |= bit;
                }
            }
            recorded_opening = true;
        }

        const active = state.active_player;
        var legal: t.ActionList = undefined;
        eng.getLegalActionsInto(&state, &legal);
        if (legal.len == 0) break;

        const action_seed = prng.jsActionSeed(seed, state.ply, active);
        const obs = det.redactStateForPlayer(&state, active);
        const chosen = hybrid.chooseHybridAction(ws, &obs, legal.slice(), .{
            .max_iterations = max_iters,
            .max_ms = 60000,
            .seed = action_seed,
            .ignore_deadline = true,
        });

        if (chosen.action_type == .play_card) {
            const cid = state.players[active].hand[chosen.idx0];
            played_mask[active] |= (@as(u128, 1) << @intCast(cid));
        }

        eng.stepInPlace(&state, chosen);

        if (recorded_opening) {
            for (0..2) |p| {
                for (state.players[p].hand[0..state.players[p].hand_len]) |cid| {
                    drawn_mask[p] |= (@as(u128, 1) << @intCast(cid));
                }
            }
        }
    }

    tel.total_games += 1;
    tel.total_rounds += state.round;

    if (state.winner) |w| {
        for (0..2) |p| {
            const won: u32 = if (w == @as(t.PlayerId, @intCast(p))) 1 else 0;
            var m = in_deck_mask[p];
            var zero_pen_list: [40]u16 = undefined;
            var zero_pen_len: usize = 0;

            while (m != 0) {
                const bit: u7 = @intCast(@ctz(m));
                m &= m - 1;
                const cid: usize = bit;
                const bit_mask = (@as(u128, 1) << bit);
                tel.cards[cid].in_deck_games += 1;
                tel.cards[cid].in_deck_wins += won;
                if ((oh_mask[p] & bit_mask) != 0) {
                    tel.cards[cid].oh_games += 1;
                    tel.cards[cid].oh_wins += won;
                }
                if ((drawn_mask[p] & bit_mask) != 0) {
                    tel.cards[cid].drawn_games += 1;
                    tel.cards[cid].drawn_wins += won;
                }
                if ((played_mask[p] & bit_mask) != 0) {
                    tel.cards[cid].played_games += 1;
                    tel.cards[cid].played_wins += won;
                }
                if ((zero_pen_mask[p] & bit_mask) != 0 and zero_pen_len < zero_pen_list.len) {
                    zero_pen_list[zero_pen_len] = @intCast(cid);
                    zero_pen_len += 1;
                }
            }

            // Record cross-Doctrine pairs ONLY when both cards are 0-penalty in this shell,
            // tracking both_in_deck and both_drawn to eliminate deck-strength confounding!
            var i: usize = 0;
            while (i < zero_pen_len) : (i += 1) {
                const a = zero_pen_list[i];
                const doc_a = cardDoctrine(a) orelse continue;
                const drawn_a = (drawn_mask[p] & (@as(u128, 1) << @intCast(a))) != 0;
                var j = i + 1;
                while (j < zero_pen_len) : (j += 1) {
                    const b = zero_pen_list[j];
                    const doc_b = cardDoctrine(b) orelse continue;
                    if (doc_a == doc_b) continue;
                    tel.pairs[a][b].both_in_deck_games += 1;
                    tel.pairs[a][b].both_in_deck_wins += won;
                    if (drawn_a and (drawn_mask[p] & (@as(u128, 1) << @intCast(b))) != 0) {
                        tel.pairs[a][b].both_drawn_games += 1;
                        tel.pairs[a][b].both_drawn_wins += won;
                    }
                }
            }
        }
    }

    return state.winner;
}

const EvalJob = struct {
    cand_idx: usize,
    cand_deck: t.DeckConfig,
    opp_decks: []const t.DeckConfig,
    base_seed: u32,
    max_iters: u32,
};

const EvalResult = struct {
    wins: u32 = 0,
    games: u32 = 0,
    tel: *Telemetry = undefined,
};

fn evalWorker(job: EvalJob, out: *EvalResult, alloc: std.mem.Allocator) void {
    const ws = alloc.create(hybrid.HybridWorkspace) catch return;
    defer alloc.destroy(ws);
    ws.* = .{};

    const tel = alloc.create(Telemetry) catch return;
    tel.* = .{};

    var wins: u32 = 0;
    var games: u32 = 0;

    for (job.opp_decks, 0..) |*opp, oi| {
        const seed = job.base_seed +% @as(u32, @intCast(oi)) *% 7919;
        if (playHybridGameWithTelemetry(ws, &job.cand_deck, opp, seed, job.max_iters, tel)) |w| {
            if (w == 0) wins += 1;
            games += 1;
        }
        if (playHybridGameWithTelemetry(ws, opp, &job.cand_deck, seed, job.max_iters, tel)) |w| {
            if (w == 1) wins += 1;
            games += 1;
        }
    }

    out.* = .{ .wins = wins, .games = games, .tel = tel };
}

fn deckAvgCost(g: *const DeckGenome) f64 {
    var sum: u32 = 0;
    for (g.cards) |cid| sum += cd.CARDS[cid].cost;
    return @as(f64, @floatFromInt(sum)) / @as(f64, @floatFromInt(DECK_SIZE));
}

fn deckUnitCount(g: *const DeckGenome) usize {
    var n: usize = 0;
    for (g.cards) |cid| {
        if (cd.CARDS[cid].card_type == .unit) n += 1;
    }
    return n;
}

const CheckpointGenome = struct {
    shell_idx: usize,
    colony_id: u16,
    director_id: u16,
    cards: [DECK_SIZE]u16,
    wins: u32,
    games: u32,
    gen_born: u32,
};

const CheckpointData = struct {
    generation: u32,
    total_games: u64,
    rng: [4]u32,
    elites: [NUM_SHELLS][2]CheckpointGenome,
};

fn saveCheckpoint(
    path: []const u8,
    gen: u32,
    total_games: u64,
    rng: [4]u32,
    elites: *const [NUM_SHELLS][2]DeckGenome,
) !void {
    var tmp_buf: [256]u8 = undefined;
    const tmp_path = try std.fmt.bufPrint(&tmp_buf, "{s}.tmp", .{path});
    const file = try std.fs.cwd().createFile(tmp_path, .{});
    defer file.close();

    var ck: CheckpointData = .{
        .generation = gen,
        .total_games = total_games,
        .rng = rng,
        .elites = undefined,
    };
    for (0..NUM_SHELLS) |si| {
        for (0..2) |ei| {
            const e = elites[si][ei];
            ck.elites[si][ei] = .{
                .shell_idx = e.shell_idx,
                .colony_id = e.colony_id,
                .director_id = e.director_id,
                .cards = e.cards,
                .wins = e.wins,
                .games = e.games,
                .gen_born = e.gen_born,
            };
        }
    }
    try std.json.stringify(ck, .{}, file.writer());
    try std.fs.cwd().rename(tmp_path, path);
}

fn loadCheckpoint(
    alloc: std.mem.Allocator,
    path: []const u8,
    elites: *[NUM_SHELLS][2]DeckGenome,
    rng: *[4]u32,
) ?struct { gen: u32, total_games: u64 } {
    const data = std.fs.cwd().readFileAlloc(alloc, path, 16 * 1024 * 1024) catch return null;
    defer alloc.free(data);
    const parsed = std.json.parseFromSlice(CheckpointData, alloc, data, .{ .ignore_unknown_fields = true }) catch return null;
    defer parsed.deinit();
    const ck = parsed.value;
    rng.* = ck.rng;
    for (0..NUM_SHELLS) |si| {
        for (0..2) |ei| {
            const e = ck.elites[si][ei];
            elites[si][ei] = .{
                .shell_idx = e.shell_idx,
                .colony_id = e.colony_id,
                .director_id = e.director_id,
                .cards = e.cards,
                .wins = e.wins,
                .games = e.games,
                .gen_born = e.gen_born,
            };
        }
    }
    return .{ .gen = ck.generation, .total_games = ck.total_games };
}

pub fn runEvolution(
    alloc: std.mem.Allocator,
    duration_secs: u64,
    max_iters: u32,
    master_seed: u32,
    checkpoint_path: []const u8,
) !void {
    const shells = buildShells();
    var rng = prng.seedPrng(master_seed);
    var elites: [NUM_SHELLS][2]DeckGenome = undefined;
    var start_gen: u32 = 1;
    var prior_games: u64 = 0;
    var resumed = false;

    if (loadCheckpoint(alloc, checkpoint_path, &elites, &rng)) |ck| {
        start_gen = ck.gen + 1;
        prior_games = ck.total_games;
        resumed = true;
        std.debug.print("Resumed from checkpoint '{s}' at Gen {d} ({d} prior games)\n", .{
            checkpoint_path,
            ck.gen,
            prior_games,
        });
    } else {
        for (0..NUM_SHELLS) |si| {
            var matched_starter: ?usize = null;
            for (cd.STARTER_DECKS, 0..) |sd, di| {
                if (sd.director_num_id == shells[si].director_id and sd.colony_num_id == shells[si].colony_id) {
                    matched_starter = di;
                    break;
                }
            }
            if (matched_starter) |di| {
                elites[si][0] = .{
                    .shell_idx = si,
                    .colony_id = shells[si].colony_id,
                    .director_id = shells[si].director_id,
                    .cards = cd.STARTER_DECKS[di].main_deck,
                    .gen_born = 0,
                };
                elites[si][0].sortCards();
                elites[si][1] = buildHeuristicSeedDeck(si, &shells[si], false, &rng);
            } else {
                // Fair dual-Doctrine Gen-0: blend matching starter cores instead of Neutral-heavy random piles!
                elites[si][0] = buildBlendedDualSeedDeck(si, &shells[si], false, &rng);
                elites[si][1] = buildBlendedDualSeedDeck(si, &shells[si], true, &rng);
            }
        }
    }

    // Build initial Hall of Fame (top 12 by current WR, or 6 Mono + 6 Dual on fresh start)
    var hof: [HOF_SIZE]DeckGenome = undefined;
    var hof_decks: [HOF_SIZE]t.DeckConfig = undefined;
    if (resumed) {
        var order: [NUM_SHELLS]usize = undefined;
        for (0..NUM_SHELLS) |i| order[i] = i;
        const SortCtx = struct { e: *const [NUM_SHELLS][2]DeckGenome };
        std.sort.insertion(usize, &order, SortCtx{ .e = &elites }, struct {
            fn cmp(ctx: SortCtx, a: usize, b: usize) bool {
                return ctx.e[a][0].winRate() > ctx.e[b][0].winRate();
            }
        }.cmp);
        for (0..HOF_SIZE) |hi| {
            hof[hi] = elites[order[hi]][0];
            hof_decks[hi] = hof[hi].toDeckConfig();
        }
    } else {
        var hof_filled: usize = 0;
        for (0..NUM_SHELLS) |si| {
            if (shells[si].is_mono and hof_filled < 6) {
                hof[hof_filled] = elites[si][0];
                hof_decks[hof_filled] = hof[hof_filled].toDeckConfig();
                hof_filled += 1;
            }
        }
        const dual_seeds = [_]usize{ 1, 6, 11, 16, 21, 26 };
        for (dual_seeds) |si| {
            if (hof_filled < HOF_SIZE) {
                hof[hof_filled] = elites[si][0];
                hof_decks[hof_filled] = hof[hof_filled].toDeckConfig();
                hof_filled += 1;
            }
        }
    }

    const global_tel = try alloc.create(Telemetry);
    defer alloc.destroy(global_tel);
    global_tel.* = .{};

    var pool: std.Thread.Pool = undefined;
    try pool.init(.{ .allocator = alloc });
    defer pool.deinit();

    const start_ns = std.time.nanoTimestamp();
    const deadline_ns = start_ns + @as(i128, duration_secs) * 1_000_000_000;

    std.debug.print("Starting 32-shell Hybrid Island GA ({d}s budget, {d} iters, {d} threads, seed={d}, ckpt='{s}')\n", .{
        duration_secs,
        max_iters,
        pool.threads.len,
        master_seed,
        checkpoint_path,
    });

    if (!resumed) {
        var init_jobs: [NUM_SHELLS]EvalJob = undefined;
        var init_res: [NUM_SHELLS]EvalResult = undefined;
        var opp_slice_buf: [NUM_SHELLS][4]t.DeckConfig = undefined;
        for (0..NUM_SHELLS) |si| {
            for (0..4) |k| {
                opp_slice_buf[si][k] = hof_decks[(si * 3 + k * 3) % HOF_SIZE];
            }
            init_jobs[si] = .{
                .cand_idx = si,
                .cand_deck = elites[si][0].toDeckConfig(),
                .opp_decks = &opp_slice_buf[si],
                .base_seed = 10000 + @as(u32, @intCast(si)) * 31,
                .max_iters = max_iters,
            };
        }
        var wg: std.Thread.WaitGroup = .{};
        for (0..NUM_SHELLS) |si| {
            pool.spawnWg(&wg, evalWorker, .{ init_jobs[si], &init_res[si], alloc });
        }
        pool.waitAndWork(&wg);
        for (0..NUM_SHELLS) |si| {
            elites[si][0].wins = init_res[si].wins;
            elites[si][0].games = init_res[si].games;
            global_tel.mergeFrom(init_res[si].tel);
            alloc.destroy(init_res[si].tel);
        }
    }

    var gen: u32 = start_gen;
    var mutants: [NUM_SHELLS]DeckGenome = undefined;
    var jobs: [NUM_SHELLS]EvalJob = undefined;
    var results: [NUM_SHELLS]EvalResult = undefined;
    var opp_screen_buf: [NUM_SHELLS][3]t.DeckConfig = undefined;
    var opp_confirm_buf: [NUM_SHELLS][6]t.DeckConfig = undefined;

    while (std.time.nanoTimestamp() < deadline_ns) : (gen += 1) {
        for (0..NUM_SHELLS) |si| {
            mutants[si] = mutateGenome(&elites[si][0], &elites[si][1], &shells[si], gen, true, &rng);
        }

        // Stage 1: 6 paired-seed games/mutant (192 games)
        {
            var wg: std.Thread.WaitGroup = .{};
            for (0..NUM_SHELLS) |si| {
                opp_screen_buf[si][0] = hof_decks[(gen + si) % 4];
                opp_screen_buf[si][1] = hof_decks[4 + ((gen + si) % 4)];
                opp_screen_buf[si][2] = hof_decks[8 + ((gen + si) % 4)];
                jobs[si] = .{
                    .cand_idx = si,
                    .cand_deck = mutants[si].toDeckConfig(),
                    .opp_decks = &opp_screen_buf[si],
                    .base_seed = 50000 +% gen *% 1009 +% @as(u32, @intCast(si)) *% 37,
                    .max_iters = max_iters,
                };
                pool.spawnWg(&wg, evalWorker, .{ jobs[si], &results[si], alloc });
            }
            pool.waitAndWork(&wg);
            for (0..NUM_SHELLS) |si| {
                mutants[si].wins = results[si].wins;
                mutants[si].games = results[si].games;
                global_tel.mergeFrom(results[si].tel);
                alloc.destroy(results[si].tel);
            }
        }

        if (std.time.nanoTimestamp() >= deadline_ns) break;

        // Stage 2: confirm mutants >= 50%
        var promoted: [NUM_SHELLS]usize = undefined;
        var promoted_len: usize = 0;
        for (0..NUM_SHELLS) |si| {
            if (mutants[si].wins * 2 >= mutants[si].games) {
                promoted[promoted_len] = si;
                promoted_len += 1;
            }
        }

        var replacements: usize = 0;
        if (promoted_len > 0) {
            var wg: std.Thread.WaitGroup = .{};
            for (promoted[0..promoted_len], 0..) |si, pi| {
                for (0..6) |k| {
                    opp_confirm_buf[pi][k] = hof_decks[(gen + k * 2) % HOF_SIZE];
                }
                jobs[pi] = .{
                    .cand_idx = si,
                    .cand_deck = mutants[si].toDeckConfig(),
                    .opp_decks = &opp_confirm_buf[pi],
                    .base_seed = 900000 +% gen *% 2027 +% @as(u32, @intCast(si)) *% 53,
                    .max_iters = max_iters,
                };
                pool.spawnWg(&wg, evalWorker, .{ jobs[pi], &results[pi], alloc });
            }
            pool.waitAndWork(&wg);

            for (promoted[0..promoted_len], 0..) |si, pi| {
                mutants[si].wins += results[pi].wins;
                mutants[si].games += results[pi].games;
                global_tel.mergeFrom(results[pi].tel);
                alloc.destroy(results[pi].tel);

                if (mutants[si].winRate() >= elites[si][0].winRate()) {
                    elites[si][1] = elites[si][0];
                    elites[si][0] = mutants[si];
                    replacements += 1;
                } else if (mutants[si].winRate() > elites[si][1].winRate()) {
                    elites[si][1] = mutants[si];
                }
            }
        }

        // Refresh Hall of Fame
        var order: [NUM_SHELLS]usize = undefined;
        for (0..NUM_SHELLS) |i| order[i] = i;
        const SortCtx = struct { e: *const [NUM_SHELLS][2]DeckGenome };
        std.sort.insertion(usize, &order, SortCtx{ .e = &elites }, struct {
            fn cmp(ctx: SortCtx, a: usize, b: usize) bool {
                return ctx.e[a][0].winRate() > ctx.e[b][0].winRate();
            }
        }.cmp);

        for (0..HOF_SIZE) |hi| {
            hof[hi] = elites[order[hi]][0];
            hof_decks[hi] = hof[hi].toDeckConfig();
        }

        if (gen % 10 == 0) {
            try saveCheckpoint(checkpoint_path, gen, prior_games + global_tel.total_games, rng, &elites);
        }

        const elapsed_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
        if (gen == start_gen or gen % 5 == 0) {
            const top = elites[order[0]][0];
            std.debug.print("Gen {d: >3} | {d: >6.1}s | games={d: >6} ({d:.1}/s) | prom={d: >2} repl={d: >2} | #1: {s}+{s} ({s}) {d:.1}%\n", .{
                gen,
                elapsed_s,
                prior_games + global_tel.total_games,
                @as(f64, @floatFromInt(global_tel.total_games)) / elapsed_s,
                promoted_len,
                replacements,
                cd.CARDS[top.director_id].id,
                cd.CARDS[top.colony_id].id,
                if (shells[top.shell_idx].is_mono) "MONO" else "DUAL",
                top.winRate() * 100.0,
            });
        }
    }

    const last_gen = if (gen > start_gen) gen - 1 else start_gen;
    try saveCheckpoint(checkpoint_path, last_gen, prior_games + global_tel.total_games, rng, &elites);

    // Final validation of all 32 shell champions vs. top-12 Hall of Fame (24g each = 768 games)
    std.debug.print("\nRunning final validation of all 32 shell champions vs. top-12 Hall of Fame (768 Hybrid games)...\n", .{});
    {
        var val_jobs: [NUM_SHELLS]EvalJob = undefined;
        var val_res: [NUM_SHELLS]EvalResult = undefined;
        var wg: std.Thread.WaitGroup = .{};
        for (0..NUM_SHELLS) |si| {
            val_jobs[si] = .{
                .cand_idx = si,
                .cand_deck = elites[si][0].toDeckConfig(),
                .opp_decks = &hof_decks,
                .base_seed = 777000 +% @as(u32, @intCast(si)) *% 97,
                .max_iters = max_iters,
            };
            pool.spawnWg(&wg, evalWorker, .{ val_jobs[si], &val_res[si], alloc });
        }
        pool.waitAndWork(&wg);
        for (0..NUM_SHELLS) |si| {
            elites[si][0].wins = val_res[si].wins;
            elites[si][0].games = val_res[si].games;
            global_tel.mergeFrom(val_res[si].tel);
            alloc.destroy(val_res[si].tel);
        }
    }

    const total_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
    try printAndSaveReport(alloc, &shells, &elites, global_tel, last_gen, prior_games + global_tel.total_games, total_s, max_iters);
}

fn printAndSaveReport(
    alloc: std.mem.Allocator,
    shells: *const [NUM_SHELLS]ShellInfo,
    elites: *const [NUM_SHELLS][2]DeckGenome,
    tel: *const Telemetry,
    last_gen: u32,
    cumulative_games: u64,
    total_s: f64,
    max_iters: u32,
) !void {
    var order: [NUM_SHELLS]usize = undefined;
    for (0..NUM_SHELLS) |i| order[i] = i;
    const SortCtx = struct { e: *const [NUM_SHELLS][2]DeckGenome };
    std.sort.insertion(usize, &order, SortCtx{ .e = elites }, struct {
        fn cmp(ctx: SortCtx, a: usize, b: usize) bool {
            return ctx.e[a][0].winRate() > ctx.e[b][0].winRate();
        }
    }.cmp);

    // Compute Mono vs Dual stats
    var mono_sum: f64 = 0;
    var mono_cnt: usize = 0;
    var dual_sum: f64 = 0;
    var dual_cnt: usize = 0;
    for (order) |si| {
        if (shells[si].is_mono) {
            mono_sum += elites[si][0].winRate();
            mono_cnt += 1;
        } else {
            dual_sum += elites[si][0].winRate();
            dual_cnt += 1;
        }
    }

    var elite_decks_with = [_]u32{0} ** cd.NUM_CARDS;
    for (0..NUM_SHELLS) |si| {
        var seen = [_]bool{false} ** cd.NUM_CARDS;
        for (elites[si][0].cards) |cid| {
            if (!seen[cid]) {
                seen[cid] = true;
                elite_decks_with[cid] += 1;
            }
        }
    }

    // Card OH-IWD (zero survivorship bias!) and Drawn-IWD
    const CardRow = struct {
        cid: u16,
        oh_iwd: f64,
        oh_wr: f64,
        drawn_iwd: f64,
        drawn_wr: f64,
        oh_games: u32,
        drawn_games: u32,
        in_elites: u32,
    };
    var rows: [cd.NUM_CARDS]CardRow = undefined;
    var rows_len: usize = 0;
    for (0..cd.NUM_CARDS) |id| {
        const c = &cd.CARDS[id];
        if (c.card_type != .unit and c.card_type != .event) continue;
        const cs = tel.cards[id];
        if (cs.oh_games < 20 or cs.in_deck_games <= cs.oh_games + 10) continue;
        const not_oh_g = cs.in_deck_games - cs.oh_games;
        const not_oh_w = cs.in_deck_wins - cs.oh_wins;
        const oh_wr = @as(f64, @floatFromInt(cs.oh_wins)) / @as(f64, @floatFromInt(cs.oh_games));
        const not_oh_wr = @as(f64, @floatFromInt(not_oh_w)) / @as(f64, @floatFromInt(not_oh_g));

        var drawn_wr: f64 = oh_wr;
        var drawn_iwd: f64 = 0;
        if (cs.drawn_games >= 20 and cs.in_deck_games > cs.drawn_games + 10) {
            const nd_g = cs.in_deck_games - cs.drawn_games;
            const nd_w = cs.in_deck_wins - cs.drawn_wins;
            drawn_wr = @as(f64, @floatFromInt(cs.drawn_wins)) / @as(f64, @floatFromInt(cs.drawn_games));
            const nd_wr = @as(f64, @floatFromInt(nd_w)) / @as(f64, @floatFromInt(nd_g));
            drawn_iwd = (drawn_wr - nd_wr) * 100.0;
        }
        rows[rows_len] = .{
            .cid = @intCast(id),
            .oh_iwd = (oh_wr - not_oh_wr) * 100.0,
            .oh_wr = oh_wr * 100.0,
            .drawn_iwd = drawn_iwd,
            .drawn_wr = drawn_wr * 100.0,
            .oh_games = cs.oh_games,
            .drawn_games = cs.drawn_games,
            .in_elites = elite_decks_with[id],
        };
        rows_len += 1;
    }

    std.sort.insertion(CardRow, rows[0..rows_len], {}, struct {
        fn cmp(_: void, a: CardRow, b: CardRow) bool {
            return a.oh_iwd > b.oh_iwd;
        }
    }.cmp);

    // Deck-confound-free Cross-Doctrine Pair IWD: WR(both drawn | both 0-pen in deck) - WR(not both drawn | both 0-pen in deck)
    const PairRow = struct {
        a: u16,
        b: u16,
        pair_wr: f64,
        base_wr: f64,
        pair_iwd: f64,
        drawn_games: u32,
    };
    var pair_rows = std.ArrayList(PairRow).init(alloc);
    defer pair_rows.deinit();

    for (0..cd.NUM_CARDS) |a| {
        var b = a + 1;
        while (b < cd.NUM_CARDS) : (b += 1) {
            const ps = tel.pairs[a][b];
            if (ps.both_drawn_games < 30 or ps.both_in_deck_games <= ps.both_drawn_games + 15) continue;
            const not_both_g = ps.both_in_deck_games - ps.both_drawn_games;
            const not_both_w = ps.both_in_deck_wins - ps.both_drawn_wins;
            const wr_both = @as(f64, @floatFromInt(ps.both_drawn_wins)) / @as(f64, @floatFromInt(ps.both_drawn_games));
            const wr_not = @as(f64, @floatFromInt(not_both_w)) / @as(f64, @floatFromInt(not_both_g));
            try pair_rows.append(.{
                .a = @intCast(a),
                .b = @intCast(b),
                .pair_wr = wr_both * 100.0,
                .base_wr = wr_not * 100.0,
                .pair_iwd = (wr_both - wr_not) * 100.0,
                .drawn_games = ps.both_drawn_games,
            });
        }
    }

    std.sort.insertion(PairRow, pair_rows.items, {}, struct {
        fn cmp(_: void, x: PairRow, y: PairRow) bool {
            return x.pair_iwd > y.pair_iwd;
        }
    }.cmp);

    // Write Markdown report to evolve-report.md AND print summary to stderr
    const md_file = try std.fs.cwd().createFile("evolve-report.md", .{});
    defer md_file.close();
    const mw = md_file.writer();

    try mw.print("# Karman Line — Hybrid ISMCTS Evolution Report\n\n", .{});
    try mw.print("- **Generation:** {d} | **Session Games:** {d} ({d:.1} games/sec, {d} iters) | **Cumulative Games:** {d} | **Time:** {d:.1}s\n", .{
        last_gen,
        tel.total_games,
        @as(f64, @floatFromInt(tel.total_games)) / total_s,
        max_iters,
        cumulative_games,
        total_s,
    });
    try mw.print("- **Mono-Doctrine (8 shells):** {d:.1}% avg WR | **Dual-Doctrine (24 shells):** {d:.1}% avg WR\n\n", .{
        mono_sum * 100.0 / @as(f64, @floatFromInt(mono_cnt)),
        dual_sum * 100.0 / @as(f64, @floatFromInt(dual_cnt)),
    });

    try mw.writeAll("## Top 16 Evolved Shells (vs. Top-12 Hall of Fame, 24g each)\n\n| Rank | Shell | Type | Record | WR | Avg Cost | U/E | Gen |\n| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |\n");
    for (order, 0..) |si, rank| {
        if (rank >= 16) break;
        const g = &elites[si][0];
        try mw.print("| #{d} | `{s}+{s}` | {s} | {d}-{d} | {d:.1}% | {d:.2} | {d}/{d} | {d} |\n", .{
            rank + 1,
            cd.CARDS[g.director_id].id,
            cd.CARDS[g.colony_id].id,
            if (shells[si].is_mono) "MONO" else "DUAL",
            g.wins,
            g.games - g.wins,
            g.winRate() * 100.0,
            deckAvgCost(g),
            deckUnitCount(g),
            DECK_SIZE - deckUnitCount(g),
            g.gen_born,
        });
    }

    try mw.writeAll("\n## Top 15 Bombs by Opening-Hand IWD (Zero Survivorship Bias)\n\n| Card | Cost | OH-IWD | OH WR | Drawn-IWD | OH n | Elites |\n| :--- | :---: | :---: | :---: | :---: | :---: | :---: |\n");
    for (rows[0..@min(15, rows_len)]) |r| {
        try mw.print("| `{s}` | {d} | {d:.1}pp | {d:.1}% | {d:.1}pp | {d} | {d}/32 |\n", .{
            cd.CARDS[r.cid].id,
            cd.CARDS[r.cid].cost,
            r.oh_iwd,
            r.oh_wr,
            r.drawn_iwd,
            r.oh_games,
            r.in_elites,
        });
    }

    try mw.writeAll("\n## Bottom 10 Cards by Opening-Hand IWD\n\n| Card | Cost | OH-IWD | OH WR | Drawn-IWD | OH n | Elites |\n| :--- | :---: | :---: | :---: | :---: | :---: | :---: |\n");
    const bot_start = if (rows_len > 10) rows_len - 10 else 0;
    for (rows[bot_start..rows_len]) |r| {
        try mw.print("| `{s}` | {d} | {d:.1}pp | {d:.1}% | {d:.1}pp | {d} | {d}/32 |\n", .{
            cd.CARDS[r.cid].id,
            cd.CARDS[r.cid].cost,
            r.oh_iwd,
            r.oh_wr,
            r.drawn_iwd,
            r.oh_games,
            r.in_elites,
        });
    }

    try mw.writeAll("\n## Top 15 Cross-Doctrine Synergy Pairs (0-Penalty, Deck-Controlled Pair IWD)\n\n| Pair | Both Drawn WR | Not Both WR | Pair IWD | Drawn n |\n| :--- | :---: | :---: | :---: | :---: |\n");
    for (pair_rows.items[0..@min(15, pair_rows.items.len)]) |pr| {
        try mw.print("| `{s}` + `{s}` | {d:.1}% | {d:.1}% | {d:.1}pp | {d} |\n", .{
            cd.CARDS[pr.a].id,
            cd.CARDS[pr.b].id,
            pr.pair_wr,
            pr.base_wr,
            pr.pair_iwd,
            pr.drawn_games,
        });
    }

    // Save JSON report
    const file = try std.fs.cwd().createFile("evolve-report.json", .{});
    defer file.close();
    const w = file.writer();
    try w.print("{{\"generation\":{d},\"sessionGames\":{d},\"cumulativeGames\":{d},\"elapsedSec\":{d:.2},\"maxIters\":{d},\"shells\":[\n", .{
        last_gen,
        tel.total_games,
        cumulative_games,
        total_s,
        max_iters,
    });
    for (order, 0..) |si, rank| {
        const g = &elites[si][0];
        if (rank > 0) try w.writeAll(",\n");
        try w.print("  {{\"rank\":{d},\"director\":\"{s}\",\"colony\":\"{s}\",\"isMono\":{s},\"wins\":{d},\"games\":{d},\"winRate\":{d:.4},\"genBorn\":{d},\"cards\":[", .{
            rank + 1,
            cd.CARDS[g.director_id].id,
            cd.CARDS[g.colony_id].id,
            if (shells[si].is_mono) "true" else "false",
            g.wins,
            g.games,
            g.winRate(),
            g.gen_born,
        });
        for (g.cards, 0..) |cid, ci| {
            if (ci > 0) try w.writeByte(',');
            try w.print("\"{s}\"", .{cd.CARDS[cid].id});
        }
        try w.writeAll("]}");
    }
    try w.writeAll("\n]}\n");

    std.debug.print("\n=== COMPLETE: Gen {d} | {d} session games ({d:.1}/s) | Mono {d:.1}% vs Dual {d:.1}% ===\n", .{
        last_gen,
        tel.total_games,
        @as(f64, @floatFromInt(tel.total_games)) / total_s,
        mono_sum * 100.0 / @as(f64, @floatFromInt(mono_cnt)),
        dual_sum * 100.0 / @as(f64, @floatFromInt(dual_cnt)),
    });
    std.debug.print("Saved evolve-report.md & evolve-report.json\n", .{});
}

const FocusDeckJson = struct {
    name: []const u8,
    isFocus: bool,
    colony: []const u8,
    director: []const u8,
    cards: [][]const u8,
};

fn cardIdToNumId(id: []const u8) u16 {
    for (0..cd.NUM_CARDS) |i| {
        if (std.mem.eql(u8, cd.CARDS[i].id, id)) return @intCast(i);
    }
    return 0;
}

pub fn runFocusTest(alloc: std.mem.Allocator, json_path: []const u8, seeds_per_pair: u32, max_iters: u32) !void {
    const data = try std.fs.cwd().readFileAlloc(alloc, json_path, 8 * 1024 * 1024);
    defer alloc.free(data);
    const parsed = try std.json.parseFromSlice([]FocusDeckJson, alloc, data, .{ .ignore_unknown_fields = true });
    defer parsed.deinit();

    const n = parsed.value.len;
    var decks = try alloc.alloc(t.DeckConfig, n);
    defer alloc.free(decks);
    var is_focus = try alloc.alloc(bool, n);
    defer alloc.free(is_focus);

    for (parsed.value, 0..) |d, i| {
        var main_deck: [DECK_SIZE]u16 = undefined;
        for (0..DECK_SIZE) |ci| {
            main_deck[ci] = cardIdToNumId(d.cards[ci]);
        }
        decks[i] = .{
            .name = d.name,
            .colony_num_id = cardIdToNumId(d.colony),
            .director_num_id = cardIdToNumId(d.director),
            .main_deck = main_deck,
        };
        is_focus[i] = d.isFocus;
    }

    const FocusJob = struct {
        a: usize,
        b: usize,
        deck_a: t.DeckConfig,
        deck_b: t.DeckConfig,
        seeds: u32,
        base_seed: u32,
        max_iters: u32,
    };
    const FocusRes = struct {
        wins_a: u32 = 0,
        wins_b: u32 = 0,
        tel: *Telemetry = undefined,
    };

    var job_list = std.ArrayList(FocusJob).init(alloc);
    defer job_list.deinit();

    var pair_idx: u32 = 0;
    for (0..n) |a| {
        var b = a + 1;
        while (b < n) : (b += 1) {
            if (!is_focus[a] and !is_focus[b]) continue;
            try job_list.append(.{
                .a = a,
                .b = b,
                .deck_a = decks[a],
                .deck_b = decks[b],
                .seeds = seeds_per_pair,
                .base_seed = 400000 +% pair_idx *% 1009,
                .max_iters = max_iters,
            });
            pair_idx += 1;
        }
    }

    var results = try alloc.alloc(FocusRes, job_list.items.len);
    defer alloc.free(results);

    var pool: std.Thread.Pool = undefined;
    try pool.init(.{ .allocator = alloc });
    defer pool.deinit();

    const worker = struct {
        fn run(job: FocusJob, out: *FocusRes, a: std.mem.Allocator) void {
            const ws = a.create(hybrid.HybridWorkspace) catch return;
            defer a.destroy(ws);
            ws.* = .{};
            const tel = a.create(Telemetry) catch return;
            tel.* = .{};
            var wa: u32 = 0;
            var wb: u32 = 0;
            var s: u32 = 0;
            while (s < job.seeds) : (s += 1) {
                const seed = job.base_seed +% s *% 31;
                if (playHybridGameWithTelemetry(ws, &job.deck_a, &job.deck_b, seed, job.max_iters, tel)) |w| {
                    if (w == 0) wa += 1 else wb += 1;
                }
                if (playHybridGameWithTelemetry(ws, &job.deck_b, &job.deck_a, seed, job.max_iters, tel)) |w| {
                    if (w == 1) wa += 1 else wb += 1;
                }
            }
            out.* = .{ .wins_a = wa, .wins_b = wb, .tel = tel };
        }
    };

    var timer = try std.time.Timer.start();
    var wg: std.Thread.WaitGroup = .{};
    for (job_list.items, 0..) |job, i| {
        pool.spawnWg(&wg, worker.run, .{ job, &results[i], alloc });
    }
    pool.waitAndWork(&wg);

    const global_tel = try alloc.create(Telemetry);
    defer alloc.destroy(global_tel);
    global_tel.* = .{};

    var deck_wins = try alloc.alloc(u32, n);
    defer alloc.free(deck_wins);
    var deck_games = try alloc.alloc(u32, n);
    defer alloc.free(deck_games);
    @memset(deck_wins, 0);
    @memset(deck_games, 0);

    for (job_list.items, 0..) |job, i| {
        deck_wins[job.a] += results[i].wins_a;
        deck_games[job.a] += results[i].wins_a + results[i].wins_b;
        deck_wins[job.b] += results[i].wins_b;
        deck_games[job.b] += results[i].wins_a + results[i].wins_b;
        global_tel.mergeFrom(results[i].tel);
        alloc.destroy(results[i].tel);
    }

    const elapsed_s = @as(f64, @floatFromInt(timer.read())) / 1e9;
    std.debug.print("\n=== TARGETED HYBRID TEST ({d} games, {d} pairs, {d} iters) in {d:.2}s ({d:.1} g/s) ===\n", .{
        global_tel.total_games,
        job_list.items.len,
        max_iters,
        elapsed_s,
        @as(f64, @floatFromInt(global_tel.total_games)) / elapsed_s,
    });

    std.debug.print("\n--- FOCUS DECK STANDINGS ---\n", .{});
    for (0..n) |i| {
        if (!is_focus[i]) continue;
        const wr = if (deck_games[i] > 0) @as(f64, @floatFromInt(deck_wins[i])) * 100.0 / @as(f64, @floatFromInt(deck_games[i])) else 0.0;
        std.debug.print("  {s: <36} {d: >3}-{d: <3} ({d: >5.1}%)\n", .{
            decks[i].name,
            deck_wins[i],
            deck_games[i] - deck_wins[i],
            wr,
        });
    }

    std.debug.print("\n--- TARGET CARD TELEMETRY (KIN-13, SUB-12, SUB-09, SUB-11) ---\n", .{});
    const focus_ids = [_][]const u8{ "KIN-13", "SUB-12", "SUB-09", "SUB-11" };
    for (focus_ids) |fid| {
        const cid = cardIdToNumId(fid);
        const cs = global_tel.cards[cid];
        const oh_wr = if (cs.oh_games > 0) @as(f64, @floatFromInt(cs.oh_wins)) * 100.0 / @as(f64, @floatFromInt(cs.oh_games)) else 0.0;
        const not_oh_g = if (cs.in_deck_games > cs.oh_games) cs.in_deck_games - cs.oh_games else 0;
        const not_oh_w = if (cs.in_deck_wins > cs.oh_wins) cs.in_deck_wins - cs.oh_wins else 0;
        const not_oh_wr = if (not_oh_g > 0) @as(f64, @floatFromInt(not_oh_w)) * 100.0 / @as(f64, @floatFromInt(not_oh_g)) else 0.0;

        const dr_wr = if (cs.drawn_games > 0) @as(f64, @floatFromInt(cs.drawn_wins)) * 100.0 / @as(f64, @floatFromInt(cs.drawn_games)) else 0.0;
        const nd_g = if (cs.in_deck_games > cs.drawn_games) cs.in_deck_games - cs.drawn_games else 0;
        const nd_w = if (cs.in_deck_wins > cs.drawn_wins) cs.in_deck_wins - cs.drawn_wins else 0;
        const nd_wr = if (nd_g > 0) @as(f64, @floatFromInt(nd_w)) * 100.0 / @as(f64, @floatFromInt(nd_g)) else 0.0;

        const pl_wr = if (cs.played_games > 0) @as(f64, @floatFromInt(cs.played_wins)) * 100.0 / @as(f64, @floatFromInt(cs.played_games)) else 0.0;

        std.debug.print("  {s} | InDeck n={d: >4} | OH {d: >5.1}% (IWD {d: >5.1}pp, n={d: >3}) | Drawn {d: >5.1}% (IWD {d: >5.1}pp, n={d: >4}) | Played {d: >5.1}% (n={d: >4})\n", .{
            fid,
            cs.in_deck_games,
            oh_wr,
            oh_wr - not_oh_wr,
            cs.oh_games,
            dr_wr,
            dr_wr - nd_wr,
            cs.drawn_games,
            pl_wr,
            cs.played_games,
        });
    }
}

pub fn runMonoEvolution(
    alloc: std.mem.Allocator,
    duration_secs: u64,
    max_iters: u32,
    master_seed: u32,
) !void {
    const N = cd.STARTER_DECKS.len; // 8 mono-Doctrine starters
    var shells: [N]ShellInfo = undefined;
    var elites: [N][2]DeckGenome = undefined;
    var originals: [N]t.DeckConfig = undefined;
    var rng = prng.seedPrng(master_seed);

    for (0..N) |i| {
        const sd = cd.STARTER_DECKS[i];
        originals[i] = sd;
        var sh = ShellInfo{
            .director_id = sd.director_num_id,
            .colony_id = sd.colony_num_id,
            .is_mono = true,
        };
        for (0..cd.NUM_CARDS) |id| {
            const card = &cd.CARDS[id];
            if (card.card_type != .unit and card.card_type != .event) continue;
            if (st.computeAspectPenaltyForPool(sd.colony_num_id, sd.director_num_id, @intCast(id)) == 0) {
                sh.zero_pen_cards[sh.zero_pen_len] = @intCast(id);
                sh.zero_pen_len += 1;
            }
        }
        shells[i] = sh;

        elites[i][0] = .{
            .shell_idx = i,
            .colony_id = sd.colony_num_id,
            .director_id = sd.director_num_id,
            .cards = sd.main_deck,
            .gen_born = 0,
        };
        elites[i][0].sortCards();
        elites[i][1] = buildHeuristicSeedDeck(i, &shells[i], i == 0 or i == 3, &rng);
    }

    var pool: std.Thread.Pool = undefined;
    try pool.init(.{ .allocator = alloc });
    defer pool.deinit();

    const start_ns = std.time.nanoTimestamp();
    const deadline_ns = start_ns + @as(i128, duration_secs) * 1_000_000_000;
    var total_games: u64 = 0;

    std.debug.print("Starting 8-Deck Mono-Doctrine Hybrid GA ({d}s budget, {d} iters, {d} threads, seed={d})\n", .{
        duration_secs,
        max_iters,
        pool.threads.len,
        master_seed,
    });

    // Helper: evaluate all 8 elites against the other 7 elites (2 seeds x 2 sides = 28 games each)
    const refreshElites = struct {
        fn run(
            p: *std.Thread.Pool,
            a: std.mem.Allocator,
            el: *[N][2]DeckGenome,
            base_seed: u32,
            iters: u32,
            games_acc: *u64,
        ) void {
            var opp_buf: [N][N - 1]t.DeckConfig = undefined;
            var jobs: [N]EvalJob = undefined;
            var res: [N]EvalResult = undefined;
            var wg: std.Thread.WaitGroup = .{};
            for (0..N) |i| {
                var oi: usize = 0;
                for (0..N) |j| {
                    if (j == i) continue;
                    opp_buf[i][oi] = el[j][0].toDeckConfig();
                    oi += 1;
                }
                jobs[i] = .{
                    .cand_idx = i,
                    .cand_deck = el[i][0].toDeckConfig(),
                    .opp_decks = &opp_buf[i],
                    .base_seed = base_seed +% @as(u32, @intCast(i)) *% 71,
                    .max_iters = iters,
                };
                p.spawnWg(&wg, evalWorker, .{ jobs[i], &res[i], a });
            }
            p.waitAndWork(&wg);
            for (0..N) |i| {
                el[i][0].wins = res[i].wins;
                el[i][0].games = res[i].games;
                games_acc.* += res[i].tel.total_games;
                a.destroy(res[i].tel);
            }
            // Run a 2nd seed batch for 28 games per elite
            var wg2: std.Thread.WaitGroup = .{};
            for (0..N) |i| {
                jobs[i].base_seed = base_seed +% 10007 +% @as(u32, @intCast(i)) *% 71;
                p.spawnWg(&wg2, evalWorker, .{ jobs[i], &res[i], a });
            }
            p.waitAndWork(&wg2);
            for (0..N) |i| {
                el[i][0].wins += res[i].wins;
                el[i][0].games += res[i].games;
                games_acc.* += res[i].tel.total_games;
                a.destroy(res[i].tel);
            }
        }
    }.run;

    refreshElites(&pool, alloc, &elites, 20000, max_iters, &total_games);

    var gen: u32 = 1;
    while (std.time.nanoTimestamp() < deadline_ns) : (gen += 1) {
        // 2 mutants per shell = 16 mutants
        var mutants: [N * 2]DeckGenome = undefined;
        var opp_buf: [N][N - 1]t.DeckConfig = undefined;
        for (0..N) |i| {
            var oi: usize = 0;
            for (0..N) |j| {
                if (j == i) continue;
                opp_buf[i][oi] = elites[j][0].toDeckConfig();
                oi += 1;
            }
            mutants[i * 2] = mutateGenome(&elites[i][0], &elites[i][1], &shells[i], gen, false, &rng);
            mutants[i * 2 + 1] = mutateGenome(&elites[i][0], &elites[i][1], &shells[i], gen, false, &rng);
        }

        // Stage 1: 14 games per mutant (all 7 other elites x 2 sides) = 224 games
        var jobs1: [N * 2]EvalJob = undefined;
        var res1: [N * 2]EvalResult = undefined;
        {
            var wg: std.Thread.WaitGroup = .{};
            for (0..(N * 2)) |mi| {
                const si = mi / 2;
                jobs1[mi] = .{
                    .cand_idx = mi,
                    .cand_deck = mutants[mi].toDeckConfig(),
                    .opp_decks = &opp_buf[si],
                    .base_seed = 60000 +% gen *% 1013 +% @as(u32, @intCast(mi)) *% 41,
                    .max_iters = max_iters,
                };
                pool.spawnWg(&wg, evalWorker, .{ jobs1[mi], &res1[mi], alloc });
            }
            pool.waitAndWork(&wg);
            for (0..(N * 2)) |mi| {
                mutants[mi].wins = res1[mi].wins;
                mutants[mi].games = res1[mi].games;
                total_games += res1[mi].tel.total_games;
                alloc.destroy(res1[mi].tel);
            }
        }

        if (std.time.nanoTimestamp() >= deadline_ns) break;

        // Stage 2: pick best mutant per shell; if within 8pp of elite (or >=43%), confirm with +28 games (42 total)
        var promoted: [N]usize = undefined;
        var promoted_len: usize = 0;
        for (0..N) |si| {
            const m0 = si * 2;
            const m1 = si * 2 + 1;
            const best_m = if (mutants[m0].winRate() >= mutants[m1].winRate()) m0 else m1;
            const thresh = @min(elites[si][0].winRate() - 0.08, 0.43);
            if (mutants[best_m].winRate() >= thresh) {
                promoted[promoted_len] = best_m;
                promoted_len += 1;
            }
        }

        var replacements: usize = 0;
        if (promoted_len > 0) {
            var jobs2: [N * 2]EvalJob = undefined;
            var res2: [N * 2]EvalResult = undefined;
            var wg: std.Thread.WaitGroup = .{};
            for (promoted[0..promoted_len], 0..) |mi, pi| {
                const si = mi / 2;
                jobs2[pi * 2] = .{
                    .cand_idx = mi,
                    .cand_deck = mutants[mi].toDeckConfig(),
                    .opp_decks = &opp_buf[si],
                    .base_seed = 800000 +% gen *% 2029 +% @as(u32, @intCast(si)) *% 59,
                    .max_iters = max_iters,
                };
                jobs2[pi * 2 + 1] = .{
                    .cand_idx = mi,
                    .cand_deck = mutants[mi].toDeckConfig(),
                    .opp_decks = &opp_buf[si],
                    .base_seed = 950000 +% gen *% 2029 +% @as(u32, @intCast(si)) *% 59,
                    .max_iters = max_iters,
                };
                pool.spawnWg(&wg, evalWorker, .{ jobs2[pi * 2], &res2[pi * 2], alloc });
                pool.spawnWg(&wg, evalWorker, .{ jobs2[pi * 2 + 1], &res2[pi * 2 + 1], alloc });
            }
            pool.waitAndWork(&wg);

            for (promoted[0..promoted_len], 0..) |mi, pi| {
                const si = mi / 2;
                mutants[mi].wins += res2[pi * 2].wins + res2[pi * 2 + 1].wins;
                mutants[mi].games += res2[pi * 2].games + res2[pi * 2 + 1].games;
                total_games += res2[pi * 2].tel.total_games + res2[pi * 2 + 1].tel.total_games;
                alloc.destroy(res2[pi * 2].tel);
                alloc.destroy(res2[pi * 2 + 1].tel);

                if (mutants[mi].winRate() > elites[si][0].winRate()) {
                    elites[si][1] = elites[si][0];
                    elites[si][0] = mutants[mi];
                    replacements += 1;
                } else if (mutants[mi].winRate() > elites[si][1].winRate()) {
                    elites[si][1] = mutants[mi];
                }
            }
        }

        // Refresh elite baselines every 8 generations to prevent stale lucky-spike lock-in
        if (gen % 8 == 0) {
            refreshElites(&pool, alloc, &elites, 300000 +% gen *% 997, max_iters, &total_games);
        }

        const elapsed_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
        if (gen == 1 or gen % 5 == 0) {
            std.debug.print("Mono Gen {d: >3} | {d: >5.1}s | games={d: >5} ({d:.1}/s) | prom={d} repl={d}\n", .{
                gen,
                elapsed_s,
                total_games,
                @as(f64, @floatFromInt(total_games)) / elapsed_s,
                promoted_len,
                replacements,
            });
        }
    }

    const last_gen = if (gen > 1) gen - 1 else 1;
    std.debug.print("\nRunning final validation: 8-deck Evolved Round-Robin (560g) + Direct A/B vs Originals (320g)...\n", .{});

    // 1. Full 8-deck Evolved Round-Robin (28 pairs x 10 seeds x 2 sides = 560 games)
    const RRJob = struct {
        a: usize,
        b: usize,
        da: t.DeckConfig,
        db: t.DeckConfig,
        seeds: u32,
        base_seed: u32,
        iters: u32,
    };
    const RRRes = struct { wa: u32 = 0, wb: u32 = 0 };
    const rrWorker = struct {
        fn run(job: RRJob, out: *RRRes, a: std.mem.Allocator) void {
            const ws = a.create(hybrid.HybridWorkspace) catch return;
            defer a.destroy(ws);
            ws.* = .{};
            const tel = a.create(Telemetry) catch return;
            defer a.destroy(tel);
            tel.* = .{};
            var wa: u32 = 0;
            var wb: u32 = 0;
            var s: u32 = 0;
            while (s < job.seeds) : (s += 1) {
                const seed = job.base_seed +% s *% 31;
                if (playHybridGameWithTelemetry(ws, &job.da, &job.db, seed, job.iters, tel)) |w| {
                    if (w == 0) wa += 1 else wb += 1;
                }
                if (playHybridGameWithTelemetry(ws, &job.db, &job.da, seed, job.iters, tel)) |w| {
                    if (w == 1) wa += 1 else wb += 1;
                }
            }
            out.* = .{ .wa = wa, .wb = wb };
        }
    }.run;

    const N_PAIRS = (N * (N - 1)) / 2;
    var rr_jobs: [N_PAIRS]RRJob = undefined;
    var rr_res: [N_PAIRS]RRRes = undefined;
    var evolved_cfgs: [N]t.DeckConfig = undefined;
    for (0..N) |i| evolved_cfgs[i] = elites[i][0].toDeckConfig();

    var pi: usize = 0;
    for (0..N) |a| {
        for (a + 1..N) |b| {
            rr_jobs[pi] = .{
                .a = a,
                .b = b,
                .da = evolved_cfgs[a],
                .db = evolved_cfgs[b],
                .seeds = 10,
                .base_seed = 90000 +% @as(u32, @intCast(pi)) *% 100,
                .iters = max_iters,
            };
            pi += 1;
        }
    }

    var ab_jobs: [N]RRJob = undefined;
    var ab_res: [N]RRRes = undefined;
    for (0..N) |i| {
        ab_jobs[i] = .{
            .a = i,
            .b = i,
            .da = evolved_cfgs[i],
            .db = originals[i],
            .seeds = 20,
            .base_seed = 555000 +% @as(u32, @intCast(i)) *% 1009,
            .iters = max_iters,
        };
    }

    {
        var wg: std.Thread.WaitGroup = .{};
        for (0..N_PAIRS) |k| pool.spawnWg(&wg, rrWorker, .{ rr_jobs[k], &rr_res[k], alloc });
        for (0..N) |i| pool.spawnWg(&wg, rrWorker, .{ ab_jobs[i], &ab_res[i], alloc });
        pool.waitAndWork(&wg);
    }

    var rr_wins = [_]u32{0} ** N;
    var rr_games = [_]u32{0} ** N;
    for (0..N_PAIRS) |k| {
        rr_wins[rr_jobs[k].a] += rr_res[k].wa;
        rr_games[rr_jobs[k].a] += rr_res[k].wa + rr_res[k].wb;
        rr_wins[rr_jobs[k].b] += rr_res[k].wb;
        rr_games[rr_jobs[k].b] += rr_res[k].wa + rr_res[k].wb;
    }

    const total_s = @as(f64, @floatFromInt(std.time.nanoTimestamp() - start_ns)) / 1e9;
    std.debug.print("\n=== MONO-DOCTRINE HYBRID EVOLUTION COMPLETE (Gen {d}, {d} GA games, {d:.1}s) ===\n", .{
        last_gen,
        total_games,
        total_s,
    });
    std.debug.print("  {s: <32} | Evolved RR (140g) | vs Original (40g) | Gen\n", .{"Deck"});
    for (0..N) |i| {
        const rr_wr = @as(f64, @floatFromInt(rr_wins[i])) * 100.0 / @as(f64, @floatFromInt(rr_games[i]));
        const ab_tot = ab_res[i].wa + ab_res[i].wb;
        const ab_wr = @as(f64, @floatFromInt(ab_res[i].wa)) * 100.0 / @as(f64, @floatFromInt(ab_tot));
        std.debug.print("  {s: <32} | {d: >3}-{d: <3} ({d: >5.1}%)   | {d: >2}-{d: <2} ({d: >5.1}%)     | {d}\n", .{
            originals[i].name,
            rr_wins[i],
            rr_games[i] - rr_wins[i],
            rr_wr,
            ab_res[i].wa,
            ab_res[i].wb,
            ab_wr,
            elites[i][0].gen_born,
        });
    }

    // Save JSON report
    const file = try std.fs.cwd().createFile("evolve-mono-report.json", .{});
    defer file.close();
    const w = file.writer();
    try w.print("{{\"generation\":{d},\"gaGames\":{d},\"elapsedSec\":{d:.2},\"maxIters\":{d},\"decks\":[\n", .{
        last_gen,
        total_games,
        total_s,
        max_iters,
    });
    for (0..N) |i| {
        const g = &elites[i][0];
        if (i > 0) try w.writeAll(",\n");
        try w.print("  {{\"name\":\"{s}\",\"director\":\"{s}\",\"colony\":\"{s}\",\"rrWins\":{d},\"rrGames\":{d},\"abWins\":{d},\"abLosses\":{d},\"genBorn\":{d},\"cards\":[", .{
            originals[i].name,
            cd.CARDS[g.director_id].id,
            cd.CARDS[g.colony_id].id,
            rr_wins[i],
            rr_games[i],
            ab_res[i].wa,
            ab_res[i].wb,
            g.gen_born,
        });
        for (g.cards, 0..) |cid, ci| {
            if (ci > 0) try w.writeByte(',');
            try w.print("\"{s}\"", .{cd.CARDS[cid].id});
        }
        try w.writeAll("]}");
    }
    try w.writeAll("\n]}\n");
    std.debug.print("Saved evolve-mono-report.json\n", .{});
}

