// Chase: what the menu needs to know (see host.js).
export default {
  id: 'chase', name: 'Chase', body: 'Point mass',
  goal: 'Grab the coins, dodge the robots',
  note: "Everything slides like it's on ice.",
  unit: 'points', // what the score counts
  attract: 'point_mass-easy', // the benchmark whose robot plays behind the menu
  controls: [
    { label: 'Left / right', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' },
    { label: 'Down / up', neg: ['ArrowDown', 'KeyS'], pos: ['ArrowUp', 'KeyW'], pad: 'ly', invert: false },
  ],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => [{ name: 'Best robot', value: 10 }, { name: 'Random robot', value: 0 }],
  about: '', // HTML for "How the robots compare": where the numbers come from
  load: () => import('./chase.js'),
};
