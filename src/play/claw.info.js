// Claw: what the menu needs to know (see host.js).
import { scoreAt } from '../game/baselines.js';

const TASK = 'basketball-v3';
const BALLS = 8; // TRIES in claw.logic.js
// Measured through the game's own rules, 50 runs each: node tools/sim_claw.mjs --runs 50 robots
export const EXPERT = 792, RANDOM = 0;
/** A published success rate, every ball at its full 100 points. */
const robot = (name, method, step) => ({ name, value: Math.round(BALLS * 100 * scoreAt(TASK, method, step)) });

export default {
  id: 'claw', name: 'Claw', body: 'Robot arm',
  goal: 'Put the balls in the hoop',
  note: 'Put the light in the ring and drop the claw, then do the same over the hoop.',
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
  // HTML for "How the robots compare": where the numbers come from
  about: `<p class="small">Each try is Meta-World's basketball task: the same robot arm at its real speed, the same random starts and the same check for a ball in. You steer. An autopilot moves the claw up and down and works the grip. A ball in is worth 100 points, or fewer if it takes you more than 2.75 seconds.</p>
    <p class="small">The robots that learned (TD-MPC2, TD-MPC, DreamerV3, SAC) are published success rates, the mean of three training runs from the TD-MPC2 results release. The number after the name is how many steps of practice they had. A success rate says how often the ball goes in, not how fast, so every ball gets them the full 100 points: the most they could score here. After 2M steps TD-MPC2's rate is 100%, which would be 800.</p>
    <p class="small">The scripted expert is a program that comes with Meta-World and is told where everything is. It and the random robot played this game with its own clock and points, 50 runs each.</p>
    <p class="small">What's different for you: a try lasts 800 steps (10 seconds), where the benchmark stops at 500. Your ball only counts once you let go of it. We skip the 1 start in 25 where the ball sits under the hoop and a claw can't get at it.</p>`,
  load: () => import('./claw.js'),
};
