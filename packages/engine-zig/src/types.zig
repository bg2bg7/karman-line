const std = @import("std");

pub const PlayerId = u1;

pub const GamePhase = enum(u8) {
    setup_mulligan = 0,
    setup_resources = 1,
    action = 2,
    pending_discard = 3,
    pending_ambush = 4,
    regroup_discard = 5,
    regroup_resource = 6,
    game_over = 7,
};

pub const Arena = enum(u8) {
    surface = 0,
    orbital = 1,
};

pub const CardType = enum(u8) {
    colony = 0,
    director = 1,
    unit = 2,
    event = 3,
    token = 4,
};

pub const Aspect = enum(u8) {
    kinetic = 0,
    logistics = 1,
    cybernetics = 2,
    subversion = 3,
    dominion = 4,
    symbiosis = 5,

    pub inline fn isStance(self: Aspect) bool {
        return self == .dominion or self == .symbiosis;
    }
};

pub const KEYWORD_SENTINEL: u8 = 1;
pub const KEYWORD_SHIELDED: u8 = 2;
pub const KEYWORD_OVERWHELM: u8 = 4;
pub const KEYWORD_AMBUSH: u8 = 8;
pub const KEYWORD_SABOTEUR: u8 = 16;
pub const KEYWORD_ELUSIVE: u8 = 32;

pub const StaticKeyword = enum(u8) {
    sentinel = 1,
    shielded = 2,
    overwhelm = 4,
    ambush = 8,
    saboteur = 16,
    elusive = 32,
};

pub const TempKeyword = enum(u8) {
    overwhelm = 0,
    armor_1 = 1,
};

pub const TokenKind = enum(u8) {
    drone = 0,
    microsat = 1,
};

pub const TriggerTiming = enum(u8) {
    command_action = 0,
    on_play = 1,
    on_attack = 2,
    on_defeat = 3,
    event = 4,
};

pub const OptionalCostKind = enum(u8) {
    exhaust_friendly_unit = 0,
    defeat_friendly_unit = 1,
    damage_friendly_unit = 2,
    bounce_friendly_unit = 3,
};

pub const TargetScope = enum(u8) {
    friendly_unit = 0,
    enemy_unit = 1,
    any_unit = 2,
    any_unit_or_friendly_colony = 3,
    enemy_unit_or_resource = 4,
};

pub const UnitTargetFilter = struct {
    arena: ?Arena = null,
    same_arena_as_self: bool = false,
    same_arena_as_slot: ?u8 = null,
    distinct_from_slot: ?u8 = null,
    same_arena_group: bool = false,
    exclude_self: bool = false,
    exclude_director: bool = false,
    max_cost: ?u8 = null,
    max_remaining_hp: ?i16 = null,
    damaged_only: bool = false,
    exhausted_only: bool = false,
    ready_only: bool = false,
    keyword: ?StaticKeyword = null,
    is_drone: bool = false,
    is_drone_or_max_cost_1: bool = false,
};

pub const TargetSlotSpec = struct {
    slot: u8,
    scope: TargetScope,
    min_count: u8 = 1,
    max_count: u8 = 1,
    has_filter: bool = false,
    filter: UnitTargetFilter = .{},
};

pub const EffectTargetKind = enum(u8) {
    slot = 0,
    self = 1,
    friendly_colony = 2,
    enemy_colony = 3,
    all_units = 4,
    all_friendly_units = 5,
    all_enemy_units = 6,
};

pub const EffectTarget = struct {
    kind: EffectTargetKind,
    slot: u8 = 0,
    arena: ?Arena = null,
    exclude_self: bool = false,
};

pub const ConditionOp = enum(u8) {
    played_card_this_round = 0,
    controls_unit = 1,
    controls_both_arenas = 2,
    enemy_unit_damaged_this_round = 3,
    min_resources = 4,
    defender_is_colony = 5,
    defender_is_exhausted = 6,
    optional_cost_paid = 7,
};

pub const ConditionCardType = enum(u8) {
    none = 0,
    event = 1,
    unit = 2,
};

pub const ConditionAST = struct {
    op: ConditionOp,
    arena: ?Arena = null,
    card_type: ConditionCardType = .none,
    keyword: ?StaticKeyword = null,
    exclude_self: bool = false,
    count: u8 = 0,
};

