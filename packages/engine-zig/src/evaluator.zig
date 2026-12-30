const std = @import("std");
const t = @import("types.zig");
const st = @import("state.zig");

const SCORE_SCALE: f64 = 30.0;
const NON_TERMINAL_CLAMP: f64 = 0.999999;

inline fn colonyDangerPenalty(hp: f64) f64 {
    if (hp > 8.0) return 0.0;
    const deficit = 8.0 - @max(0.0, hp);
    return deficit * deficit * 0.25;
}

inline fn effectiveResources(total_resources: u8) f64 {
    const tr: f64 = @floatFromInt(total_resources);
    if (total_resources <= 7) return tr;
    return 7.0 + (tr - 7.0) * 0.35;
}

inline fn unitBoardValue(unit: *const t.UnitInstance) f64 {
    @setFloatMode(.strict);
    const base_atk: f64 = @floatFromInt(st.getUnitAtk(unit, false));
    const raid_bonus: f64 = @floatFromInt(st.getUnitRaid(unit));
    const effective_atk = base_atk + raid_bonus * 0.5;
    const rem_hp_i: i16 = @max(0, st.getUnitRemainingHp(unit));
    const remaining_hp: f64 = @floatFromInt(rem_hp_i);
    const armor: f64 = @floatFromInt(st.getUnitArmor(unit));
    const restore_val: f64 = @as(f64, @floatFromInt(st.getUnitRestore(unit))) * 0.8;
    const shield_val: f64 = if (unit.has_shield) 2.2 else 0.0;
    const sentinel_val: f64 = if (st.unitHasKeyword(unit, .sentinel)) 1.0 else 0.0;
    const elusive_val: f64 = if (st.unitHasKeyword(unit, .elusive)) 0.9 else 0.0;
    const saboteur_val: f64 = if (st.unitHasKeyword(unit, .saboteur)) 0.8 else 0.0;
    const overwhelm_val: f64 = if (st.unitHasKeyword(unit, .overwhelm)) 0.6 else 0.0;
    const ready_val: f64 = if (!unit.exhausted) 0.4 + effective_atk * 0.25 else 0.0;

    return effective_atk * 1.1 +
        remaining_hp * 0.9 +
        armor * 1.3 +
        restore_val +
        shield_val +
        sentinel_val +
        elusive_val +
        saboteur_val +
        overwhelm_val +
        ready_val;
}

inline fn sumUnitsValue(units: []const t.UnitInstance) f64 {
    @setFloatMode(.strict);
    var sum: f64 = 0.0;
    for (units) |*u| {
        sum += unitBoardValue(u);
    }
    return sum;
}

extern "c" fn tanh(x: f64) f64;

pub inline fn squashRawScore(raw_score: f64) f64 {
    @setFloatMode(.strict);
    const squashed = tanh(raw_score / SCORE_SCALE);
    if (squashed >= NON_TERMINAL_CLAMP) return NON_TERMINAL_CLAMP;
    if (squashed <= -NON_TERMINAL_CLAMP) return -NON_TERMINAL_CLAMP;
    return squashed;
}

pub fn evaluateStateRaw(state: *const t.GameState, perspective: t.PlayerId) f64 {
    @setFloatMode(.strict);
    const opp_id: t.PlayerId = 1 - perspective;
    const me = &state.players[perspective];
    const opp = &state.players[opp_id];

    const my_hp_i: i16 = @max(0, st.getColonyMaxHp(me) - me.colony_damage);
    const opp_hp_i: i16 = @max(0, st.getColonyMaxHp(opp) - opp.colony_damage);
    const my_hp: f64 = @floatFromInt(my_hp_i);
    const opp_hp: f64 = @floatFromInt(opp_hp_i);
    const hp_score = (my_hp - opp_hp) * 1.2 + (colonyDangerPenalty(opp_hp) - colonyDangerPenalty(my_hp));

    const my_board = sumUnitsValue(me.surface[0..me.surface_len]) + sumUnitsValue(me.orbital[0..me.orbital_len]);
    const opp_board = sumUnitsValue(opp.surface[0..opp.surface_len]) + sumUnitsValue(opp.orbital[0..opp.orbital_len]);
    const board_score = my_board - opp_board;

    var director_score: f64 = 0.0;
    if (!me.director_in_command) director_score += 3.5;
    if (!opp.director_in_command) director_score -= 3.5;

    const res_score = (effectiveResources(me.total_resources) - effectiveResources(opp.total_resources)) * 1.4;
    const hand_score = (@as(f64, @floatFromInt(me.hand_len)) - @as(f64, @floatFromInt(opp.hand_len))) * 1.1;

    var tempo_res_score: f64 = 0.0;
    if (state.phase == .action or state.phase == .pending_ambush) {
        const my_tr: f64 = if (me.hand_len > 0)
            @as(f64, @floatFromInt(@min(@as(u16, me.ready_resources), @as(u16, me.hand_len) * 2))) * 0.35
        else
            0.0;
        const opp_tr: f64 = if (opp.hand_len > 0)
            @as(f64, @floatFromInt(@min(@as(u16, opp.ready_resources), @as(u16, opp.hand_len) * 2))) * 0.35
        else
            0.0;
        tempo_res_score = my_tr - opp_tr;
    }

    const priority_holder = state.priority_claimed_by orelse state.priority_player;
    const priority_score: f64 = if (priority_holder == perspective) 1.25 else -1.25;

    return hp_score + board_score + director_score + res_score + hand_score + tempo_res_score + priority_score;
}

pub fn evaluateState(state: *const t.GameState, perspective: t.PlayerId) f64 {
    @setFloatMode(.strict);
    if (state.winner) |w| {
        return if (w == perspective) 1.0 else -1.0;
    }
    return squashRawScore(evaluateStateRaw(state, perspective));
}
