// Freeze: the rules, no DOM. The same code runs in the browser and in
// tools/sim_freeze.mjs.
//
// A round is a short physics clip made ahead of time: a body is set moving with
// its motors off, and one marked point on it is tracked. The clip stops at frame
// `freeze`; you say where the point is one second of clip later (the last frame).
// Every body moves in a flat plane, so a guess is two numbers.
//
// The physics is the benchmarks' own, except that the slider and the arm have
// less friction and the slider's walls bounce (tweak), so they keep moving. Some
// clips play in slow motion (steps: physics steps per frame), or they'd be over
// before you could look.

import { Rng } from '../core/rng.js';

export const FPS = 50; // clip frames per second of screen time
export const AHEAD = FPS; // frames to predict: one second
export const ROUNDS = 7;
export const ANSWER = 6; // seconds to answer
export const MAX_SCORE = ROUNDS * 100;

const sign = (rng) => (rng.random() < 0.5 ? -1 : 1);
const either = (rng, lo, hi) => sign(rng) * rng.uniform(lo, hi); // a speed, either way round
const set = (p, joint, q, v) => {
  p.data.qpos[p.qposAdr(joint)] = q;
  p.data.qvel[p.dofAdr(joint)] = v;
};

/** A legged body thrown through the air, limbs anywhere: x, height and spin of the throw. */
function throwBody(p, rng, { x, z, vz, spin }) {
  const m = p.model;
  const dir = sign(rng);
  for (let j = 0; j < m.njnt; j++) {
    if (!m.jnt_limited[j]) continue;
    p.data.qpos[m.jnt_qposadr[j]] = rng.uniform(m.jnt_range[2 * j], m.jnt_range[2 * j + 1]);
  }
  set(p, 'rootx', x - dir * rng.uniform(0.9, 1.4), dir * rng.uniform(1.6, 3));
  set(p, 'rootz', rng.uniform(...z), rng.uniform(...vz));
  set(p, 'rooty', rng.uniform(-Math.PI, Math.PI), either(rng, ...spin));
}

// box: the part of the plane in view, [x, y, half width, half height] in metres.
// reach: a guess this far off scores 0. at: the marked point, in its body's frame.
export const SCENES = {
  puck: {
    task: 'point_mass-easy', plane: 'xy', body: 'pointmass', at: [0, 0, 0], tint: 'pointmass', hide: ['target'],
    box: [0, 0, 0.32, 0.32], reach: 0.3, steps: 4, watch: [0.9, 1.4],
    tweak(p) {
      const m = p.model;
      m.opt.timestep = 0.005;
      for (let i = 0; i < 2; i++) {
        m.dof_damping[i] = 0.03;
        m.jnt_solref[2 * i] = -4000; // walls that bounce
        m.jnt_solref[2 * i + 1] = -4;
      }
    },
    start(p, rng) {
      const a = rng.uniform(-Math.PI, Math.PI), v = rng.uniform(0.4, 0.75);
      set(p, 'root_x', rng.uniform(-0.25, 0.25), v * Math.cos(a));
      set(p, 'root_y', rng.uniform(-0.25, 0.25), v * Math.sin(a));
    },
  },
  pendulum: {
    task: 'pendulum-swingup', plane: 'xz', body: 'pole', at: [0, 0, 0.5], tint: 'mass',
    box: [0, 0.6, 0.62, 0.62], reach: 0.6, steps: 1, watch: [1, 1.6],
    start(p, rng) { set(p, 'hinge', rng.uniform(-Math.PI, Math.PI), either(rng, 1, 7)); },
  },
  cup: {
    task: 'cup-catch', plane: 'xz', body: 'ball', at: [0, 0, 0], tint: 'ball',
    box: [0, 0.5, 0.42, 0.42], reach: 0.3, steps: 5, watch: [0.6, 1.2],
    start(p, rng) {
      set(p, 'cup_x', 0, 0);
      for (let i = 0; i < 100; i++) {
        set(p, 'ball_x', rng.uniform(-0.25, 0.25), either(rng, 0.5, 2));
        set(p, 'ball_z', rng.uniform(0.1, 0.45), rng.uniform(-1, 2.5));
        p.forward();
        if (p.data.ncon === 0) break;
      }
    },
  },
  arm: {
    task: 'reacher-easy', plane: 'xy', body: 'finger', at: [0, 0, 0], tint: 'finger', hide: ['target'],
    box: [0, 0, 0.32, 0.32], reach: 0.22, steps: 1, watch: [1, 1.6],
    tweak(p) { for (let i = 0; i < 2; i++) p.model.dof_damping[i] = 0.0003; },
    start(p, rng) {
      set(p, 'shoulder', rng.uniform(-Math.PI, Math.PI), either(rng, 1, 4));
      set(p, 'wrist', rng.uniform(-2.5, 2.5), either(rng, 1, 7));
    },
  },
  cart: {
    task: 'cartpole-swingup', plane: 'xz', body: 'pole_1', at: [0, 0, 1],
    box: [0, 1, 1.6, 1.15], reach: 0.95, steps: 2, watch: [1, 1.6],
    start(p, rng) {
      set(p, 'slider', rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4));
      set(p, 'hinge_1', rng.uniform(-Math.PI, Math.PI), either(rng, 1, 5));
    },
  },
  walker: {
    task: 'walker-walk', plane: 'xz', body: 'torso', at: [0, 0, 0.3],
    box: [3, 1.35, 2.1, 1.5], reach: 1, steps: 4, watch: [0.7, 1.1], fly: 0.9,
    start(p, rng) { throwBody(p, rng, { x: 3, z: [-0.1, 0.4], vz: [1.5, 3.2], spin: [2, 6] }); },
  },
  cheetah: {
    task: 'cheetah-run', plane: 'xz', body: 'torso', at: [0.7, 0, 0.15],
    box: [3, 1.35, 2.1, 1.5], reach: 1, steps: 1, watch: [0.7, 1.1], fly: 0.6,
    start(p, rng) { throwBody(p, rng, { x: 3, z: [0.5, 1], vz: [1.5, 3.2], spin: [2, 6] }); },
  },
  hopper: {
    task: 'hopper-hop', plane: 'xz', body: 'torso', at: [0, 0, 0.2],
    box: [3, 1.35, 2.1, 1.5], reach: 1, steps: 2, watch: [0.7, 1.1], fly: 0.6,
    start(p, rng) { throwBody(p, rng, { x: 3, z: [0.1, 0.6], vz: [1.5, 3.2], spin: [2, 6] }); },
  },
  acrobot: {
    task: 'acrobot-swingup', plane: 'xz', body: 'lower_arm', at: [0, 0, 1], hideSites: ['target'],
    box: [0, 2, 2.15, 2.15], reach: 1.4, steps: 1, watch: [1.2, 1.8],
    start(p, rng) {
      set(p, 'shoulder', rng.uniform(-Math.PI, Math.PI), rng.uniform(-3, 3));
      set(p, 'elbow', rng.uniform(-Math.PI, Math.PI), rng.uniform(-3, 3));
    },
  },
};

