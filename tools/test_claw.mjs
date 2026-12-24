// Quick checks for Claw: the rules, the points and the words on the menu.
//   node tools/test_claw.mjs
import info from '../src/play/claw.info.js';
import { ClawGame, RUN_STEPS, POINTS, makeTries, robotRun } from '../src/play/claw.logic.js';
import { makeEnv, person, playRun, PEOPLE } from './sim_claw.mjs';
import { Rng } from '../src/core/rng.js';

const board = info.board();
let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const env = await makeEnv();
const clamp1 = (v) => Math.max(-1, Math.min(1, v));

/** Fly straight to `spot` (then to the hoop) plus an offset and press; stop at the first of `until`, or the end. */
function play(g, { off = [0, 0], hoopOff = [0, 0], until = [] } = {}) {
  const said = [];
  while (!g.over) {
    const have = g.phase === 'up' || g.phase === 'carry';
    const to = have ? [g.hoop[0] + hoopOff[0], g.hoop[1] + hoopOff[1]] : [g.spot[0] + off[0], g.spot[1] + off[1]];
    const e = [to[0] - g.claw[0], to[1] - g.claw[1]];
    const s = g.step(g.phase === 'down' ? [0, 0] : e.map((x) => clamp1(x * 40)), Math.hypot(...e) < 0.005);
    if (s) said.push(s);
    if (until.includes(s)) break;
  }
  return said;
}

// --- starts
const a = makeTries(env, 7), b = makeTries(env, 7);
check('same seed, same starts', a.length === 24 && JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) !== JSON.stringify(makeTries(env, 8)));
const { rand_low: lo, rand_high: hi } = env.cfg;
check('starts are the benchmark\'s', a.every((v) => env.task.valid(v) && v.every((x, i) => x >= lo[i] && x <= hi[i])));

// --- a try
{
  const g = new ClawGame(env, 11);
  const said = play(g);
  check('light in the ring twice: the ball is in', said.join() === 'down,grab,drop,in' && g.results[0] === POINTS && g.made === 1, `${said} ${g.results[0]}`);
  g.hopIn();
  let through = false;
  for (let i = 0; i < 80; i++) { g.rest(); through ||= Math.abs(g.ball[2] - 0.235) < 0.02 && Math.hypot(g.ball[0] - g.hoop[0], g.ball[1] - g.hoop[1]) < 0.035; }
  check('...and drops through the hoop', through);
  check('the score is kept, the try is closed', g.score === g.results[0] && g.step([1, 0], true) === null);
  g.begin(1);
  check('next ball: new start, the clock goes on from where it was', !g.over && g.t === 0 && g.clock > 0 && g.phase === 'aim' && g.results.length === 1);
  const far = play(g, { off: [0.045, 0], until: ['miss'] });
  check('4.5 cm off: comes up empty', far.join() === 'down,miss', far.join());
  g.begin(2);
  const wide = play(g, { hoopOff: [0, -0.12], until: ['wide', 'in'] });
  check('let go short of the ring: no points', wide.at(-1) === 'wide' && g.score === POINTS, wide.join());
  g.clock = 0; // plenty of time for the rest
  g.begin(3);
  let held = null;
  while (g.phase !== 'carry' && !g.over) { const e = [g.spot[0] - g.claw[0], g.spot[1] - g.claw[1]]; g.step(e.map((x) => clamp1(x * 40)), g.phase === 'aim' && Math.hypot(...e) < 0.005); }
  for (let i = 0; i < 160 && !g.over; i++) held = g.step([g.hoop[0] - g.claw[0], g.hoop[1] - g.claw[1]].map((x) => clamp1(x * 40)), false) ?? held;
  check('holding the ball over the hoop is not enough', !g.over && g.overHoop && held === null, `${g.phase} ${held}`);
  g.clock = 0;
  g.begin(4);
  g.starts[4] = [g.hoop[0], g.hoop[1] - 0.105, 0.03, g.hoop[0], g.hoop[1] + 0.083, 0];
  g.begin(4);
  const near = play(g);
  check('ball right by the hoop: the ring leads past the hoop to it', near.at(-1) === 'in', near.join());
  g.clock = 0;
  g.begin(4);
  while (!g.over && g.step([g.hoop[0] - g.claw[0], g.hoop[1] - g.claw[1]].map((x) => clamp1(x * 40)), g.gap(g.hoop) < 0.01) !== 'bump');
  check('coming down on the hoop is called out and goes back up', g.phase === 'aim' && !g.over);
}

