import { Option } from "effect";

// SHA-256 and HMAC-SHA-256 (FIPS 180-4, RFC 2104), synchronous on every host: Effect's `Digest`
// and `Mac` run on WebCrypto, which only answers asynchronously, while a Story run, `trace.export`
// and every trace print are synchronous.

const ROUND = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const START = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const BLOCK = 64;

const rotate = (x: number, n: number) => (x >>> n) | (x << (32 - n));

// The message padded to whole blocks: a 1 bit, zeros, then its length in bits.
const padded = (message: Uint8Array) => {
  const length = Math.ceil((message.length + 9) / BLOCK) * BLOCK;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);

  out.set(message);
  out[message.length] = 0x80;
  view.setUint32(length - 8, Math.floor(message.length / 0x20000000));
  view.setUint32(length - 4, (message.length * 8) >>> 0);

  return view;
};

// One block's compression: the state after it.
const compress = (state: Uint32Array, view: DataView, offset: number) => {
  const w = new Uint32Array(64);

  for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + t * 4);

  for (let t = 16; t < 64; t++) {
    const a = w[t - 15] ?? 0;
    const b = w[t - 2] ?? 0;
    const s0 = rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3);
    const s1 = rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10);

    w[t] = ((w[t - 16] ?? 0) + s0 + (w[t - 7] ?? 0) + s1) | 0;
  }

  const v = Uint32Array.from(state);

  for (let t = 0; t < 64; t++) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = v;
    const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
    const choice = (e & f) ^ (~e & g);
    const t1 = (h + s1 + choice + (ROUND[t] ?? 0) + (w[t] ?? 0)) | 0;
    const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);

    v.set([(t1 + s0 + majority) | 0, a, b, c, (d + t1) | 0, e, f, g]);
  }

  return state.map((x, i) => (x + (v[i] ?? 0)) | 0);
};

/**
 * SHA-256 of bytes.
 */
export const sha256 = (message: Uint8Array) => {
  const view = padded(message);
  let state = Uint32Array.from(START);

  for (let offset = 0; offset < view.byteLength; offset += BLOCK)
    state = compress(state, view, offset);

  const out = new Uint8Array(32);
  const result = new DataView(out.buffer);

  for (const [i, x] of state.entries()) result.setUint32(i * 4, x);

  return out;
};

const joined = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);

  out.set(a);
  out.set(b, a.length);

  return out;
};

/**
 * HMAC-SHA-256 of bytes under a key.
 */
export const hmacSha256 = (key: Uint8Array, message: Uint8Array) => {
  const block = new Uint8Array(BLOCK);

  block.set(key.length > BLOCK ? sha256(key) : key);

  const inner = block.map((x) => x ^ 0x36);
  const outer = block.map((x) => x ^ 0x5c);

  return sha256(joined(outer, sha256(joined(inner, message))));
};

/**
 * Bytes as lowercase hex.
 */
export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");

/**
 * Lowercase hex as bytes; none when the text is not an even run of hex digits.
 */
export const fromHex = (text: string) =>
  /^(?:[0-9a-f]{2})+$/u.test(text)
    ? Option.some(Uint8Array.from(text.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16)))
    : Option.none<Uint8Array>();