pub const EffectOp = enum(u8) {
    deal_damage = 0,
    heal_damage = 1,
    defeat_unit = 2,
    modify_temp_stats = 3,
    grant_temp_keyword = 4,
    add_counters = 5,
    grant_shield = 6,
    create_tokens = 7,
    ramp_top_deck = 8,
    ready_resources = 9,
    exhaust_enemy_res = 10,
    exhaust_units = 11,
    bounce_unit = 12,
    draw_cards = 13,
};

pub const AtomicEffectAST = struct {
    op: EffectOp,
    amount: i16 = 0,
    amount_is_source_atk: bool = false,
    source_slot: ?u8 = null,
    colony_amount: ?i16 = null,
    atk_delta: i16 = 0,
    hp_delta: i16 = 0,
    count: u8 = 0,
    temp_keyword: TempKeyword = .overwhelm,
    token: TokenKind = .drone,
    cost_discount_this_round: u8 = 0,
    then_discard: u8 = 0,
    tax_opponent_events: u8 = 0,
    target: EffectTarget = .{ .kind = .self },
    arena_bonus_arena: ?Arena = null,
    arena_bonus_amount: i16 = 0,
    has_conditional_amount: bool = false,
    conditional_amount_cond: ConditionAST = .{ .op = .controls_both_arenas },
    conditional_amount_val: i16 = 0,
    has_condition: bool = false,
    condition: ConditionAST = .{ .op = .controls_both_arenas },
};

pub const OptionalCostSpec = struct {
    kind: OptionalCostKind,
    amount: i16 = 1,
    has_filter: bool = false,
    filter: UnitTargetFilter = .{},
};

pub const AbilitySpec = struct {
    timing: TriggerTiming,
    optional: bool = false,
    has_condition: bool = false,
    condition: ConditionAST = .{ .op = .controls_both_arenas },
    resource_cost: u8 = 0,
    exhaust_director: bool = true,
    has_optional_cost: bool = false,
    optional_cost: OptionalCostSpec = .{ .kind = .exhaust_friendly_unit },
    target_slots: []const TargetSlotSpec = &.{},
    effects: []const AtomicEffectAST = &.{},
};

pub const CardDef = struct {
    id: []const u8,
    card_type: CardType,
    aspects: [2]Aspect = .{ .kinetic, .kinetic },
    aspects_len: u8 = 0,
    cost: u8 = 0, // printed cost for UNIT/EVENT/TOKEN, deployCost for DIRECTOR
    arena: Arena = .surface,
    atk: i16 = 0,
    hp: i16 = 0, // colony max HP for COLONY
    keywords_mask: u8 = 0,
    armor: u8 = 0,
    raid: u8 = 0,
    restore: u8 = 0,
    is_interactive_disruptor: bool = false,
    heals_colony_on_trigger: bool = false,
    ramps_on_trigger: bool = false,
    removes_on_event: bool = false,
    command_action: ?AbilitySpec = null,
    on_attack: ?AbilitySpec = null,
    trigger: ?AbilitySpec = null,
    ability: ?AbilitySpec = null,
};

pub const MAX_DECK_SIZE = 44;
pub const MAX_HAND_SIZE = 16;
pub const MAX_DISCARD_SIZE = 44;
pub const MAX_RESOURCED_SIZE = 24;
pub const MAX_ARENA_UNITS = 6;
pub const MAX_TARGETS = 4;
pub const MAX_LEGAL_ACTIONS = 160;

pub const UnitInstance = struct {
    uid: u16,
    card_num_id: u16,
    damage: i16,
    plus_one_counters: i16,
    temp_atk_mod: i16,
    temp_hp_mod: i16,
    temp_keywords_mask: u8,
    temp_armor_mod: u8,
    has_shield: bool,
    exhausted: bool,
    entered_round: u16,
};

pub const NextPlayDiscount = struct {
    active: bool = false,
    card_num_id: u16 = 0,
    amount: u8 = 0,
};

