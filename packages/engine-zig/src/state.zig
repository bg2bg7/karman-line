const std = @import("std");
const t = @import("types.zig");
const cd = @import("cards_data.zig");
const prng = @import("prng.zig");

pub const FoundUnit = struct {
    player_id: t.PlayerId,
    arena: t.Arena,
    index: u8,
    unit: *t.UnitInstance,
};

pub const FoundUnitConst = struct {
    player_id: t.PlayerId,
    arena: t.Arena,
    index: u8,
    unit: *const t.UnitInstance,
};

pub inline fn getCard(card_num_id: u16) *const t.CardDef {
    return &cd.CARDS[card_num_id];
}

pub inline fn getColonyMaxHp(player: *const t.PlayerState) i16 {
    return cd.CARDS[player.colony_card_num_id].hp;
}

pub inline fn getUnitRaid(unit: *const t.UnitInstance) i16 {
    return cd.CARDS[unit.card_num_id].raid;
}

pub inline fn getUnitRestore(unit: *const t.UnitInstance) i16 {
    return cd.CARDS[unit.card_num_id].restore;
}

pub inline fn getUnitArmor(unit: *const t.UnitInstance) i16 {
    return @as(i16, cd.CARDS[unit.card_num_id].armor) + @as(i16, unit.temp_armor_mod);
}

pub inline fn getUnitAtk(unit: *const t.UnitInstance, is_attacking: bool) i16 {
    const card = &cd.CARDS[unit.card_num_id];
    const raid_bonus: i16 = if (is_attacking) card.raid else 0;
    const total = card.atk + unit.plus_one_counters + unit.temp_atk_mod + raid_bonus;
    return if (total < 0) 0 else total;
}

pub inline fn getUnitMaxHp(unit: *const t.UnitInstance) i16 {
    const card = &cd.CARDS[unit.card_num_id];
    return card.hp + unit.plus_one_counters + unit.temp_hp_mod;
}

pub inline fn getUnitRemainingHp(unit: *const t.UnitInstance) i16 {
    return getUnitMaxHp(unit) - unit.damage;
}

pub inline fn unitHasKeyword(unit: *const t.UnitInstance, kw: t.StaticKeyword) bool {
    const bit: u8 = @intFromEnum(kw);
    return ((unit.temp_keywords_mask | cd.CARDS[unit.card_num_id].keywords_mask) & bit) != 0;
}

pub inline fn getUnitPrintedCost(unit: *const t.UnitInstance) u8 {
    return cd.CARDS[unit.card_num_id].cost;
}

pub fn findUnitByUid(state: *t.GameState, uid: u16) ?FoundUnit {
    inline for (0..2) |p| {
        const player = &state.players[p];
        var i: u8 = 0;
        while (i < player.surface_len) : (i += 1) {
            if (player.surface[i].uid == uid) {
                return .{
                    .player_id = @intCast(p),
                    .arena = .surface,
                    .index = i,
                    .unit = &player.surface[i],
                };
            }
        }
        i = 0;
        while (i < player.orbital_len) : (i += 1) {
            if (player.orbital[i].uid == uid) {
                return .{
                    .player_id = @intCast(p),
                    .arena = .orbital,
                    .index = i,
                    .unit = &player.orbital[i],
                };
            }
        }
    }
    return null;
}

pub fn findUnitByUidConst(state: *const t.GameState, uid: u16) ?FoundUnitConst {
    inline for (0..2) |p| {
        const player = &state.players[p];
        var i: u8 = 0;
        while (i < player.surface_len) : (i += 1) {
            if (player.surface[i].uid == uid) {
                return .{
                    .player_id = @intCast(p),
                    .arena = .surface,
                    .index = i,
                    .unit = &player.surface[i],
                };
            }
        }
        i = 0;
        while (i < player.orbital_len) : (i += 1) {
            if (player.orbital[i].uid == uid) {
                return .{
                    .player_id = @intCast(p),
                    .arena = .orbital,
                    .index = i,
                    .unit = &player.orbital[i],
                };
            }
        }
    }
    return null;
}

pub inline fn makeUnitInstance(
    uid: u16,
    card_num_id: u16,
    round: u16,
    exhausted: bool,
) t.UnitInstance {
    const has_shield = (cd.CARDS[card_num_id].keywords_mask & t.KEYWORD_SHIELDED) != 0;
    return .{
        .uid = uid,
        .card_num_id = card_num_id,
        .damage = 0,
        .plus_one_counters = 0,
        .temp_atk_mod = 0,
        .temp_hp_mod = 0,
        .temp_keywords_mask = 0,
        .temp_armor_mod = 0,
        .has_shield = has_shield,
        .exhausted = exhausted,
        .entered_round = round,
    };
}

pub inline fn computeAspectPenaltyForPool(
    colony_num_id: u16,
    director_num_id: u16,
    card_num_id: u16,
) i16 {
    const card = &cd.CARDS[card_num_id];
    if (card.aspects_len == 0) return 0;

    const colony = &cd.CARDS[colony_num_id];
    const director = &cd.CARDS[director_num_id];

    const pool0 = colony.aspects[0];
    const pool1 = director.aspects[0];
    const pool2 = director.aspects[1];
    var used0 = false;
    var used1 = false;
    var used2 = false;

    var penalty: i16 = 0;
    var i: usize = 0;
    while (i < card.aspects_len) : (i += 1) {
        const req = card.aspects[i];
        if (!used0 and pool0 == req) {
            used0 = true;
        } else if (!used1 and pool1 == req) {
            used1 = true;
        } else if (!used2 and pool2 == req) {
            used2 = true;
        } else {
            penalty += if (req.isStance()) 1 else 2;
        }
    }
    return penalty;
}

