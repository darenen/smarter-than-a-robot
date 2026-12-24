// Soccer: what the menu needs to know (see host.js).
import { scoreAt, METHODS, fmtSteps } from '../game/baselines.js';

const TASK = 'soccer-v3';
const SHOTS = 7; // in soccer.logic.js
// Published success rates (mean of 3 seeds) as points: every shot at 100 a goal.
const PUBLISHED = [['tdmpc2', 2e6], ['tdmpc2', 5e5], ['dreamerv3', 2e5], ['tdmpc', 3e5], ['sac', 2e6], ['sac', 5e5]];
// Measured in this game's own rules, keeper included: node tools/sim_soccer.mjs 60
export const MEASURED = [{ name: 'Scripted expert', value: 663 }, { name: 'Random robot', value: 0 }];

export default {
  id: 'soccer', name: 'Soccer', body: 'Timing',
  goal: 'Get seven shots past the keeper',
  note: 'Aim, hold to wind up, let go to shoot. Closer to the post scores more.',
  unit: 'points', // what the score counts
  attract: TASK, // the benchmark whose robot plays behind the menu
  controls: [
    { label: 'Aim', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' },
    // held, not toggled: soccer.js watches for the release
    { label: 'Shoot', toggle: ['Space'], padButton: 0 },
  ],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => [
    ...PUBLISHED.map(([m, step]) => ({ name: `${METHODS[m].name} · ${fmtSteps(step)}`, value: SHOTS * 100 * scoreAt(TASK, m, step) })),
    ...MEASURED,
  ].sort((a, b) => b.value - a.value),
  about: `<p class="small">A goal is 100 points, plus up to 20 for a ball close to the post. This is Meta-World's soccer-v3 with a keeper added: its longer, straighter shots, its limit of 500 moves per shot, and its own check for a goal.</p>
    <p class="small">The learning robots show their published success rates on soccer-v3, at 100 points a goal. They had no keeper, shot from closer and wider spots too, and could push the ball as often as they liked. You get one strike, but the arm lines itself up for you. 500K means 500,000 practice steps.</p>
    <p class="small">We measured the scripted expert and the random robot in this game, keeper included (60 runs each). The expert scores 92% of the time in Meta-World and 83% here.</p>`,
  load: () => import('./soccer.js'),
};
