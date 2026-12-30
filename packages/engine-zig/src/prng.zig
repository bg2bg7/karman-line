const std = @import("std");

pub const RngState = [4]u32;

/// Exact port of packages/engine/src/prng.ts (SplitMix32 + sfc32 + 15 warmup steps).
pub fn seedPrng(seed: u32) RngState {
    var z: u32 = seed;
    const splitmix = struct {
        inline fn next(zp: *u32) u32 {
            zp.* = zp.* +% 0x9e3779b9;
            var t: u32 = zp.* ^ (zp.* >> 16);
            t = t *% 0x21f0aaad;
            t = t ^ (t >> 15);
            t = t *% 0x735a2d97;
            return t ^ (t >> 15);
        }
    };

    var rng: RngState = .{
        splitmix.next(&z),
        splitmix.next(&z),
        splitmix.next(&z),
        splitmix.next(&z),
    };
    var i: usize = 0;
    while (i < 15) : (i += 1) {
        _ = nextUint32(&rng);
    }
    return rng;
}

pub inline fn nextUint32(rng: *RngState) u32 {
    var a: u32 = rng[0];
    var b: u32 = rng[1];
    var c: u32 = rng[2];
    var d: u32 = rng[3];
    const t: u32 = a +% b +% d;
    d = d +% 1;
    a = b ^ (b >> 9);
    b = c +% (c << 3);
    c = ((c << 21) | (c >> 11)) +% t;
    rng[0] = a;
    rng[1] = b;
    rng[2] = c;
    rng[3] = d;
    return t;
}

pub inline fn nextInt(rng: *RngState, max: usize) usize {
    if (max <= 1) return 0;
    const range: u32 = @intCast(max);
    // Exact JS: (0x100000000 - (0x100000000 % range)) >>> 0
    const rem: u64 = 0x100000000 % @as(u64, range);
    const threshold: u32 = @truncate(0x100000000 - rem);
    var r = nextUint32(rng);
    if (threshold != 0) {
        while (r >= threshold) {
            r = nextUint32(rng);
        }
    }
    return @intCast(r % range);
}

pub inline fn shuffleInPlace(comptime T: type, rng: *RngState, slice: []T) void {
    if (slice.len <= 1) return;
    var i: usize = slice.len - 1;
    while (i > 0) : (i -= 1) {
        const j = nextInt(rng, i + 1);
        const tmp = slice[i];
        slice[i] = slice[j];
        slice[j] = tmp;
    }
}

/// Exact JS gauntlet per-action seed:
/// ((seed * 2654435761) ^ (ply * 2246822519) ^ (active + 1)) >>> 0
/// Note: JS multiplies in f64 then truncates via ToInt32 before XOR.
pub inline fn jsActionSeed(seed: u32, ply: u32, active: u1) u32 {
    const a_f: f64 = @as(f64, @floatFromInt(seed)) * 2654435761.0;
    const b_f: f64 = @as(f64, @floatFromInt(ply)) * 2246822519.0;
    const a: u32 = jsToUint32(a_f);
    const b: u32 = jsToUint32(b_f);
    return a ^ b ^ (@as(u32, active) + 1);
}

inline fn jsToUint32(val: f64) u32 {
    // JS ToUint32: mod 2^32 after truncating toward zero
    const int64: i64 = @intFromFloat(@trunc(val));
    return @truncate(@as(u64, @bitCast(int64)));
}