pub const PlayerState = struct {
    colony_card_num_id: u16 = 0,
    colony_damage: i16 = 0,
    director_card_num_id: u16 = 0,
    director_in_command: bool = true,
    director_exhausted: bool = false,
    director_deploy_count: u8 = 0,
    total_resources: u8 = 0,
    ready_resources: u8 = 0,
    capacitor: u8 = 0,
    has_delta_v_cell: bool = false,
    event_cost_tax_this_round: u8 = 0,
    next_play_discount: NextPlayDiscount = .{},
    played_orbital_this_round: bool = false,
    played_event_this_round: bool = false,

    resourced: [MAX_RESOURCED_SIZE]u16 = undefined,
    resourced_len: u8 = 0,

    starting_deck: [MAX_DECK_SIZE]u16 = undefined,
    starting_deck_len: u8 = 0,

    hand: [MAX_HAND_SIZE]u16 = undefined,
    hand_len: u8 = 0,

    deck: [MAX_DECK_SIZE]u16 = undefined,
    deck_len: u8 = 0,

    discard: [MAX_DISCARD_SIZE]u16 = undefined,
    discard_len: u8 = 0,

    surface: [MAX_ARENA_UNITS]UnitInstance = undefined,
    surface_len: u8 = 0,

    orbital: [MAX_ARENA_UNITS]UnitInstance = undefined,
    orbital_len: u8 = 0,

    pub inline fn pushHand(self: *PlayerState, card_id: u16) void {
        self.hand[self.hand_len] = card_id;
        self.hand_len += 1;
    }

    pub inline fn removeHandAt(self: *PlayerState, idx: u8) u16 {
        const val = self.hand[idx];
        var i: usize = idx;
        while (i + 1 < self.hand_len) : (i += 1) {
            self.hand[i] = self.hand[i + 1];
        }
        self.hand_len -= 1;
        return val;
    }

    pub inline fn pushDeck(self: *PlayerState, card_id: u16) void {
        self.deck[self.deck_len] = card_id;
        self.deck_len += 1;
    }

    pub inline fn popDeck(self: *PlayerState) u16 {
        self.deck_len -= 1;
        return self.deck[self.deck_len];
    }

    pub inline fn pushDiscard(self: *PlayerState, card_id: u16) void {
        self.discard[self.discard_len] = card_id;
        self.discard_len += 1;
    }

    pub inline fn pushResourced(self: *PlayerState, card_id: u16) void {
        self.resourced[self.resourced_len] = card_id;
        self.resourced_len += 1;
    }

    pub inline fn pushUnit(self: *PlayerState, arena: Arena, u: UnitInstance) void {
        if (arena == .surface) {
            self.surface[self.surface_len] = u;
            self.surface_len += 1;
        } else {
            self.orbital[self.orbital_len] = u;
            self.orbital_len += 1;
        }
    }

    pub inline fn removeUnitAt(self: *PlayerState, arena: Arena, idx: u8) UnitInstance {
        if (arena == .surface) {
            const val = self.surface[idx];
            var i: usize = idx;
            while (i + 1 < self.surface_len) : (i += 1) {
                self.surface[i] = self.surface[i + 1];
            }
            self.surface_len -= 1;
            return val;
        } else {
            const val = self.orbital[idx];
            var i: usize = idx;
            while (i + 1 < self.orbital_len) : (i += 1) {
                self.orbital[i] = self.orbital[i + 1];
            }
            self.orbital_len -= 1;
            return val;
        }
    }
};

pub const GameState = struct {
    open_decklists: bool = true,
    round: u16 = 1,
    phase: GamePhase = .setup_mulligan,
    active_player: PlayerId = 0,
    priority_player: PlayerId = 0,
    priority_claimed_by: ?PlayerId = null,
    passed_consecutively: u8 = 0,
    winner: ?PlayerId = null,
    next_uid: u16 = 1,
    rng: [4]u32 = .{ 0, 0, 0, 0 },
    players: [2]PlayerState = .{ .{}, .{} },
    setup_pending: [2]PlayerId = .{ 0, 1 },
    setup_pending_len: u8 = 0,
    pending_discard_count: u8 = 0,
    return_phase_after_discard: GamePhase = .action,
    pending_ambush_unit_uid: ?u16 = null,
    enemy_unit_damaged_this_round: [2]bool = .{ false, false },
    ply: u32 = 0,

    pub inline fn shiftSetupPending(self: *GameState) void {
        if (self.setup_pending_len == 0) return;
        if (self.setup_pending_len == 2) {
            self.setup_pending[0] = self.setup_pending[1];
        }
        self.setup_pending_len -= 1;
    }
};

pub const TargetRefKind = enum(u8) {
    unit = 0,
    colony = 1,
    enemy_resource = 2,
};

pub const TargetRef = struct {
    kind: TargetRefKind = .unit,
    uid: u16 = 0,
    player: PlayerId = 0,
};

pub const DefenderKind = enum(u8) {
    unit = 0,
    colony = 1,
};

pub const AttackDefender = struct {
    kind: DefenderKind = .colony,
    uid: u16 = 0,
};

pub const ActionType = enum(u8) {
    keep_hand = 0,
    mulligan = 1,
    setup_resource = 2,
    play_card = 3,
    attack = 4,
    activate_director = 5,
    deploy_director = 6,
    claim_priority = 7,
    pass = 8,
    ambush_attack = 9,
    skip_ambush = 10,
    discard_card = 11,
    regroup_resource = 12,
    skip_resource = 13,
};

