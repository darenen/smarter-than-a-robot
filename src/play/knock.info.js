// Knockdown: what the menu needs to know (see host.js).

// Scripted shooters playing the same rules, mean of 30 runs: node tools/sim_knock.mjs 30
const ROBOTS = [
  { name: 'Marksman', value: 388 },
  { name: 'Quick shot', value: 337 },
  { name: 'Leg shot', value: 226 },
  { name: 'Slow shot', value: 162 },
  { name: 'Random robot', value: 43 },
];

export default {
  id: 'knock', name: 'Knockdown', body: 'Aim',
  goal: 'Knock them over before they reach you',
  note: 'Click or tap a robot to fire. Red ones run, and pay triple. Go for the head.',
  unit: 'points', // what the score counts
  attract: 'walker-walk', // the benchmark whose robot plays behind the menu
  controls: [], // taps, or a crosshair on the arrow keys or a gamepad's stick (knock.js)
  /** Robots to beat, best first: [{name, value}]. The last one is the random robot. */
  board: () => ROBOTS,
  about: `<p class="small">The robots coming at you are the DeepMind Control Suite's walker, trained for this site to walk (blue) or run (red), some for 200,000 steps and some for a million. Nobody taught them about cannonballs. Whether one falls is up to the physics and its own reflexes, and the better-trained ones really do keep their feet more often.</p>
    <p class="small">A blue one down is 10 points, a red one 30, and one that gets past you costs 10. The players on the board are scripts with different reactions and aim: the <b>Marksman</b> takes 0.12 seconds a shot and hardly misses, the <b>Slow shot</b> takes half a second and wobbles, the <b>Leg shot</b> goes for the shins, and the random robot fires anywhere.</p>`,
  load: () => import('./knock.js'),
};
