// Claw: the rules, no DOM. The browser and tools/sim_claw.mjs run this file.
//
// Twenty seconds at Meta-World's basketball-v3: as many balls as you can. Every
// ball is a benchmark episode:
// its own random start, its own arm at its real speed, its own action (move x,
// y, z and grip) and its own success check. The player only aims: an autopilot
// does the up, the down and the grip.
//
// A ball in is 100 points. The clock stands still between balls, and a ball
// already let go when it runs out still counts.

import { Rng } from '../core/rng.js';

export const TASK = 'basketball-v3';
export const STEPS_PER_S = 80; // real time: a control step is 12.5 ms
export const TIME = 20; // seconds
export const RUN_STEPS = TIME * STEPS_PER_S;
export const POINTS = 100; // for a ball in
const SORTED = 8, MOST = 24; // the first eight balls go from easy to awkward; nobody gets through 24

/** What the game was tuned with; tools/sim_claw.mjs --set tries others. */
export const T = {
  ring: 0.02, // the claw centres itself on a ball whose middle is this close (metres)
  speed: 0.3, // sideways top speed, as a share of the arm's
  push: 0.12, // how fast it gets there (share of the gap closed per step)
  down: 0.5, up: 0.7, // vertical speeds, same scale
  close: 18, // steps to shut the claw
};

const HIGH = 0.375; // where the claw hangs (fingertips, metres): clear of the hoop and its board
const LOW = 0.008; // where it closes
const HAND = 0.045; // the hand sits this far above the fingertips
const X = [-0.21, 0.21], Y = [0.5, 0.86]; // how far the claw goes
const HOOP_OUT = 0.083; // the hoop's middle stands this far in front of its pole
const MIN_CARRY = 0.1; // closer than this and the hoop is in the way
const CLEAR = 0.122; // the claw fits past the hoop this far from its middle
const OVER = 0.29; // fingertips this high pass over the hoop
const STUCK = 0.045; // the claw hangs back this far behind its orders: it's standing on the hoop
/** The benchmark counts a ball this close to a point 5 cm above the hoop (up and down count double). */
export const HOOP_RING = 0.08;
export const HOOP_POINT = 0.3;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The run's starts, drawn the way the benchmark draws them, the longest
 * carry last among the first eight. About one in 25 is drawn again: the hoop hangs over the ball
 * there, so a claw that comes straight down can't reach it.
 */
export function makeTries(sawyer, seed) {
  const rng = new Rng(seed);
  const carry = (v) => Math.hypot(v[0] - v[3], v[1] - (v[4] - HOOP_OUT));
  const draw = () => { for (;;) { const v = sawyer.sampleRandVec(rng); if (carry(v) > MIN_CARRY) return v; } };
  const hard = (v) => (carry(v) < CLEAR ? 1 : 0) + carry(v); // a ball half under the hoop comes last
  const first = Array.from({ length: SORTED }, draw).sort((a, b) => hard(a) - hard(b));
  return [...first, ...Array.from({ length: MOST - SORTED }, draw)];
}

export class ClawGame {
  /** `sawyer`: the SawyerEnv of basketball-v3. */
  constructor(sawyer, seed) {
    this.env = sawyer;
    this.starts = makeTries(sawyer, seed);
    this.results = []; // points per ball
    this.clock = 0; // steps played, all balls together
    this.begin(0);
  }

  get score() { return this.results.reduce((s, x) => s + x, 0); }
  /** Balls in so far. */
  get made() { return this.results.filter((x) => x > 0).length; }
  get finished() { return this.over && (this.clock >= RUN_STEPS || this.i === MOST - 1); }

  /** Set up ball `i`. */
  begin(i) {
    const { env } = this;
    env.maxPath = Infinity; // the clock is ours
    env.reset(this.starts[i]);
    this.i = i;
    this.t = 0;
    this.over = false;
    this.phase = 'aim'; // aim, down, close, up, carry, fall
    this.n = 0; // steps in this phase
    this.v = [0, 0];
    this.away = 0;
    this.off = [0, 0]; // claw minus ball when the claw last shut
    this.look();
  }

  /** Read the positions everything else is decided on. */
  look() {
    this.ball = this.env.p.xpos('bsktball');
    this.claw = this.env.tcpCenter();
    this.hoop = this.env.targetPos;
  }

  /**
   * Where the claw should come down for the ball: right on it, unless the hoop
   * is in the way; then a little to the side, where the fingers still reach it.
   */
  get spot() {
    const { ball, hoop } = this;
    const dx = ball[0] - hoop[0], dy = ball[1] - hoop[1], d = Math.hypot(dx, dy) || 1e-9;
    const s = d < CLEAR ? CLEAR / d : 1;
    return [hoop[0] + dx * s, hoop[1] + dy * s];
  }

  gap(p) { return Math.hypot(p[0] - this.claw[0], p[1] - this.claw[1]); }
  /** Is the ball where the claw is sure to take it? */
  get lined() { return this.gap(this.spot) < T.ring; }
  /** Would a ball let go here count? */
  get overHoop() { return this.gap(this.hoop) < HOOP_RING - 0.005; }
  get holding() { return this.gap(this.ball) < 0.05 && Math.abs(this.ball[2] - this.claw[2]) < 0.055; }

  go(phase) { this.phase = phase; this.n = 0; }

