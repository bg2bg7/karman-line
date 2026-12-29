/**
 * Deterministic 32-bit PRNG (sfc32) operating directly on a flat 4-tuple
 * stored inside GameState.rng. Zero allocations, identical across Node,
 * browsers, and Web Workers.
 */

export type RngState = [number, number, number, number];

/**
 * Seeds a 128-bit sfc32 state tuple from a single 32-bit integer seed.
 * Uses SplitMix32 mixing followed by 15 warmup steps so adjacent seeds
 * (0, 1, 2, ...) yield uncorrelated streams.
 */
export function seedPrng(seed: number): RngState {
  let z = seed >>> 0;
  const splitmix = (): number => {
    z = (z + 0x9e3779b9) >>> 0;
    let t = z ^ (z >>> 16);
    t = Math.imul(t, 0x21f0aaad) >>> 0;
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97) >>> 0;
    return (t ^ (t >>> 15)) >>> 0;
  };

  const rng: RngState = [splitmix(), splitmix(), splitmix(), splitmix()];
  for (let i = 0; i < 15; i++) {
    nextUint32(rng);
  }
  return rng;
}

/**
 * Advances the sfc32 state in place and returns an unsigned 32-bit integer.
 */
export function nextUint32(rng: RngState): number {
  let a = rng[0] >>> 0;
  let b = rng[1] >>> 0;
  let c = rng[2] >>> 0;
  let d = rng[3] >>> 0;
  const t = (a + b + d) >>> 0;
  d = (d + 1) >>> 0;
  a = (b ^ (b >>> 9)) >>> 0;
  b = (c + (c << 3)) >>> 0;
  c = (((c << 21) | (c >>> 11)) + t) >>> 0;
  rng[0] = a;
  rng[1] = b;
  rng[2] = c;
  rng[3] = d;
  return t;
}

/**
 * Returns an unbiased integer in [0, max).
 * If max <= 1, returns 0 without advancing the PRNG.
 */
export function nextInt(rng: RngState, max: number): number {
  if (max <= 1) return 0;
  const range = max >>> 0;
  const threshold = (0x100000000 - (0x100000000 % range)) >>> 0;
  let r = nextUint32(rng);
  if (threshold !== 0) {
    while (r >= threshold) {
      r = nextUint32(rng);
    }
  }
  return r % range;
}

/**
 * Unbiased Fisher-Yates in-place shuffle using the provided PRNG state.
 */
export function shuffleInPlace<T>(rng: RngState, arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextInt(rng, i + 1);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}