// easiest first; where there's a choice, each run draws one
const ORDER = [['puck'], ['pendulum'], ['cup'], ['arm'], ['cart'], ['walker', 'cheetah', 'hopper'], ['acrobot']];

/** The scenes of one run, in order: [{key, seed}]. */
export function plan(seed) {
  const rng = new Rng(seed);
  const mix = (list) => list.map((k) => [rng.random(), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return [ORDER[0], ...mix(ORDER.slice(1, 4)), ...mix(ORDER.slice(4))].map((keys) => ({ key: keys[Math.floor(rng.random() * keys.length)], seed: Math.floor(rng.random() * 2 ** 32) }));
}

/** Get an env of your own ready for its scene: friction, no targets lying around. */
export function prepareEnv(env, key) {
  const s = SCENES[key], { p } = env, m = p.model;
  s.tweak?.(p);
  for (const g of s.hide ?? []) m.geom_rgba.set([0, 0, 0, 0], 4 * p.id('geom', g));
  for (const g of s.hideSites ?? []) m.site_rgba[4 * p.id('site', g) + 3] = 0;
}

/** Where the marked point is now, in the scene's plane. */
export function mark(p, s) {
  const i = p.id('body', s.body), { xpos, xmat } = p.data, a = s.at;
  const c = (k) => xpos[3 * i + k] + xmat[9 * i + 3 * k] * a[0] + xmat[9 * i + 3 * k + 1] * a[1] + xmat[9 * i + 3 * k + 2] * a[2];
  return [c(0), c(s.plane === 'xy' ? 1 : 2)];
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inside = ([x, y], [cx, cy, w, h]) => Math.abs(x - cx) < w && Math.abs(y - cy) < h;

/** Run the physics on from where it is for n frames; fn(k) after each. */
export function advance(p, s, n, fn) {
  for (let k = 0; k < n; k++) {
    p.stepLegacy(s.steps);
    if (fn(k) === false) return false;
  }
  return true;
}

/**
 * One round from a prepared env: {key, freeze, track, frames}, where track[k] is
 * the marked point and frames[k] the joint positions at frame k; the answer is
 * the last one. Throws are redrawn until something happens: see `dull`.
 */
export function makeRound(env, key, rng) {
  const s = SCENES[key], { p } = env, d = p.data;
  for (let tries = 0; ; tries++) {
    p.resetData();
    s.start(p, rng);
    p.forward();
    const freeze = Math.round(rng.uniform(...s.watch) * FPS);
    const track = [mark(p, s)], frames = [Float64Array.from(d.qpos)];
    let state = null;
    const ok = advance(p, s, freeze + AHEAD, (k) => {
      const at = mark(p, s);
      track.push(at);
      frames.push(Float64Array.from(d.qpos));
      if (k + 1 === freeze) state = { qpos: Float64Array.from(d.qpos), qvel: Float64Array.from(d.qvel) };
      return inside(at, s.box); // leaving the picture: not worth finishing
    });
    const round = { key, freeze, track, frames, state, tries };
    if ((ok && !dull(round)) || tries > 500) return round;
  }
}

/** Not worth asking: it ends up near where it stopped, hardly moves, or is already on the floor. */
function dull({ key, freeze, track }) {
  const s = SCENES[key], now = track[freeze];
  if (dist(now, track.at(-1)) < 0.87 * s.reach) return true; // so tapping it where it is scores under 15
  if (s.fly && now[1] < s.fly) return true;
  let moved = 0;
  for (let k = freeze - 10; k < freeze; k++) moved += dist(track[k], track[k + 1]);
  return moved < 0.08 * s.reach;
}

/** Points for a guess [x, y] (null: no answer): 100 on the spot, 0 from `reach` away. */
export function points(round, guess) {
  if (!guess) return 0;
  const { reach } = SCENES[round.key];
  const off = dist(guess, round.track.at(-1)) / reach;
  return Math.round(100 * Math.max(0, Math.min(1, (1 - off) / 0.95))); // within 5% of reach counts as spot on
}