pub inline fn computeEffectiveCost(
    state: *const t.GameState,
    player_id: t.PlayerId,
    card_num_id: u16,
) i16 {
    const card = &cd.CARDS[card_num_id];
    if (card.card_type != .unit and card.card_type != .event) return 0;

    const player = &state.players[player_id];
    const penalty = computeAspectPenaltyForPool(
        player.colony_card_num_id,
        player.director_card_num_id,
        card_num_id,
    );
    var cost: i16 = @as(i16, card.cost) + penalty;
    if (player.next_play_discount.active and player.next_play_discount.card_num_id == card_num_id) {
        cost -= @as(i16, player.next_play_discount.amount);
    }
    if (card.card_type == .event) {
        cost += @as(i16, player.event_cost_tax_this_round);
    }
    return if (cost < 0) 0 else cost;
}

pub inline fn canAffordCost(player: *const t.PlayerState, cost: i16, allow_capacitor: bool) bool {
    const cap: i16 = if (allow_capacitor) @as(i16, player.capacitor) else 0;
    const delta_v: i16 = if (player.has_delta_v_cell) 1 else 0;
    return @as(i16, player.ready_resources) + cap + delta_v >= cost;
}

pub inline fn spendResourcesForCost(player: *t.PlayerState, cost: i16, allow_capacitor: bool) void {
    var remaining: i16 = cost;
    if (allow_capacitor and player.capacitor == 1 and remaining > 0) {
        player.capacitor = 0;
        remaining -= 1;
    }
    if (remaining > 0) {
        const use_ready: i16 = @min(@as(i16, player.ready_resources), remaining);
        player.ready_resources -= @intCast(use_ready);
        remaining -= use_ready;
    }
    if (remaining == 1 and player.has_delta_v_cell) {
        player.has_delta_v_cell = false;
        remaining = 0;
    }
}

pub fn checkTerminal(state: *t.GameState) bool {
    if (state.phase == .game_over) return true;

    const p0_max = getColonyMaxHp(&state.players[0]);
    const p1_max = getColonyMaxHp(&state.players[1]);
    const p0_dead = state.players[0].colony_damage >= p0_max;
    const p1_dead = state.players[1].colony_damage >= p1_max;

    if (!p0_dead and !p1_dead) return false;

    if (p0_dead and p1_dead) {
        state.winner = state.priority_player;
    } else if (p0_dead) {
        state.winner = 1;
    } else {
        state.winner = 0;
    }

    state.phase = .game_over;
    state.pending_discard_count = 0;
    state.pending_ambush_unit_uid = null;
    state.setup_pending_len = 0;
    return true;
}

fn buildPlayerState(
    deck_cfg: *const t.DeckConfig,
    rng: *prng.RngState,
    has_delta_v_cell: bool,
) t.PlayerState {
    var ps = t.PlayerState{
        .colony_card_num_id = deck_cfg.colony_num_id,
        .director_card_num_id = deck_cfg.director_num_id,
        .has_delta_v_cell = has_delta_v_cell,
    };

    const n = deck_cfg.main_deck.len;
    @memcpy(ps.deck[0..n], deck_cfg.main_deck[0..n]);
    ps.deck_len = @intCast(n);

    @memcpy(ps.starting_deck[0..n], deck_cfg.main_deck[0..n]);
    ps.starting_deck_len = @intCast(n);
    std.mem.sort(u16, ps.starting_deck[0..n], {}, std.sort.asc(u16));

    prng.shuffleInPlace(u16, rng, ps.deck[0..ps.deck_len]);

    const opening_draw: usize = @min(6, ps.deck_len);
    var i: usize = 0;
    while (i < opening_draw) : (i += 1) {
        ps.pushHand(ps.popDeck());
    }
    return ps;
}

pub fn createMatch(
    deck0: *const t.DeckConfig,
    deck1: *const t.DeckConfig,
    seed: u32,
    open_decklists: bool,
) t.GameState {
    var rng = prng.seedPrng(seed);
    const priority_player: t.PlayerId = @intCast(prng.nextInt(&rng, 2));
    const other_player: t.PlayerId = 1 - priority_player;

    const p0 = buildPlayerState(deck0, &rng, priority_player != 0);
    const p1 = buildPlayerState(deck1, &rng, priority_player != 1);

    return .{
        .open_decklists = open_decklists,
        .round = 1,
        .phase = .setup_mulligan,
        .active_player = priority_player,
        .priority_player = priority_player,
        .priority_claimed_by = null,
        .passed_consecutively = 0,
        .winner = null,
        .next_uid = 1,
        .rng = rng,
        .players = .{ p0, p1 },
        .setup_pending = .{ priority_player, other_player },
        .setup_pending_len = 2,
        .pending_discard_count = 0,
        .return_phase_after_discard = .action,
        .pending_ambush_unit_uid = null,
        .enemy_unit_damaged_this_round = .{ false, false },
        .ply = 0,
    };
}
