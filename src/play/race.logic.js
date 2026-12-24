// Race: the rules, no DOM. The browser and tools/sim_race.mjs run this file.
//
// Twenty seconds, and your score is how many metres you got. You and three
// trained robots run side by side in one simulation (walkers.js).
//
// You run on rhythm: every tap, left and right in turn, is one stride. The
// strides are the best runner's own (race.gait.js: its joint angles and motor
// signals over one full stride, averaged), and your taps set their pace. Tap
// as fast as it strides and you fly; tap faster and the legs can't follow.

import { Walker, STEP, SUB_STEPS, FALLEN } from './walkers.js';
import { GAIT } from './race.gait.js';

export const TIME = 20; // seconds
export const LANE = 1.1; // metres between lanes
export const BEAT = 0.28; // the seconds between taps that run fastest

/** The robots in the other lanes, near to far; you run in lane YOU. */
export const RIVALS = [
  { task: 'walker-walk', step: 1000000, name: 'Walker 1M' },
  { task: 'walker-run', step: 200000, name: 'Runner 200K' },
  { task: 'walker-run', step: 1000000, name: 'Runner 1M' },
];
export const YOU = 0;
export const LANES = [0, 1, 2, 3].map((i) => i * LANE);

// How the legs follow the stride (found by tools/sim_race.mjs --tune), and the
// training wheels: a torque that keeps the torso up, and a push from behind
// while you are striding, about a quarter of the walker's weight.
export const T = { kp: 1.958, kd: 0.054, ff: 0.591, steady: 634, lean: 0.034, lead: 0.155, damp: 0.201, push: 80 };

const N = GAIT.length;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
/** Column k of the stride at `phase` (1 = one full stride: a left and a right). */
function stride(phase, k) {
  const x = (((phase % 1) + 1) % 1) * N, i = Math.floor(x), f = x - i;
  return GAIT[i % N][k] * (1 - f) + GAIT[(i + 1) % N][k] * f;
}

/** Turns taps into strides for one walker. */
export class Legs {
  constructor(walker, tune = T) {
    Object.assign(this, { w: walker, tune, phase: 0, goal: 0, rate: 0, last: -9, foot: 0, gap: null });
  }

  /**
   * A tap at time t. `foot`: -1 left, 1 right. Returns false for the same foot
   * twice in a row, which does nothing.
   */
  tap(foot, t) {
    if (foot === this.foot) return false;
    this.foot = foot;
    const gap = t - this.last;
    this.gap = gap < 1 ? gap : null;
    this.last = t;
    this.goal = Math.min(this.goal + 0.5, this.phase + 1); // one stride ahead at most
    this.rate = (this.goal - this.phase) / clamp(gap, 0.12, 0.6);
    return true;
  }

  /** Set the motors for the next physics step of h seconds. */
  drive(h) {
    const { w, tune: c } = this, d = w.p.data;
    const going = this.phase < this.goal;
    this.phase = Math.min(this.goal, this.phase + this.rate * h);
    for (let k = 0; k < 6; k++) {
      const err = stride(this.phase + c.lead, k) - d.qpos[w.q + 3 + k];
      d.ctrl[w.u + k] = clamp((going ? c.ff * stride(this.phase + c.lead, 6 + k) : 0) + c.kp * err - c.kd * d.qvel[w.v + 3 + k], -1, 1);
    }
    const pitch = w.pitch, up = clamp((Math.cos(pitch) - 0.5) / 0.3, 0, 1); // no help for a body on the ground
    d.xfrc_applied[6 * w.body] = going ? up * c.push : 0;
    d.xfrc_applied[6 * w.body + 4] = -up * c.steady * (pitch - c.lean + c.damp * d.qvel[w.v + 2]);
  }
}

export class RaceGame {
  /**
   * @param {import('../core/physics.js').Physics} p  walkersXml() with LANES
   * @param {{act: (obs: number[]) => number[]}[]} policies  one per rival
   */
  constructor(p, policies, rng, tune = T) {
    this.p = p;
    p.resetData();
    this.walkers = LANES.map((_, i) => new Walker(p, i));
    this.you = this.walkers[YOU];
    this.rivals = this.walkers.filter((w) => w !== this.you);
    this.rivals.forEach((w, i) => {
      w.policy = policies[i];
      w.stand(0);
      for (let k = 3; k < 9; k++) p.data.qpos[w.q + k] += rng.uniform(-0.05, 0.05) * (k === 4 || k === 7 ? 0 : 1); // never twice the same race
    });
    this.you.stand(0);
    p.forward();
    this.legs = new Legs(this.you, tune);
    this.t = 0;
    this.low = 0;
    this.over = false;
  }

  /** Metres you have run. */
  get score() { return Math.max(0, this.you.x); }
  /** Your place right now: 1 is first. */
  get place() { return 1 + this.rivals.filter((w) => w.x > this.you.x).length; }

  tap(foot) { return !this.over && this.legs.tap(foot, this.t); }

  /** One control step (STEP seconds). */
  step() {
    if (this.over) return;
    for (const w of this.rivals) w.think();
    const h = STEP / SUB_STEPS;
    for (let k = 0; k < SUB_STEPS; k++) {
      this.legs.drive(h);
      this.p.stepLegacy(1);
    }
    this.t += STEP;
    // down for a second: back on your feet where you fell
    this.low = this.you.height < FALLEN ? this.low + STEP : 0;
    if (this.low > 0.8) { this.you.stand(this.you.x); this.p.forward(); this.low = 0; }
    if (this.t >= TIME - 1e-9) this.over = true;
  }
}

/** Taps every `beat` seconds, off by up to `sloppy` of that: people, metronomes. */
export function tapper(rng, beat, sloppy = 0) {
  let next = 0.1, foot = 1;
  return (g) => {
    if (g.t < next) return;
    next = g.t + beat * (1 + sloppy * rng.uniform(-1, 1));
    g.tap((foot = -foot));
  };
}

/** Hits either key at random moments. */
export const randomRobot = (rng) => (g) => { if (rng.random() < STEP / 0.3) g.tap(rng.random() < 0.5 ? -1 : 1); };
