const t = @import("types.zig");
const cd = @import("cards_data.zig");
const st = @import("state.zig");
const eff = @import("effects.zig");

pub const DefenderList = struct {
    items: [t.MAX_ARENA_UNITS + 1]t.AttackDefender = undefined,
    len: usize = 0,

    pub inline fn append(self: *DefenderList, d: t.AttackDefender) void {
        self.items[self.len] = d;
        self.len += 1;
    }

    pub inline fn slice(self: *const DefenderList) []const t.AttackDefender {
        return self.items[0..self.len];
    }
};

pub inline fn getOnAttackAbility(unit: *const t.UnitInstance) ?*const t.AbilitySpec {
    const card = &cd.CARDS[unit.card_num_id];
    if (card.card_type == .unit) {
        if (card.trigger) |*trig| {
            if (trig.timing == .on_attack) return trig;
        }
    } else if (card.card_type == .director) {
        if (card.on_attack) |*oa| return oa;
    }
    return null;
}

pub fn getLegalAttackDefenders(
    state: *const t.GameState,
    attacker_uid: u16,
    is_ambush: bool,
) DefenderList {
    var out = DefenderList{};
    const found = st.findUnitByUidConst(state, attacker_uid) orelse return out;
    if (!is_ambush and found.unit.exhausted) return out;

    const opp_id: t.PlayerId = 1 - found.player_id;
    const opp = &state.players[opp_id];
    const enemy_units = if (found.arena == .surface)
        opp.surface[0..opp.surface_len]
    else
        opp.orbital[0..opp.orbital_len];

    const has_saboteur = st.unitHasKeyword(found.unit, .saboteur);

    var targetable_units: [t.MAX_ARENA_UNITS]u16 = undefined;
    var targetable_len: usize = 0;
    var sentinels: [t.MAX_ARENA_UNITS]u16 = undefined;
    var sentinels_len: usize = 0;

    for (enemy_units) |*def| {
        const is_elusive = def.entered_round == state.round and st.unitHasKeyword(def, .elusive);
        if (is_elusive) continue;

        targetable_units[targetable_len] = def.uid;
        targetable_len += 1;
        if (st.unitHasKeyword(def, .sentinel)) {
            sentinels[sentinels_len] = def.uid;
            sentinels_len += 1;
        }
    }

    if (!has_saboteur and sentinels_len > 0) {
        var i: usize = 0;
        while (i < sentinels_len) : (i += 1) {
            out.append(.{ .kind = .unit, .uid = sentinels[i] });
        }
        return out;
    }

    var i: usize = 0;
    while (i < targetable_len) : (i += 1) {
        out.append(.{ .kind = .unit, .uid = targetable_units[i] });
    }
    if (!is_ambush) {
        out.append(.{ .kind = .colony });
    }
    return out;
}

pub const CombatOptions = struct {
    is_ambush: bool = false,
    targets: []const t.TargetRef = &.{},
    optional_cost_uid: ?u16 = null,
    has_take_optional: bool = false,
    take_optional: bool = false,
};

pub fn resolveCombat(
    state: *t.GameState,
    attacker_uid: u16,
    defender: t.AttackDefender,
    opts: CombatOptions,
) void {
    const atk_found = st.findUnitByUid(state, attacker_uid) orelse return;
    const attacker_owner = atk_found.player_id;
    const opp_id: t.PlayerId = 1 - attacker_owner;
    atk_found.unit.exhausted = true;

    // Step 2: Restore X
    const restore_val = st.getUnitRestore(atk_found.unit);
    if (restore_val > 0) {
        const owner_state = &state.players[attacker_owner];
        owner_state.colony_damage = @max(0, owner_state.colony_damage - restore_val);
    }

    // Step 3: On Attack trigger
    if (getOnAttackAbility(atk_found.unit)) |on_atk| {
        const ctx = eff.AbilityContext{
            .controller = attacker_owner,
            .source_unit_uid = atk_found.unit.uid,
            .source_arena = atk_found.arena,
            .defender = defender,
            .targets = opts.targets,
            .optional_cost_uid = opts.optional_cost_uid,
            .has_take_optional = opts.has_take_optional,
            .take_optional = opts.take_optional,
        };
        eff.resolveAbility(state, on_atk, &ctx, false);
        if (state.phase == .game_over) return;
    }

    const atk_still = st.findUnitByUid(state, attacker_uid) orelse return;
    const attacker = atk_still.unit;

    if (defender.kind == .colony) {
        const atk_eff = st.getUnitAtk(attacker, true);
        if (atk_eff > 0) {
            state.players[opp_id].colony_damage += atk_eff;
        }
        eff.defeatSweep(state, &.{});
        return;
    }

    const def_still = st.findUnitByUid(state, defender.uid) orelse return;
    const def_unit = def_still.unit;

    // Step 4: Saboteur pre-combat shield strip
    if (st.unitHasKeyword(attacker, .saboteur) and def_unit.has_shield) {
        def_unit.has_shield = false;
    }

    // Step 5: Simultaneous damage
    const attacker_eff_atk = st.getUnitAtk(attacker, true);
    const defender_atk = st.getUnitAtk(def_unit, false);
    const defender_armor = st.getUnitArmor(def_unit);
    const attacker_armor = st.getUnitArmor(attacker);

    const out_dmg: i16 = @max(0, attacker_eff_atk - defender_armor);
    const back_dmg: i16 = @max(0, defender_atk - attacker_armor);

    var actual_out = out_dmg;
    if (out_dmg > 0 and def_unit.has_shield) {
        def_unit.has_shield = false;
        actual_out = 0;
    }

    var actual_back = back_dmg;
    if (back_dmg > 0 and attacker.has_shield) {
        attacker.has_shield = false;
        actual_back = 0;
    }

    const rem_hp = st.getUnitRemainingHp(def_unit);

    if (actual_out > 0) {
        def_unit.damage += actual_out;
        state.enemy_unit_damaged_this_round[attacker_owner] = true;
    }
    if (actual_back > 0) {
        attacker.damage += actual_back;
        state.enemy_unit_damaged_this_round[opp_id] = true;
    }

    if (st.unitHasKeyword(attacker, .overwhelm) and actual_out > rem_hp) {
        state.players[opp_id].colony_damage += (actual_out - rem_hp);
    }

    eff.defeatSweep(state, &.{});
}