  /**
   * One control step. `move`: [x, y] in the world, -1..1; `press`: Space went
   * down. Returns what happened, or null: 'down', 'bump' (came down on the
   * hoop), 'grab', 'miss' (came up empty), 'slip' (fell on the way), 'drop',
   * 'in', 'wide' (let go in the wrong place), 'lost' (rolled out of reach),
   * 'late'.
   */
  step(move, press) {
    if (this.over) return null;
    const { env } = this;
    let said = null;
    if (press && this.phase === 'aim') { this.go('down'); said = 'down'; }
    else if (press && this.phase === 'carry') { this.go('fall'); said = 'drop'; }

    // sideways: the player's, with a little weight to it; still while the claw shuts or lets go
    const len = Math.max(1, Math.hypot(move[0], move[1]));
    const still = this.phase === 'close' || this.phase === 'fall';
    for (let k = 0; k < 2; k++) this.v[k] += ((still ? 0 : (move[k] / len) * T.speed) - this.v[k]) * T.push;
    const u = [this.v[0], this.v[1], 0, -1];
    if (this.phase === 'down' && this.lined) {
      const to = this.spot;
      for (let k = 0; k < 2; k++) u[k] += clamp((to[k] - this.claw[k]) * 12, -0.3, 0.3);
    }
    const at = env.data.mocap_pos, m = env.mocapId * 3;
    for (let k = 0; k < 2; k++) {
      const [lo, hi] = k ? Y : X;
      if ((at[m + k] <= lo && u[k] < 0) || (at[m + k] >= hi && u[k] > 0)) u[k] = this.v[k] = 0;
    }

    // below the hoop's height the claw keeps out from under it, or it would catch on the rim
    const nx = at[m] - this.hoop[0], ny = at[m + 1] - this.hoop[1], d = Math.hypot(nx, ny);
    const into = this.claw[2] < OVER && d < CLEAR ? Math.min(0, (u[0] * nx + u[1] * ny) / d) : 0;
    u[0] -= (into * nx) / d;
    u[1] -= (into * ny) / d;

    // up, down and grip: the autopilot's
    const to = (z, speed) => clamp((z + HAND - at[m + 2]) * 100, -speed, speed);
    if (this.phase === 'down') u[2] = to(LOW, T.down);
    else if (this.phase !== 'close') u[2] = to(HIGH, T.up);
    if (this.phase === 'close' || this.phase === 'up' || this.phase === 'carry') u[3] = 1;

    const { success } = env.step(u);
    this.t++;
    this.clock++;
    this.n++;
    this.look();

    // only a ball that was let go counts, by the benchmark's own check
    if (this.phase === 'fall' && success) return this.end(POINTS, 'in');
    if (this.phase === 'down' && (this.claw[2] < LOW + 0.006 || this.n > 130)) {
      this.off = [0, 1].map((k) => this.claw[k] - this.ball[k]);
      this.go('close');
    } else if (this.phase === 'down' && this.claw[2] > at[m + 2] - HAND + STUCK) { this.go('aim'); said = 'bump'; }
    else if (this.phase === 'close' && this.n >= T.close) this.go('up');
    else if (this.phase === 'up' && this.claw[2] > 0.1 && !this.holding) { this.go('aim'); said = 'miss'; }
    else if (this.phase === 'up' && this.claw[2] > HIGH - 0.02) { this.go('carry'); said = 'grab'; }
    else if (this.phase === 'carry' && !this.holding) { this.go('aim'); said = 'slip'; }
    else if (this.phase === 'fall' && (this.ball[2] < 0.2 || this.n > 60)) { this.go('aim'); said = 'wide'; }

    // a ball that rolled where the claw can't follow ends the try
    const [bx, by, bz] = this.ball;
    const gone = bz < 0.1 && (bx < X[0] || bx > X[1] || by < Y[0] || by > this.hoop[1] - 0.06);
    this.away = gone ? this.away + 1 : 0;
    if (this.away > 40) return this.end(0, 'lost');
    if (this.clock >= RUN_STEPS && this.phase !== 'fall') return this.end(0, said ?? 'late');
    return said;
  }

  /** After the result: the claw goes home and the ball rolls on, just to watch. */
  rest() {
    const z = this.env.data.mocap_pos[this.env.mocapId * 3 + 2];
    this.env.step([0, 0, clamp((HIGH + HAND - z) * 100, -T.up, T.up), -1]);
    this.look();
  }

  /**
   * The benchmark's check is wider than the hoop itself, so a ball that counted
   * can still be over the rim. The result is in: hop it into the hoop, or it
   * would look like a miss.
   */
  hopIn() {
    const dx = this.hoop[0] - this.ball[0], dy = this.hoop[1] - this.ball[1];
    if (Math.hypot(dx, dy) < 0.03) return;
    const up = 0.9, land = 0.29; // m/s; where the ball meets the rim
    const s = (up + Math.sqrt(up * up + 2 * 9.81 * Math.max(0, this.ball[2] - land))) / 9.81;
    const v = this.env.data.qvel, a = 9; // the ball's free joint comes after the arm's seven and the two fingers
    v[a] = dx / s; v[a + 1] = dy / s; v[a + 2] = up;
  }

  end(pts, said) {
    this.over = true;
    this.results[this.i] = pts;
    return said;
  }
}

/** A robot's run, same clock and points: `act()` gives plain benchmark actions. */
export function robotRun(sawyer, seed, act) {
  sawyer.maxPath = Infinity;
  let clock = 0, score = 0;
  for (const start of makeTries(sawyer, seed)) {
    sawyer.reset(start);
    for (let done = false; !done; done = sawyer.step(act()).success) if (clock++ >= RUN_STEPS) return score;
    score += POINTS;
  }
  return score;
}
