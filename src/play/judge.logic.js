// Judge: the rules, no DOM. Two robots do the same job from the same start;
// pick the one that trained longer. Ten rounds, from "never trained against
// fully trained" to two late checkpoints.
//
// "Trained longer" and "better" don't always agree in RL, so every pair here is
// one where they do, twice over: the longer-trained robot scores clearly
// higher in its evaluation (public/policies/index.json), and it is visibly
// ahead in the very clip shown. tools/sim_judge.mjs --pool plays every pair of
// checkpoints from 60 starts and keeps the ones that pass (POOL below).

import { Rng } from '../core/rng.js';
import { randomScore } from '../game/baselines.js';

export const ROUNDS = 10;
export const LIMIT = 5; // seconds to answer, from the moment the robots move
export const QUICK = 1; // answers up to here earn the whole speed bonus: nobody can judge sooner
export const RIGHT = 10; // points for a right answer...
export const SPEED = 5; // ...plus up to this many for a fast one...
export const MAX_STREAK = 5; // ...times how many you have right in a row, up to this
export const TOP_SCORE = Array.from({ length: ROUNDS }, (_, i) => Math.min(i + 1, MAX_STREAK) * (RIGHT + SPEED)).reduce((a, b) => a + b);

/** How hard each round is: an index into POOL. */
export const TIERS = [0, 0, 1, 1, 2, 2, 2, 3, 3, 3];

/** What the robots are trying to do, in a few words: what good looks like. */
export const JOBS = {
  'cartpole-balance': 'Keep the pole up',
  'cartpole-swingup': 'Swing the pole up',
  'pendulum-swingup': 'Swing the arm up',
  'point_mass-easy': 'Roll onto the target',
  'reacher-easy': 'Touch the red ball',
  'reacher-hard': 'Touch the red dot',
  'cup-catch': 'Catch the ball',
  'finger-spin': 'Spin it fast',
  'cheetah-run': 'Run to the right',
  'walker-stand': 'Stand up tall',
  'walker-walk': 'Walk to the right',
  'walker-run': 'Run to the right',
  'hopper-stand': 'Stand on one leg',
  'hopper-hop': 'Hop to the right',
};