pub const GameAction = struct {
    action_type: ActionType,
    // Mulligan bitmask (bit i = toss hand[i])
    mulligan_mask: u16 = 0,
    // SETUP_RESOURCE indices [idx0, idx1] or handIndex for PLAY_CARD/DISCARD_CARD/REGROUP_RESOURCE
    idx0: u8 = 0,
    idx1: u8 = 0,
    // ATTACK / AMBUSH_ATTACK
    attacker_uid: u16 = 0,
    defender: AttackDefender = .{},
    // Ability bindings
    targets: [MAX_TARGETS]TargetRef = undefined,
    targets_len: u8 = 0,
    has_optional_cost: bool = false,
    optional_cost_uid: u16 = 0,
    has_take_optional: bool = false,
    take_optional: bool = false,

    /// Deterministic 64-bit canonical key for ISMCTS tree edges (replaces string actionKey!)
    pub fn key64(self: GameAction) u64 {
        var h: u64 = 0xcbf29ce484222325; // FNV-1a 64-bit offset basis
        const prime: u64 = 0x100000001b3;
        h = (h ^ @intFromEnum(self.action_type)) *% prime;
        switch (self.action_type) {
            .keep_hand, .deploy_director, .claim_priority, .pass, .skip_ambush, .skip_resource => {},
            .mulligan => {
                h = (h ^ self.mulligan_mask) *% prime;
            },
            .setup_resource => {
                h = (h ^ self.idx0) *% prime;
                h = (h ^ self.idx1) *% prime;
            },
            .discard_card, .regroup_resource => {
                h = (h ^ self.idx0) *% prime;
            },
            .play_card => {
                h = (h ^ self.idx0) *% prime;
                h = mixTargets(h, self.targets[0..self.targets_len], self.has_optional_cost, self.optional_cost_uid, false);
            },
            .attack => {
                h = (h ^ self.attacker_uid) *% prime;
                h = (h ^ @intFromEnum(self.defender.kind)) *% prime;
                if (self.defender.kind == .unit) {
                    h = (h ^ self.defender.uid) *% prime;
                }
                h = mixTargets(h, self.targets[0..self.targets_len], self.has_optional_cost, self.optional_cost_uid, self.take_optional);
            },
            .ambush_attack => {
                h = (h ^ self.defender.uid) *% prime;
                h = mixTargets(h, self.targets[0..self.targets_len], self.has_optional_cost, self.optional_cost_uid, self.take_optional);
            },
            .activate_director => {
                h = mixTargets(h, self.targets[0..self.targets_len], self.has_optional_cost, self.optional_cost_uid, false);
            },
        }
        return h;
    }

    fn mixTargets(h_in: u64, targets: []const TargetRef, has_opt: bool, opt_uid: u16, take_opt: bool) u64 {
        const prime: u64 = 0x100000001b3;
        var h = (h_in ^ targets.len) *% prime;
        for (targets) |t| {
            h = (h ^ @intFromEnum(t.kind)) *% prime;
            switch (t.kind) {
                .unit => h = (h ^ t.uid) *% prime,
                .colony => h = (h ^ t.player) *% prime,
                .enemy_resource => {},
            }
        }
        h = (h ^ @as(u64, if (has_opt) 1 else 0)) *% prime;
        if (has_opt) h = (h ^ opt_uid) *% prime;
        h = (h ^ @as(u64, if (take_opt) 1 else 0)) *% prime;
        return h;
    }
};

pub const ActionList = struct {
    items: [MAX_LEGAL_ACTIONS]GameAction = undefined,
    len: usize = 0,

    pub inline fn append(self: *ActionList, act: GameAction) void {
        if (self.len < MAX_LEGAL_ACTIONS) {
            self.items[self.len] = act;
            self.len += 1;
        }
    }

    pub inline fn slice(self: *const ActionList) []const GameAction {
        return self.items[0..self.len];
    }

    pub inline fn sliceMut(self: *ActionList) []GameAction {
        return self.items[0..self.len];
    }
};

pub const DeckConfig = struct {
    name: []const u8,
    colony_num_id: u16,
    director_num_id: u16,
    main_deck: [40]u16,
};

pub const RulesFlags = struct {
    max_hand_size: u8 = 7,
    max_arena_units: u8 = 6,
    fatigue_damage: i16 = 3,
};
