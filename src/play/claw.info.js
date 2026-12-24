// Claw: what the menu needs to know (see host.js).
import { scoreAt } from '../game/baselines.js';

const TASK = 'basketball-v3';
// Measured through the game's own rules, 50 runs each: node tools/sim_claw.mjs --runs 50 robots
export const EXPERT = 1530, RANDOM = 0;
/** A published success rate, at the scripted expert's pace. */
const robot = (name, method, step) => ({ name, value: Math.round(EXPERT * scoreAt(TASK, method, step)) });

export default {
  id: 'claw', name: 'Claw', body: 'Timing', save: 'claw-20s',
  goal: 'Put balls in the hoop',
  note: 'As many as you can. Light in the ring, drop; light over the hoop, let go.',
  unit: 'points', // what the score counts
  attract: TASK, // the benchmark whose robot plays behind the menu
  controls: [
    { label: 'Left / right', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' },
    { label: 'Down / up', neg: ['ArrowDown', 'KeyS'], pos: ['ArrowUp', 'KeyW'], pad: 'ly', invert: false },
    { label: 'Drop / let go', toggle: ['Space'] },
  ],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => [
    { name: 'Scripted expert', value: EXPERT },
    robot('TD-MPC2 · 800K', 'tdmpc2', 800e3),
    robot('TD-MPC2 · 500K', 'tdmpc2', 500e3),
    robot('TD-MPC · 2M', 'tdmpc', 2e6),
    robot('DreamerV3 · 2M', 'dreamerv3', 2e6),
    robot('SAC · 2M', 'sac', 2e6),
    robot('TD-MPC2 · 200K', 'tdmpc2', 200e3),
    robot('SAC · 1M', 'sac', 1e6),
    robot('TD-MPC2 · 100K', 'tdmpc2', 100e3),
    { name: 'Random robot', value: RANDOM },
  ].sort((a, b) => b.value - a.value),
  // A square root: the expert is three times as quick as a good person, so a few balls already earn something.
  points: (score) => 100 * Math.sqrt(score / EXPERT),
  // HTML for "How the robots compare": where the numbers come from
  about: `<p class="small">Each ball is Meta-World's basketball task: the same robot arm at its real speed, the same random starts and the same check for a ball in. You steer. An autopilot moves the claw up and down and works the grip. You have 20 seconds, and the clock stands still between balls.</p>
    <p class="small">The scripted expert is a program that comes with Meta-World and is told where everything is. It and the random robot played this game by your rules, 50 runs each.</p>
    <p class="small">The robots that learned (TD-MPC2, TD-MPC, DreamerV3, SAC) are published success rates, the mean of three training runs from the TD-MPC2 results release. The number after the name is how many steps of practice they had. A success rate says how often the ball goes in, not how fast, so we gave them the expert's pace: the best they could hope for.</p>
    <p class="small">What's different for you: a ball only counts once you let go of it. We skip the 1 start in 25 where the ball sits under the hoop and a claw can't get at it.</p>`,
  load: () => import('./claw.js'),
};
