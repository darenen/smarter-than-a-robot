// Race: what the menu needs to know (see host.js).

// Metres in 20 seconds. Every trained walker ran the same track ten times from a
// standing start, and the random robot hit either key at random moments, six
// runs: node tools/sim_race.mjs
const ROBOTS = [
  { name: 'Runner · 1M', value: 111 },
  { name: 'Runner · 500K', value: 104 },
  { name: 'Runner · 200K', value: 81 },
  { name: 'Walker · 1M', value: 26 },
  { name: 'Walker · 200K', value: 24 },
  { name: 'Random robot', value: 18 },
];

export default {
  id: 'race', name: 'Race', body: 'Rhythm',
  goal: 'Outrun the robots',
  note: 'Tap left, right, left, right. Find its stride: mashing trips it up.',
  unit: 'metres', // what the score counts
  attract: 'walker-run', // the benchmark whose robot plays behind the menu
  controls: [{ label: 'Left foot / right foot', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' }],
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => ROBOTS,
  about: `<p class="small">Everyone gets 20 seconds from a standing start, and the score is metres. The robots are the DeepMind Control Suite's walker, trained for this site: <b>Walkers</b> learned to walk (walker-walk) and <b>Runners</b> to run (walker-run). The number is how many steps of practice they had. They decide every move of all six joints, 40 times a second.</p>
    <p class="small">You get help. Each tap plays half a stride of the best runner's own, and you set the pace. You also get a hand keeping upright and, while you stride, a push from behind of about a quarter of the walker's weight. It strides best at about seven taps every two seconds.</p>`,
  load: () => import('./race.js'),
};
