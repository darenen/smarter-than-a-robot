// The "Other" tab: six benchmarks that aren't MuJoCo worlds. Each has its rules
// (a port of the original's source) and its picture in one file here, and
// host.js plays them. This list is plain data, so menus and tests can read it
// without loading a game.
//
// `board`: published averages, best first. `digits`: decimals shown in scores.
// `step`: how far apart the round numbers are that you aim for between robots.
// `about`: what a player should know about the comparison with the robots.

const X = (label = 'Left / right') => ({ label, neg: ['ArrowLeft'], pos: ['ArrowRight'], pad: 'lx' });
const Y = (label = 'Down / up') => ({ label, neg: ['ArrowDown'], pos: ['ArrowUp'], pad: 'ly' });
/** A one-way button. `icon`: what the touch button says. */
const press = (label, keys, pad, icon) => ({ label, neg: [], pos: keys, pad, icon });

const PROCGEN = 'It\'s the real game\'s hard mode at its own speed for people, 15 steps a second, with levels made up as you go. The robots\' scores are averages after 50 million steps of training, from the DreamerV3 paper (Hafner and others, 2023). The random robot was measured on the original game.';
const BOX2D = 'The physics engine here is a JavaScript version of the one the robots used.';

export const OTHER_TASKS = [
  {
    id: 'slime-volley', name: 'Slime Volleyball', difficulty: 3, digits: 1, step: 2,
    blurb: 'Volleyball against a tiny neural network. First to lose five points is out.',
    goal: 'Land the ball on the robot\'s side', note: 'You\'re the orange slime. Stand on the yellow mark, then jump into the ball.',
    controls: [X('Move'), press('Jump', ['ArrowUp', 'Space'], 'ly', '▲')],
    load: () => import('./slime.js'),
    board: [['PPO', 1.377], ['CMA-ES', 1.148], ['Genetic, self-play', 0.353], ['CMA-ES, self-play', -0.071], ['PPO, self-play', -0.371], ['Random robot', -4.866]],
    about: 'You play the benchmark\'s own opponent, a network with 120 parameters from 2015. The score is points won minus points lost, from 5 to -5, and a game stops after 3000 steps (one minute). You get a yellow mark where to stand, because the robots are told the ball\'s exact position and speed. The robots on the board played the same opponent; their averages are the ones the benchmark publishes.',
    source: ['SlimeVolleyGym', 'https://github.com/hardmaru/slimevolleygym'],
  },
  {
    id: 'lunar-lander', name: 'Lunar Lander', difficulty: 3, digits: 0, step: 100,
    blurb: 'Set the lander down between the flags without tipping over or running out of time.',
    goal: 'Land softly between the flags', note: 'Short bursts. Lean one way to drift that way, and straighten up before you land.',
    controls: [X('Side engines'), press('Main engine', ['ArrowUp', 'Space'], 'ly', '▲')],
    load: () => import('./lander.js'),
    board: [['TQC', 277.956], ['PPO', 242.119], ['A2C', 155.751], ['DQN', 154.382], ['TRPO', 133.166], ['QR-DQN', 70.236], ['Random robot', -181.3]],
    about: `You get points for getting closer, slowing down and staying level, 100 for landing and minus 100 for crashing; 200 counts as solved. One engine fires at a time, so if you hold two keys they take turns. It runs at half speed for you: the score counts steps, not seconds. ${BOX2D} The robots' averages are from the RL Baselines3 Zoo; TQC had finer controls, with adjustable engines. The random robot was measured on the original game.`,
    source: ['RL Baselines3 Zoo', 'https://github.com/DLR-RM/rl-baselines3-zoo/blob/master/benchmark.md'],
  },
  {
    id: 'car-racing', name: 'Car Racing', difficulty: 2, digits: 0, step: 100,
    blurb: 'One lap of a track nobody has seen before. Cover the road, fast.',
    goal: 'Drive as much of the road as you can', note: 'Hold the gas and steer early. Brake for the sharp corners.',
    controls: [X('Steer'), Y('Brake / gas')],
    load: () => import('./car.js'),
    board: [['World Models', 906], ['PPO + memory', 862.549], ['A3C', 652], ['DQN', 343], ['PPO', 153.897], ['Random robot', -33.5]],
    about: `The whole road is worth 1000 points, and every step costs a tenth of a point. You have 1000 steps. It runs at half speed for you: the benchmark's own notes say it's rather fast for people, and the score counts steps, not seconds. Your keys get some help too: the wheel turns gradually and less at speed, and holding the gas stops short of full speed. The car, the road and the scoring are the original's. ${BOX2D} The robots see a small 96×96 picture. World Models learned to drive by imagining the road ahead, the idea Dreamer later grew from. Its score is from its own 2018 paper, and so are A3C's and DQN's, on the first version of this game. The two PPO averages are from the RL Baselines3 Zoo, on a later version; the better one has a memory (an LSTM). The random robot was measured on the original game.`,
    source: ['World Models', 'https://arxiv.org/abs/1803.10122'],
  },
  {
    id: 'bigfish', name: 'BigFish', difficulty: 2, digits: 1, step: 5,
    blurb: 'Eat the fish smaller than you, and grow. Bigger ones eat you.',
    goal: 'Eat smaller fish, dodge bigger ones', note: 'You\'re the small green one. Judge the others by their length.',
    controls: [X(), Y()],
    load: () => import('./bigfish.js'),
    board: [['PPG', 31.26], ['PPO, tuned again', 12.72], ['PPO', 10.92], ['DreamerV3', 8.62], ['Random robot', 0.2]],
    about: `One point a fish, and 10 more for eating all 30. ${PROCGEN}`,
    source: ['the DreamerV3 paper', 'https://arxiv.org/abs/2301.04104'],
  },
  {
    id: 'starpilot', name: 'StarPilot', difficulty: 3, digits: 1, step: 5,
    blurb: 'Fly through a wave of ships and turrets. Shoot what you can, dodge the rest.',
    goal: 'Shoot them down and reach the finish', note: 'You can\'t move and shoot in the same step. Hold both and they take turns.',
    controls: [X(), Y(), press('Fire', ['Space', 'KeyD'], 'rt', 'Fire'), press('Fire back', ['KeyA'], 'lt', '◀')],
    load: () => import('./starpilot.js'),
    board: [['DreamerV3', 28], ['PPG', 21.57], ['PPO', 17], ['PPO, tuned again', 10.13], ['Random robot', 0.91]],
    about: `One point for each thing you destroy, and 10 more for reaching the finish. ${PROCGEN}`,
    source: ['the DreamerV3 paper', 'https://arxiv.org/abs/2301.04104'],
  },
  {
    id: 'chaser', name: 'Chaser', difficulty: 3, digits: 2, step: 1,
    blurb: 'A maze, dots to eat and three bugs after you. Crystals turn the tables.',
    goal: 'Eat every dot without getting caught', note: 'You never stop moving. Hold a direction early to take the next turn.',
    controls: [X(), Y()],
    load: () => import('./chaser.js'),
    board: [['PPG', 8.57], ['DreamerV3', 5.49], ['PPO', 4.48], ['PPO, tuned again', 3.54], ['Random robot', 0.63]],
    about: `Each dot or crystal is worth 0.04, and clearing the maze is worth 10. Eating a bug scores nothing, but it's gone for a while. ${PROCGEN}`,
    source: ['the DreamerV3 paper', 'https://arxiv.org/abs/2301.04104'],
  },
].map((t) => ({ ...t, suite: 'other', board: t.board.map(([name, value]) => ({ name, value })) }));

export const otherTaskById = (id) => OTHER_TASKS.find((t) => t.id === id) ?? null;
/** The one after it in the tab. */
export const nextOther = (task) => OTHER_TASKS[(OTHER_TASKS.indexOf(task) + 1) % OTHER_TASKS.length];
