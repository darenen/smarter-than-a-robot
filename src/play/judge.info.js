// Judge: what the menu needs to know (see host.js).
export default {
  id: 'judge', name: 'Judge', body: 'Two robots',
  goal: 'Pick the robot that trained longer',
  note: '',
  unit: 'points', // what the score counts
  attract: 'walker-walk', // the benchmark whose robot plays behind the menu
  controls: [],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => [{ name: 'Best robot', value: 10 }, { name: 'Random robot', value: 0 }],
  about: '', // HTML for "How the robots compare": where the numbers come from
  load: () => import('./judge.js'),
};
