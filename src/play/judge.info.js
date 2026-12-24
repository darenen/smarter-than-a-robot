// Judge: what the menu needs to know (see host.js).

// Automatic judges playing the same rules: tools/sim_judge.mjs, mean of 4,000 runs each.
// Names are short enough for the high-score table on a phone (17 letters).
const ROBOTS = [
  { name: 'Peeks at reward', value: 523 },
  { name: 'Judge · 5K pairs', value: 422 },
  { name: 'Judge · 50 pairs', value: 341 },
  { name: 'Picks the taller', value: 218 },
  { name: 'Picks the busier', value: 174 },
  { name: 'Random robot', value: 122 },
];

export default {
  id: 'judge', name: 'Judge', body: 'Two robots',
  goal: 'Pick the robot that trained longer',
  note: 'Be quick, and each right answer in a row is worth more.',
  unit: 'points', // what the score counts
  attract: 'walker-walk', // the benchmark whose robot plays behind the menu
  controls: [{ label: 'Pick a side', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' }],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => ROBOTS,
  about: `<p class="small">These robots judge too. Each played 4,000 runs of this game by your rules, answering after 2 seconds of watching, and the board shows the average. Two judges learned from 50 or 5,000 other pairs which way of moving comes with more training. One peeks at the reward both robots have earned so far. The simple ones pick the robot that stands taller or moves more, and the random robot tosses a coin.</p>
    <p class="small">The robots you watch learned their jobs with SAC, trained for this site, and 0 steps means one that moves at random. More training doesn't always make a better robot, so you only see pairs where it did.</p>`,
  load: () => import('./judge.js'),
};
