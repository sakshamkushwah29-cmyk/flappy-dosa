/**
 * 64-bit SplitMix64 PRNG matching the deterministic pipe generator
 * observed in flappybird.io (`kr` with crypto.getRandomValues 53-bit seed).
 */

const MASK_64 = (1n << 64n) - 1n;
const GOLDEN_GAMMA = 0x9e3779b97f4a7c15n;
const MIX_1 = 0xbf58476d1ce4e5b9n;
const MIX_2 = 0x94d049bb133111ebn;

/** Generate a 53-bit cryptographic seed integer. */
export function generateRunSeed() {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const hi = buf[0] & 0x1fffff; // 21 bits
  const lo = buf[1];            // 32 bits
  return hi * 0x100000000 + lo;
}

export class SplitMix64 {
  /** @param {number|bigint} seed */
  constructor(seed) {
    this.state = BigInt(seed) & MASK_64;
  }

  /** Return next unsigned 64-bit BigInt. */
  nextUint64() {
    this.state = (this.state + GOLDEN_GAMMA) & MASK_64;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * MIX_1) & MASK_64;
    z = ((z ^ (z >> 27n)) * MIX_2) & MASK_64;
    return (z ^ (z >> 31n)) & MASK_64;
  }

  /** Return uniform float in [0, 1). */
  nextFloat() {
    const val = this.nextUint64() >> 11n; // top 53 bits
    return Number(val) / 9007199254740992; // 2^53
  }

  /** Return uniform float in [min, max). */
  range(min, max) {
    return min + this.nextFloat() * (max - min);
  }
}
