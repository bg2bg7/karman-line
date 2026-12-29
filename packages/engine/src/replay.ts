import { step } from "./engine.js";
import { createMatch } from "./state.js";
import type { CompiledFormat, GameState, MatchReplay } from "./types.js";

/**
 * Deterministic canonical JSON serialization with lexicographically sorted object keys.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    let out = "[";
    for (let i = 0; i < value.length; i++) {
      if (i > 0) out += ",";
      const elem = value[i];
      out += elem === undefined ? "null" : canonicalJsonStringify(elem);
    }
    return out + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let out = "{";
  let first = true;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    const v = obj[k];
    if (v === undefined) continue;
    if (!first) out += ",";
    first = false;
    out += JSON.stringify(k) + ":" + canonicalJsonStringify(v);
  }
  return out + "}";
}

function utf8Encode(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(++i);
      code = 0x10000 + (((code - 0xd800) << 10) | (low - 0xdc00));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++]!;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i++]!;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      const b3 = bytes[i++]!;
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Pure-JS FIPS 180-4 SHA-256 returning a 64-character lowercase hex digest.
 * Zero Node crypto or DOM dependencies.
 */
export function sha256Hex(input: string): string {
  const data = utf8Encode(input);
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;

  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += words[i]!.toString(16).padStart(8, "0");
  }
  return hex;
}

/**
 * Computes a deterministic SHA-256 hash over the canonical JSON of a GameState.
 */
export function hashGameState(state: GameState): string {
  return sha256Hex(canonicalJsonStringify(state));
}

/**
 * Replays a MatchReplay from seed through every recorded action and verifies
 * that the resulting terminal state hash matches `replay.terminalStateHash`.
 */
export function verifyReplay(
  replay: MatchReplay,
  format: CompiledFormat,
): { ok: boolean; finalState: GameState; computedHash: string; error?: string } {
  let state = createMatch(format, {
    seed: replay.seed,
    players: replay.players,
    ...(replay.openDecklists !== undefined ? { openDecklists: replay.openDecklists } : {}),
  });

  if (replay.formatHash !== format.formatHash) {
    const computedHash = hashGameState(state);
    return {
      ok: false,
      finalState: state,
      computedHash,
      error: `Format hash mismatch: replay=${replay.formatHash}, format=${format.formatHash}`,
    };
  }

  try {
    for (let i = 0; i < replay.actions.length; i++) {
      state = step(state, replay.actions[i]!, format);
    }
  } catch (err) {
    const computedHash = hashGameState(state);
    return {
      ok: false,
      finalState: state,
      computedHash,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const computedHash = hashGameState(state);
  if (computedHash !== replay.terminalStateHash) {
    return {
      ok: false,
      finalState: state,
      computedHash,
      error: `Terminal state hash mismatch: expected=${replay.terminalStateHash}, computed=${computedHash}`,
    };
  }

  return { ok: true, finalState: state, computedHash };
}

const B64URL_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      B64URL_ALPHA[(n >>> 18) & 63]! +
      B64URL_ALPHA[(n >>> 12) & 63]! +
      B64URL_ALPHA[(n >>> 6) & 63]! +
      B64URL_ALPHA[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out += B64URL_ALPHA[(n >>> 18) & 63]! + B64URL_ALPHA[(n >>> 12) & 63]!;
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out +=
      B64URL_ALPHA[(n >>> 18) & 63]! +
      B64URL_ALPHA[(n >>> 12) & 63]! +
      B64URL_ALPHA[(n >>> 6) & 63]!;
  }
  return out;
}

function base64UrlToBytes(str: string): Uint8Array {
  const clean = str.replace(/=+$/, "");
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charAt(i);
    const val = B64URL_ALPHA.indexOf(ch);
    if (val === -1) {
      throw new Error(`Invalid base64url character: ${ch}`);
    }
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buffer >>> bits) & 0xff;
    }
  }
  return out;
}

interface MinimalTransformStream {
  readonly writable: {
    getWriter(): {
      write(chunk: Uint8Array): Promise<void>;
      close(): Promise<void>;
    };
  };
  readonly readable: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>;
    };
  };
}

type StreamCtor = new (format: string) => MinimalTransformStream;

async function transformBytes(bytes: Uint8Array, ctorName: "CompressionStream" | "DecompressionStream"): Promise<Uint8Array> {
  const g = globalThis as unknown as Record<string, StreamCtor | undefined>;
  const Ctor = g[ctorName];
  if (!Ctor) {
    throw new Error(`${ctorName} is not available in this runtime`);
  }

  const stream = new Ctor("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(bytes).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      totalLen += value.length;
    }
  }
  await writePromise;

  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

/**
 * Compresses a MatchReplay using Web standard CompressionStream("deflate-raw")
 * and encodes it as a URL-safe base64url string.
 */
export async function encodeReplayToBase64Url(replay: MatchReplay): Promise<string> {
  const jsonBytes = utf8Encode(JSON.stringify(replay));
  const compressed = await transformBytes(jsonBytes, "CompressionStream");
  return bytesToBase64Url(compressed);
}

/**
 * Decodes a base64url-encoded deflate-raw compressed MatchReplay.
 */
export async function decodeReplayFromBase64Url(encoded: string): Promise<MatchReplay> {
  const compressed = base64UrlToBytes(encoded);
  const decompressed = await transformBytes(compressed, "DecompressionStream");
  const json = utf8Decode(decompressed);
  return JSON.parse(json) as MatchReplay;
}