// POOL[tier] = [[task, fewer steps, more steps, [starts (env seeds)]], ...]; 0 steps = random actions.
// Written by `node tools/sim_judge.mjs --pool`; don't edit by hand.
/* pool */
export const POOL = [
  [
    ['cartpole-balance', 0, 100000, [6, 11, 12, 20, 22, 24, 26, 30, 33, 34]],
    ['cartpole-swingup', 0, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['pendulum-swingup', 0, 1000000, [1, 3, 5, 6, 10, 11, 12, 13, 14, 16]],
    ['point_mass-easy', 0, 200000, [2, 3, 4, 5, 8, 9, 10, 12, 15, 16]],
    ['reacher-easy', 0, 300000, [2, 3, 4, 5, 7, 8, 9, 10, 11, 13]],
    ['reacher-hard', 0, 500000, [1, 2, 3, 4, 5, 6, 8, 9, 10, 11]],
    ['cup-catch', 0, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['finger-spin', 0, 300000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cheetah-run', 0, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-stand', 0, 300000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 0, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-run', 0, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['hopper-stand', 0, 1000000, [2, 3, 4, 5, 10, 11, 16, 17, 20, 25]],
    ['hopper-hop', 0, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
  ],
  [
    ['cartpole-balance', 0, 30000, [20, 30, 34, 37]],
    ['cartpole-balance', 10000, 30000, [4, 5, 8, 9, 10, 11, 13, 14, 18, 20]],
    ['cartpole-balance', 0, 100000, [1, 2, 3, 4, 5, 7, 8, 9, 10, 13]],
    ['cartpole-balance', 10000, 100000, [4, 5, 8, 9, 10, 11, 13, 14, 18, 20]],
    ['cartpole-swingup', 0, 50000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cartpole-swingup', 10000, 50000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cartpole-swingup', 0, 100000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cartpole-swingup', 10000, 100000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cartpole-swingup', 10000, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['pendulum-swingup', 25000, 1000000, [1, 3, 5, 6, 10, 11, 12, 13, 14, 16]],
    ['pendulum-swingup', 100000, 1000000, [1, 3, 5, 6, 10, 11, 12, 13, 14, 16]],
    ['pendulum-swingup', 300000, 1000000, [3, 12, 24, 38, 60]],
    ['point_mass-easy', 0, 200000, [13, 14, 21, 42, 49, 59]],
    ['point_mass-easy', 10000, 200000, [2, 3, 4, 5, 8, 9, 10, 12, 15, 16]],
    ['point_mass-easy', 50000, 200000, [2, 3, 4, 5, 8, 9, 10, 16, 17, 18]],
    ['reacher-easy', 0, 25000, [4, 13, 27, 30, 37, 48, 53, 59]],
    ['reacher-easy', 0, 100000, [2, 4, 5, 9, 10, 11, 13, 14, 15, 16]],
    ['reacher-easy', 25000, 100000, [8, 10, 16, 19, 25, 28, 32, 35, 38, 42]],
    ['reacher-easy', 0, 300000, [1, 12, 17, 22, 23, 24, 32, 40, 46, 52]],
    ['reacher-easy', 25000, 300000, [8, 10, 16, 19, 25, 28, 32, 35, 38, 42]],
    ['reacher-hard', 0, 200000, [2, 3, 4, 5, 7, 8, 10, 11, 13, 14]],
    ['reacher-hard', 50000, 200000, [1, 6, 7, 8, 11, 12, 14, 15, 17, 18]],
    ['reacher-hard', 0, 500000, [22, 23, 50, 57]],
    ['reacher-hard', 50000, 500000, [1, 6, 8, 9, 10, 11, 12, 14, 15, 17]],
    ['cup-catch', 0, 50000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cup-catch', 10000, 50000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cup-catch', 10000, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['finger-spin', 0, 100000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['finger-spin', 25000, 100000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['finger-spin', 25000, 300000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cheetah-run', 0, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cheetah-run', 50000, 200000, [6, 7, 9, 10, 11, 12, 13, 14, 15, 16]],
    ['cheetah-run', 0, 500000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cheetah-run', 50000, 500000, [1, 2, 3, 5, 6, 7, 8, 9, 10, 11]],
    ['cheetah-run', 50000, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-stand', 0, 100000, [1, 2, 3, 5, 6, 7, 9, 10, 11, 12]],
    ['walker-stand', 25000, 100000, [12, 14, 18, 19, 21, 23, 24, 26, 27, 29]],
    ['walker-stand', 25000, 300000, [3, 8, 9, 12, 14, 15, 18, 21, 23, 24]],
    ['walker-walk', 0, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 0, 500000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 50000, 500000, [26, 29, 32, 33, 37, 48, 49, 50, 59]],
    ['walker-walk', 50000, 1000000, [18, 26, 28, 29, 32, 33, 35, 36, 37, 48]],
    ['walker-run', 0, 500000, [1, 6, 7, 9, 11, 12, 14, 19, 21, 25]],
    ['walker-run', 50000, 500000, [1, 6, 11, 19, 21, 25, 33, 34, 37, 40]],
    ['walker-run', 50000, 1000000, [1, 5, 6, 7, 8, 9, 10, 11, 12, 13]],
    ['hopper-stand', 0, 500000, [1, 2, 3, 4, 5, 10, 11, 17, 20, 25]],
    ['hopper-stand', 100000, 500000, [1, 3, 5, 11, 20, 28, 30, 31, 38, 40]],
    ['hopper-stand', 100000, 1000000, [3, 5, 10, 11, 16, 30, 31, 38, 40, 42]],
    ['hopper-hop', 100000, 1000000, [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]],
  ],
  [
    ['cartpole-balance', 0, 30000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['cartpole-balance', 10000, 30000, [1, 2, 3, 6, 7, 12, 15, 16, 17, 19]],
    ['cartpole-balance', 10000, 100000, [1, 2, 3, 6, 7, 12, 15, 16, 17, 19]],
    ['pendulum-swingup', 300000, 1000000, [6, 10, 11, 13, 14, 18, 21, 25, 26, 27]],
    ['point_mass-easy', 10000, 200000, [13, 18, 28, 49, 58, 59]],
    ['point_mass-easy', 50000, 200000, [11, 15, 29, 51, 60]],
    ['reacher-easy', 0, 25000, [3, 34, 36, 47]],
    ['reacher-easy', 0, 100000, [3, 8, 12, 17, 22, 23, 24, 27, 32, 34]],
    ['reacher-easy', 25000, 100000, [5, 12, 14, 15, 18, 23, 31, 41, 54, 57]],
    ['reacher-easy', 25000, 300000, [5, 6, 7, 12, 14, 15, 18, 23, 31, 41]],
    ['reacher-hard', 0, 200000, [1, 12, 22, 23, 24, 32, 36, 40, 46, 50]],
    ['reacher-hard', 50000, 200000, [2, 3, 5, 10, 16, 23, 28, 35, 43, 45]],
    ['reacher-hard', 50000, 500000, [2, 3, 5, 16, 23, 27, 28, 30, 35, 45]],
    ['cup-catch', 0, 50000, [25, 26, 37]],
    ['cup-catch', 10000, 50000, [15, 19, 21]],
    ['finger-spin', 100000, 300000, [20, 21, 26, 45]],
    ['cheetah-run', 0, 50000, [1, 2, 3, 4, 5, 8, 17, 18, 20, 24]],
    ['cheetah-run', 50000, 200000, [1, 2, 3, 4, 5, 8, 17, 18, 20, 24]],
    ['cheetah-run', 50000, 500000, [4, 38, 44, 53]],
    ['walker-stand', 0, 25000, [1, 2, 3, 4, 5, 6, 7, 10, 11, 13]],
    ['walker-stand', 25000, 100000, [1, 2, 3, 5, 6, 7, 8, 9, 10, 11]],
    ['walker-stand', 25000, 300000, [1, 2, 4, 5, 6, 10, 11, 13, 16, 17]],
    ['walker-walk', 0, 50000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 50000, 200000, [18, 26, 32, 34, 35, 36, 37, 48, 49, 50]],
    ['walker-walk', 50000, 500000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 50000, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 200000, 1000000, [28, 33, 35, 54]],
    ['walker-run', 0, 200000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]],
    ['walker-run', 50000, 200000, [2, 3, 4, 5, 6, 7, 8, 9, 11, 12]],
    ['walker-run', 0, 500000, [2, 3, 4, 5, 8, 10, 13, 15, 16, 17]],
    ['walker-run', 50000, 500000, [2, 3, 4, 5, 7, 8, 9, 10, 12, 13]],
    ['walker-run', 200000, 500000, [10, 18, 33, 40]],
    ['walker-run', 50000, 1000000, [2, 3, 4, 15, 18, 20, 24, 29, 30, 32]],
    ['walker-run', 200000, 1000000, [16, 18, 33]],
    ['hopper-stand', 100000, 500000, [2, 4, 10, 17, 36, 41, 43]],
    ['hopper-stand', 100000, 1000000, [2, 4, 17, 20, 36, 41, 43]],
    ['hopper-hop', 0, 500000, [1, 2, 3, 4, 5, 6, 7, 8, 10, 11]],
    ['hopper-hop', 100000, 500000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['hopper-hop', 100000, 1000000, [6, 13, 17, 22, 26, 28, 33, 37, 42, 44]],
  ],
  [
    ['pendulum-swingup', 300000, 1000000, [1, 16, 17, 22, 31, 40, 47]],
    ['point_mass-easy', 10000, 200000, [14, 21, 42]],
    ['point_mass-easy', 50000, 200000, [13, 14, 21, 42]],
    ['reacher-easy', 25000, 100000, [2, 9, 11, 20, 21, 29, 33, 39, 49, 51]],
    ['reacher-easy', 25000, 300000, [1, 2, 9, 11, 20, 21, 29, 33, 39, 51]],
    ['reacher-easy', 100000, 300000, [1, 6, 7]],
    ['reacher-hard', 50000, 200000, [13, 27, 34, 48]],
    ['reacher-hard', 50000, 500000, [13, 34, 48]],
    ['finger-spin', 100000, 300000, [1, 2, 3, 4, 6, 7, 9, 10, 11, 12]],
    ['cheetah-run', 200000, 1000000, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['walker-walk', 50000, 200000, [1, 2, 3, 5, 6, 7, 8, 9, 10, 11]],
    ['walker-walk', 200000, 500000, [1, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    ['walker-walk', 200000, 1000000, [1, 2, 3, 4, 5, 6, 8, 9, 10, 11]],
    ['walker-run', 200000, 500000, [1, 2, 7, 16, 19, 22, 30, 44, 47, 50]],
    ['walker-run', 200000, 1000000, [1, 4, 5, 6, 7, 8, 9, 12, 13, 14]],
  ],
];
/* /pool */

/**
 * The ten pairs of a run: {task, job, tier, start, steps: [left, right], best: 0 | 1}.
 * `best` is the side that trained longer. No job comes up twice. The hard
 * rounds pick first: they have fewer jobs to choose from.
 */
export function makeRounds(rng, pool = POOL) {
  const pick = (a) => a[Math.floor(rng.random() * a.length)];
  const used = new Set();
  const out = [];
  for (let i = ROUNDS - 1; i >= 0; i--) {
    const pairs = pool[TIERS[i]].filter((p) => !used.has(p[0]));
    const task = pick([...new Set(pairs.map((p) => p[0]))]); // every job as likely, however many pairs it has
    const [, lo, hi, starts] = pick(pairs.filter((p) => p[0] === task));
    used.add(task);
    const best = rng.random() < 0.5 ? 0 : 1;
    out[i] = { task, job: JOBS[task], tier: TIERS[i], start: pick(starts), steps: best ? [lo, hi] : [hi, lo], best };
  }
  return out;
}

/** Points for a right answer after `t` seconds, the `streak`-th right one in a row. */
export function points(t, streak) {
  const fast = Math.max(0, Math.min(1, (LIMIT - t) / (LIMIT - QUICK)));
  return Math.round((RIGHT + SPEED * fast) * Math.min(streak, MAX_STREAK));
}

/** One run's score: call answer() once per round. */
export class JudgeRun {
  constructor(seed, pool) {
    this.rounds = makeRounds(new Rng(seed), pool);
    this.i = 0;
    this.score = 0;
    this.streak = 0;
    this.marks = new Array(ROUNDS).fill(null);
  }

  get over() { return this.i >= ROUNDS; }
  get round() { return this.rounds[this.i] ?? null; }

  /** `side`: 0 left, 1 right, null for no answer; `t`: seconds of watching. */
  answer(side, t = 0) {
    const r = this.round;
    const right = side === r.best && t < LIMIT;
    this.streak = right ? Math.min(this.streak + 1, MAX_STREAK) : Math.max(0, this.streak - 2); // a miss costs two steps, not everything
    const won = right ? points(t, this.streak) : 0;
    this.score += won;
    this.marks[this.i++] = right ? 'hit' : 'miss';
    return { right, points: won, streak: this.streak };
  }
}

/** A robot's measured score on the whole job, 0 to 1000 (0 steps: random actions). */
export const evalScore = (policies, task, step) => (step ? policies[task]?.find((c) => c.step === step)?.eval_return ?? 0 : randomScore(task));

/**
 * Put a robot to work: returns a function that plays one control step.
 * `policy` null is the untrained robot, which moves at random.
 */
export function robot(env, policy, start) {
  env.reset(start);
  env.policy = policy;
  const rng = new Rng(start * 7919 + 1);
  return () => env.step(policy ? env.expertAction() : Array.from({ length: env.p.model.nu }, () => rng.uniform(-1, 1)));
}
