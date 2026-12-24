// Soccer: what the menu needs to know (see host.js).
import { curve, scoreAt, maxStep, METHODS, fmtSteps } from '../game/baselines.js';

const TASK = 'soccer-v3';
// Published success rates (mean of 3 seeds) as points: five shots at 100 a goal.
const PUBLISHED = [['tdmpc2', 2e6], ['tdmpc2', 5e5], ['dreamerv3', 2e5], ['sac', 2e6], ['sac', 5e5], ['tdmpc2', 1e5]];
// Measured by tools/sim_soccer.mjs in this game's own rules, keeper included.
const MEASURED = [{ name: 'Scripted expert', value: 0 }, { name: 'Random robot', value: 0 }];

export default {
  id: 'soccer', name: 'Soccer', body: 'Robot arm',
  goal: 'Five shots: get the ball past the keeper',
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
    ...PUBLISHED.filter(([m, step]) => curve(TASK, m) && step <= maxStep(TASK, m))
      .map(([m, step]) => ({ name: `${METHODS[m].name} · ${fmtSteps(step)}`, value: 500 * scoreAt(TASK, m, step) })),
    ...MEASURED,
  ].sort((a, b) => b.value - a.value),
  about: '<p class="small">x</p>',
  load: () => import('./soccer.js'),
};
