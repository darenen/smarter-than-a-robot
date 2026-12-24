// Freeze: what the menu needs to know (see host.js).
export default {
  id: 'freeze', name: 'Freeze', body: 'Foresight', save: 'freeze-4',
  goal: 'Tap where it will be in one second',
  note: 'Watch the orange dot. When time stops, think one second ahead.',
  unit: 'points', // what the score counts: up to 100 for each of 4 rounds
  attract: 'cup-catch', // the benchmark whose robot plays behind the menu
  controls: [], // taps, or a crosshair on the arrow keys or a gamepad's stick (freeze.js)
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  // Out of 400: tools/sim_freeze.mjs, mean of 200 runs.
  board: () => [
    { name: 'World model · 10K', value: 356 },
    { name: 'World model · 1K', value: 320 },
    { name: 'World model · 100', value: 215 },
    { name: 'Curve', value: 111 },
    { name: 'Straight line', value: 105 },
    { name: 'Random robot', value: 50 },
  ],
  about: `<p class="small">Each robot played 200 runs of 4 rounds by the same rules as you.
    The world models are small neural networks that learned to look ahead from 100, 1,000 or 10,000 of these moves: they see the dot's path and are told which body it is on.
    Straight line thinks the dot keeps its speed, Curve that it keeps bending the same way, and the random robot taps anywhere in the picture. The cyan diamond in the game is World model · 100's guess at the same round.</p>
    <p class="small">The bodies come from the DeepMind Control Suite, with their motors off. The slider and the arm have less friction here and the slider's walls bounce;
    the ball on a string, the double pendulum and the thrown bodies play at half speed. The simulator itself would score 400: it decides where the dot goes.</p>`,
  load: () => import('./freeze.js'),
};
