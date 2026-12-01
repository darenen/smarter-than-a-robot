// The game show: 10 rounds against robots of increasing skill, then a final.
// Each round names a real published checkpoint (algorithm + training steps).
// DeepMind Control rounds: beat the robot's episode return.
// Meta-World rounds: solve the task inside the 500-step limit (the robot's
// success rate at that checkpoint is shown for context).
//
// Tuning: change `method`/`step` to make a round easier or harder.

import { scoreAt } from './baselines.js';

export const LADDER = [1000, 2000, 5000, 10000, 25000, 50000, 100000, 175000, 300000, 500000];
export const FINAL_PRIZE = 1000000;
export const SAFE_AFTER = 4; // clearing round index 4 ($25,000) banks it

export const GRADES = ['1st', '2nd', '3rd', '4th', '5th'];

// Every DMC target is above both the random-policy and the do-nothing score
// for that task (see idle/idleMax in baselines.json), so you have to play.
//
// Difficulty was checked with tools/sim_human.mjs and tools/sim_human_dmc.mjs
// (robots driven through keyboard-style inputs with 150 ms reaction lag).
// 'sac-here' rounds use the SAC agents trained for this site, whose early
// checkpoints are real (the published curves jump from 0 to 100K steps).
export const ROUNDS = [
  { grade: 0, task: 'reach-v3', method: 'sac', step: 100000 },
  { grade: 0, task: 'reacher-easy', method: 'sac-here', step: 25000 },
  { grade: 1, task: 'button-press-topdown-v3', method: 'dreamerv3', step: 200000 },
  { grade: 1, task: 'reacher-hard', method: 'sac', step: 200000 },
  { grade: 2, task: 'drawer-open-v3', method: 'sac', step: 500000 },
  { grade: 2, task: 'pendulum-swingup', method: 'sac', step: 100000 },
  { grade: 3, task: 'push-v3', method: 'sac', step: 1000000 },
  { grade: 3, task: 'cheetah-run', method: 'sac', step: 50000, interpolated: true },
  { grade: 4, task: 'pick-place-v3', method: 'dreamerv3', step: 1000000 },
  { grade: 4, task: 'walker-stand', method: 'sac', step: 100000 },
];

export const FINALS = [
  { task: 'humanoid-stand', method: 'tdmpc2', step: 200000, hook: 'Get a 21-motor humanoid off the floor. The state-of-the-art robot needed 200K tries to score this.' },
  { task: 'acrobot-swingup', method: 'dreamerv3', step: 200000, hook: 'One motor, two links, ten seconds.' },
  { task: 'hopper-hop', method: 'tdmpc2', step: 200000, hook: 'Hop forward on one leg without falling. Most RL agents score near zero here.' },
  { task: 'assembly-v3', method: 'dreamerv3', step: 1000000, hook: 'DreamerV3 never solved this. Not once in a million steps.' },
];

/**
 * Target for a round: {kind:'score', value} or {kind:'success', rate}.
 * `policies` is public/policies/index.json (needed for 'sac-here' rounds).
 */
export function target(round, suite, policies = {}) {
  const v = round.method === 'sac-here'
    ? policies[round.task]?.find((c) => c.step === round.step)?.eval_return ?? scoreAt(round.task, 'sac', round.step)
    : scoreAt(round.task, round.method, round.step);
  return suite === 'dmc' ? { kind: 'score', value: Math.round(v * 10) / 10 } : { kind: 'success', rate: v };
}

export const LIFELINES = {
  slowmo: { name: 'Slow-Mo', blurb: 'Play this round at half speed. Same benchmark, same steps, more time to think.' },
  peek: { name: 'Peek', blurb: 'Watch a robot play this task first (Meta-World expert, or a SAC agent trained for this site).' },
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
