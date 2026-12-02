// The game show: 10 rounds against robots of increasing skill, then a final.
// Every round is a DeepMind Control body you drive joint by joint (walker,
// cheetah, acrobot, humanoid): beat the robot's episode return.
// Each round names a real checkpoint (algorithm + training steps).
// Meta-World tasks live in the arcade and the daily challenge.
//
// Tuning: change `method`/`step` to make a round easier or harder.

import { scoreAt } from './baselines.js';

export const LADDER = [1000, 2000, 5000, 10000, 25000, 50000, 100000, 175000, 300000, 500000];
export const FINAL_PRIZE = 1000000;
export const SAFE_AFTER = 4; // clearing round index 4 ($25,000) banks it

export const GRADES = ['1st', '2nd', '3rd', '4th', '5th'];

// Every target is above both the random-policy and the do-nothing score for
// that task (see idle/idleMax in baselines.json), so you have to play.
//
// Difficulty, from tools/sim_human_dmc.mjs (the SAC robots driven through
// keys with 150 ms reaction lag; median at 1x / best at 0.5x speed) and
// tools/sim_simple_dmc.mjs (held keys, simple pumping), on hard controls:
//   walker-stand ~330 / 620   walker-walk ~110 / 310   walker-run ~50 / 160
//   cheetah-run  ~75 / 190    acrobot (pumping) ~90, best 126
// Early rounds sit well under those numbers, rounds 7-10 at or above them
// (Slow-Mo and Second Chance help), and the finals are past anything the
// simulated players reached. The hopper is left out: simulated players score
// near 0 on it at every control level (it stays in the arcade).
// `interpolated` rounds read the published curve between its 0 and 100K
// points; 'sac-here' rounds use the SAC agents trained for this site.
//
// Control levels (DmcEnv.setLevel, walker and cheetah): easy and medium face
// the same robot as hard unless pressing nothing would beat it there (or come
// within a few points). On those levels a walker that is up stays up, so
// `medium` / `easy` name a stronger opponent where needed. Tests check that
// every target beats:
//   IDLE_MAX: pressing nothing from the random start (best of 30 starts,
//     tools/sim_assist.mjs). On easy a walker sometimes lands on its feet.
//   STILL: standing still once up (walk and run rounds marked `move`).
export const IDLE_MAX = {
  medium: { 'walker-stand': 221, 'walker-walk': 42, 'walker-run': 37, 'cheetah-run': 0 },
  easy: { 'walker-stand': 657, 'walker-walk': 111, 'walker-run': 110, 'cheetah-run': 0 },
};
export const STILL = {
  medium: { 'walker-walk': 167, 'walker-run': 167 },
  easy: { 'walker-walk': 171, 'walker-run': 167 },
};

export const ROUNDS = [
  { grade: 0, task: 'walker-stand', method: 'sac', step: 40000, interpolated: true, medium: { method: 'sac', step: 60000, interpolated: true }, easy: { method: 'sac', step: 200000 } },
  { grade: 0, task: 'walker-run', method: 'sac-here', step: 50000, hook: 'You don\'t have to run fast. You have to stay on your feet.', medium: { method: 'sac', step: 20000, interpolated: true }, easy: { method: 'sac', step: 35000, interpolated: true } },
  { grade: 1, task: 'cheetah-run', method: 'sac', step: 15000, interpolated: true },
  { grade: 1, task: 'acrobot-swingup', method: 'tdmpc', step: 100000, hook: 'One motor at the elbow. Pump it in time with the swing.' },
  { grade: 2, task: 'walker-walk', method: 'sac', step: 10000, interpolated: true, move: true, hook: 'First steps: get moving to the right.', medium: { method: 'sac', step: 30000, interpolated: true }, easy: { method: 'sac', step: 30000, interpolated: true } },
  { grade: 2, task: 'walker-stand', method: 'sac-here', step: 25000, hook: 'Rematch: the walker robot is back with more practice.', easy: { method: 'sac', step: 300000 } },
  { grade: 3, task: 'cheetah-run', method: 'sac-here', step: 50000, hook: 'Rematch: this cheetah has had 50K steps to learn to run.' },
  { grade: 3, task: 'acrobot-swingup', method: 'dreamerv3', step: 100000, hook: 'Rematch, against a world-model robot this time.' },
  { grade: 4, task: 'walker-run', method: 'sac', step: 50000, interpolated: true, move: true, hook: 'Standing still won\'t cut it now. Run.', medium: { method: 'sac', step: 60000, interpolated: true }, easy: { method: 'sac', step: 60000, interpolated: true } },
  { grade: 4, task: 'walker-walk', method: 'sac', step: 40000, interpolated: true, move: true, hook: 'Rematch: a robot that really covers ground. Keep walking.' },
];

export const FINALS = [
  { task: 'humanoid-stand', method: 'tdmpc2', step: 200000, hook: 'Get a 21-motor humanoid off the floor. The state-of-the-art robot needed 200K tries to score this.' },
  { task: 'acrobot-swingup', method: 'tdmpc2', step: 100000, hook: 'One motor, two links, ten seconds, and the best robot on the board.' },
  { task: 'cheetah-run', method: 'sac', step: 100000, hook: 'Outrun a cheetah robot after 100K steps of practice.' },
  { task: 'walker-run', method: 'dreamerv3', step: 100000, move: true, hook: 'A real run, against DreamerV3 after 100K steps.' },
];

/** The round as played at a control level: its `easy` / `medium` opponent if it has one. */
export const asPlayed = (round, level = 'hard') => (round[level] ? { ...round, interpolated: false, ...round[level] } : round);

/**
 * Target for a round: {kind:'score', value} or {kind:'success', rate}.
 * `policies` is public/policies/index.json (needed for 'sac-here' rounds).
 * Pass a round through asPlayed() first for easy or medium controls.
 */
export function target(round, suite, policies = {}) {
  const v = round.method === 'sac-here'
    ? policies[round.task]?.find((c) => c.step === round.step)?.eval_return ?? scoreAt(round.task, 'sac', round.step)
    : scoreAt(round.task, round.method, round.step);
  // whole numbers, so the target on screen is exactly the score to beat
  return suite === 'dmc' ? { kind: 'score', value: Math.round(v) } : { kind: 'success', rate: v };
}

export const LIFELINES = {
  slowmo: { name: 'Slow-Mo', blurb: 'Play this round at half speed. Same benchmark, same steps, more time to think.' },
  peek: { name: 'Peek', blurb: 'Watch a SAC robot trained for this site play this task first.' },
  retry: { name: 'Second Chance', blurb: 'Lose a round? Try it again (new random layout).' },
};

export function newShow() {
  return {
    round: 0, // index into ROUNDS, 10 = final
    winnings: 0,
    lifelines: { slowmo: true, peek: true, retry: true },
    history: [],
    finalChoice: null,
  };
}

export const money = (n) => '$' + n.toLocaleString('en-US');
