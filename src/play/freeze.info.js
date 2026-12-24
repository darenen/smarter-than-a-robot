// Freeze: what the menu needs to know (see host.js).
export default {
  id: 'freeze', name: 'Freeze', body: 'Physics',
  goal: 'Tap where it will be when time restarts',
  note: '',
  unit: 'points', // what the score counts
  attract: 'cup-catch', // the benchmark whose robot plays behind the menu
  controls: [],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => [{ name: 'Best robot', value: 10 }, { name: 'Random robot', value: 0 }],
  about: '', // HTML for "How the robots compare": where the numbers come from
  load: () => import('./freeze.js'),
};