// --- steering for the hoop while the claw still rises must not catch it under the rim
{
  const g = new ClawGame(env, 21);
  let best = 0, tries = 0, slowest = 0;
  for (const [dx, dy] of [[0, -0.105], [0.06, -0.09], [-0.07, -0.1], [0.12, -0.07]]) {
    g.starts[0] = [g.hoop[0] + dx, g.hoop[1] + dy, 0.03, g.hoop[0], g.hoop[1] + 0.083, 0];
    g.clock = 0;
    g.begin(0);
    while (!g.over && g.phase !== 'carry') {
      const rising = g.phase === 'up', to = rising ? g.hoop : g.spot, e = [to[0] - g.claw[0], to[1] - g.claw[1]];
      g.step(e.map((x) => clamp1(x * 40)), g.phase === 'aim' && Math.hypot(...e) < 0.005);
    }
    tries++;
    best += g.phase === 'carry';
    slowest = Math.max(slowest, g.t);
  }
  check('steering for the hoop too early: the claw still comes up with the ball', best === tries && slowest < 320, `${best}/${tries}, ${slowest} steps`);
}

// --- people and robots
{
  const g = new ClawGame(env, 3);
  while (!g.over) g.step([0, 0], false);
  check('doing nothing: no points, and the run is over after 20 seconds', g.score === 0 && g.t === RUN_STEPS && g.finished);
  const late = new ClawGame(env, 11);
  while (late.phase !== 'fall') { const have = late.phase === 'up' || late.phase === 'carry', to = have ? late.hoop : late.spot, e = [to[0] - late.claw[0], to[1] - late.claw[1]]; late.step(late.phase === 'down' ? [0, 0] : e.map((x) => clamp1(x * 40)), Math.hypot(...e) < 0.005); }
  late.clock = RUN_STEPS + 1;
  while (!late.over) late.step([0, 0], false);
  check('a ball let go before the bell still counts', late.score === POINTS && late.finished);
  const runs = (p) => [1, 2, 3].map((s) => playRun(env, 40 + s, person(PEOPLE[p], new Rng(s))).game.score).reduce((x, y) => x + y) / 3;
  const pro = runs('practised'), new1 = runs('beginner');
  check('practice pays', pro > new1 + 50 && new1 >= 100, `${new1.toFixed(0)} against ${pro.toFixed(0)}`);
  const rng = new Rng(1);
  const expert = robotRun(env, 7, () => env.expertAction());
  check('the scripted expert is far quicker than people, a random robot gets nothing', expert > 2 * pro && Math.abs(expert - board[0].value) < 700 && robotRun(env, 7, () => [0, 0, 0, 0].map(() => rng.uniform(-1, 1))) === 0, expert);
  check('points: four balls about half, the expert 100', Math.round(info.points(400)) === 51 && info.points(board[0].value) === 100 && info.points(0) === 0, info.points(400));
}

// --- the menu
check('board: best first, no two the same, ends in the random robot', board.length >= 6 && board.every((r, i) => i === 0 || r.value < board[i - 1].value) && board.at(-1).name === 'Random robot', JSON.stringify(board));
check('board: nobody is above the expert', board.every((r) => r.value >= 0 && r.value <= board[0].value) && board[0].name === 'Scripted expert');
check('texts fit', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90, `${info.goal.length} ${info.note.length}`);

console.log(fail ? `\n${fail} check(s) failed` : '\nall claw checks passed');
process.exit(fail ? 1 : 0);
