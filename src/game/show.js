// The game show: 10 rounds against robots of increasing skill, then a final.
// Every round is a DeepMind Control body you drive joint by joint (walker,
// cheetah, acrobot, hopper, humanoid): beat the robot's episode return.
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
// tools/sim_simple_dmc.mjs (held keys, simple pumping):
//   walker-stand ~330 / 620   walker-walk ~100 / 310   walker-run ~50 / 160
//   cheetah-run  ~70 / 190    acrobot (pumping) ~90, best 126
//   hopper-hop   0 / 16       hopper-stand 0 everywhere
// Early rounds sit well under those numbers, rounds 7-10 at or above them
// (Slow-Mo and Second Chance help), and the finals are past anything the
// simulated players reached.
// `interpolated` rounds read the published curve between its 0 and 100K
// points; 'sac-here' rounds use the SAC agents trained for this site.
//
// Assisted controls (joints hold their pose) make standing much easier: a
// walker that is up stays up. Where pressing nothing at all could beat the
// raw target with assist on, `assist` names a stronger opponent for assisted
// play. ASSIST_IDLE_MAX is that do-nothing score (best of 30 random starts,
// tools/sim_assist.mjs); assisted targets must beat it.
export const ASSIST_IDLE_MAX = { 'walker-stand': 221, 'walker-walk': 42, 'walker-run': 37, 'hopper-stand': 145, 'hopper-hop': 11, 'cheetah-run': 0 };

export const ROUNDS = [
  { grade: 0, task: 'walker-stand', method: 'sac', step: 40000, interpolated: true, assist: { method: 'sac', step: 60000, interpolated: true } },
  { grade: 0, task: 'walker-run', method: 'sac-here', step: 50000, hook: 'You don\'t have to run fast. You have to stay on your feet.', assist: { method: 'sac', step: 20000, interpolated: true } },
  { grade: 1, task: 'cheetah-run', method: 'sac', step: 15000, interpolated: true },
  { grade: 1, task: 'acrobot-swingup', method: 'tdmpc', step: 100000, hook: 'One motor at the elbow. Pump it in time with the swing.' },
  { grade: 2, task: 'walker-walk', method: 'sac', step: 10000, interpolated: true, assist: { method: 'sac', step: 25000, interpolated: true } },
  { grade: 2, task: 'walker-stand', method: 'sac-here', step: 25000, hook: 'Rematch: the walker robot is back with more practice.', assist: { method: 'sac', step: 200000, interpolated: false } },
  { grade: 3, task: 'cheetah-run', method: 'sac-here', step: 50000, hook: 'Rematch: this cheetah has had 50K steps to learn to run.' },
  { grade: 3, task: 'acrobot-swingup', method: 'dreamerv3', step: 100000, hook: 'Rematch, against a world-model robot this time.' },
  { grade: 4, task: 'walker-run', method: 'sac', step: 50000, interpolated: true, hook: 'Standing still won\'t cut it now. Run.' },
  { grade: 4, task: 'hopper-hop', method: 'dreamerv3', step: 100000, hook: 'One leg, no rest. Most RL agents score near zero here.', assist: { method: 'dreamerv3', step: 200000 } },
];

export const FINALS = [
  { task: 'humanoid-stand', method: 'tdmpc2', step: 200000, hook: 'Get a 21-motor humanoid off the floor. The state-of-the-art robot needed 200K tries to score this.' },
  { task: 'acrobot-swingup', method: 'tdmpc2', step: 100000, hook: 'One motor, two links, ten seconds, and the best robot on the board.' },
  { task: 'hopper-stand', method: 'tdmpc2', step: 100000, hook: 'Stand a one-legged robot up and keep it there. SAC still couldn\'t after 500K steps.', assist: { method: 'tdmpc2', step: 200000 } },
  { task: 'walker-run', method: 'dreamerv3', step: 100000, hook: 'A real run, against DreamerV3 after 100K steps.' },
];

/** The round as played: with assisted controls, its `assist` opponent if it has one. */
export const asPlayed = (round, assist = false) => (assist && round.assist ? { ...round, interpolated: false, ...round.assist } : round);

/**
 * Target for a round: {kind:'score', value} or {kind:'success', rate}.
 * `policies` is public/policies/index.json (needed for 'sac-here' rounds).
 * Pass a round through asPlayed() first for assisted play.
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
