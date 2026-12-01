// Small seeded PRNG so a given seed always produces the same episode
// (used for shareable "daily challenge" seeds).

export class Rng {
  constructor(seed = Date.now() >>> 0) {
    this.seed = seed >>> 0;
    this._s = this.seed || 0x9e3779b9;
    this._spare = null;
  }

  /** mulberry32 in [0, 1) */
  random() {
    let t = (this._s = (this._s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  uniform(lo = 0, hi = 1) {
    return lo + (hi - lo) * this.random();
  }

  /** Standard normal via Box-Muller. */
  randn() {
    if (this._spare !== null) {
      const s = this._spare;
      this._spare = null;
      return s;
    }
    let u = 0;
    while (u === 0) u = this.random();
    const v = this.random();
    const r = Math.sqrt(-2 * Math.log(u));
    this._spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }
}
