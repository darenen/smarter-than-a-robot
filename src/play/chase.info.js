// Chase: what the menu needs to know (see host.js).
const TOP = 25; // the best robot's average

export default {
  id: 'chase', name: 'Chase', body: 'Dodging', save: 'chase-20s',
  goal: 'Grab the coins, dodge the robots',
  note: 'Trick robots into crashing: coins are worth more until you\'re caught.',
  unit: 'points', // what the score counts
  attract: 'point_mass-easy', // the benchmark whose robot plays behind the menu
  controls: [
    { label: 'Left / right', neg: ['ArrowLeft', 'KeyA'], pos: ['ArrowRight', 'KeyD'], pad: 'lx' },
    { label: 'Down / up', neg: ['ArrowDown', 'KeyS'], pos: ['ArrowUp', 'KeyW'], pad: 'ly', invert: false },
  ],
  /**
   * Mean points of 60 runs each, seeds 1000 to 1059: node tools/sim_chase.mjs 60.
   * The dodger is the one that sees the game 0.2 s late, as a quick person does.
   */
  board: () => [
    { name: 'SAC 200K + dodge', value: TOP },
    { name: 'Scripted dodger', value: 24.1 },
    { name: 'SAC 200K', value: 18.6 },
    { name: 'SAC 200K + panic', value: 9.4 },
    { name: 'SAC 50K', value: 0 },
    { name: 'Random robot', value: 0 },
  ],
  about: `<p class="small">You have 20 seconds, and being caught costs 3 points. Every robot played this same game 60 times; the board shows its average. <b>SAC 50K</b> and <b>200K</b> are agents trained for this site to do one thing, drive a ball to the middle of an arena, with 50 or 200 thousand steps of practice. Here they are told the nearest coin is the middle. Nobody tells them they are being chased.</p>
<p class="small"><b>+ dodge</b> adds a rule: skip coins a robot is closer to, and run when one is 5 cm away. <b>+ panic</b> runs at 14 cm. The <b>scripted dodger</b> learned nothing: it is a program that looks ahead, and it sees the game 0.2 seconds late, about as late as a quick person.</p>
<p class="small">The robots after you are SAC 200K too, told that you are the middle, or the spot you are heading for. Arena and ball are the benchmark's (the ball drawn a little bigger), sped up 1.5 times with motors 1.6 times as strong, for you and for them. They start on 60% of your power and reach all of it after 18 seconds.</p>`,
  // A square root, so a first run already earns something.
  points: (score) => 100 * Math.sqrt(score / TOP),
  load: () => import('./chase.js'),
};
