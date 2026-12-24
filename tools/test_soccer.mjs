// Quick checks of Soccer (src/play/soccer.*).   node tools/test_soccer.mjs
import info from '../src/play/soccer.info.js';
import * as B from '../src/game/baselines.js';
import { Rng } from '../src/core/rng.js';
import * as L from '../src/play/soccer.logic.js';
import { loadSoccer, run, runRobot, PLAYERS, ROBOTS } from './sim_soccer.mjs';

let failed = 0;
const check = (name, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${more}`}`); if (!ok) failed++; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const seeds = (n) => Array.from({ length: n }, (_, i) => 1000 + i);

check('texts fit', info.goal.length <= 40 && info.note.length > 20 && info.note.length <= 90, `${info.goal.length} ${info.note.length}`);
const board = info.board();
check('published robots are 500 x their success rate', board.find((b) => b.name === 'TD-MPC2 · 500K').value === 500 * B.scoreAt('soccer-v3', 'tdmpc2', 5e5));
check('board is best first and ends in the random robot', board.every((b, i) => i === 0 || b.value <= board[i - 1].value) && board.at(-1).name === 'Random robot');

const xml = '<geom name="objGeom" size="1"/></worldbody>';
check('the keeper goes into the model', /name="keeper"/.test(L.withKeeper(xml)) && /contype="3"/.test(L.withKeeper(xml)));

const env = await loadSoccer();

// every spot is one the benchmark could have drawn
const rng = new Rng(3), { rand_low: lo, rand_high: hi } = env.cfg;
check('ball and goal spots are the benchmark\'s own', Array.from({ length: 300 }, () => L.sampleSpot(rng)).every((r) => env.task.valid(r) && r.every((x, k) => x >= lo[k] && x <= hi[k])));

// the arm only ever gets normal actions
let biggest = 0, steps = 0;
const step = env.step.bind(env);
env.step = (a) => { biggest = Math.max(biggest, ...a.map(Math.abs)); steps++; return step(a); };
const g = new L.Shootout(env, new Rng(1));
let n = 0;
while (g.phase !== 'done') { g.step(0, n > 40 && n < 110); n++; }
env.step = step;
check('the arm is driven by actions between -1 and 1', biggest <= 1 && steps === n, biggest);
check('a shot fits in the benchmark\'s 500 steps', g.t <= L.LIMIT);
check('a goal needs the benchmark\'s own success', (g.result === 'goal') === env.success);

// the arrow tells the truth: with no keeper about, the ball goes where it points
const off = [];
for (let i = 0; i < 16; i++) {
  const s = new L.Shootout(env, new Rng(50 + i));
  s.moveKeeper = () => { env.data.mocap_pos[s.keeperMocap * 3 + 2] = -1; };
  env.setBodyPos('goal_whole', [0, 5, 0]);
  env.targetPos = [9, 9, 0];
  s.goal = [s.goal[0], 9, 0];
  s.aim = -36 + i * 4.8;
  const [x, y] = s.ball;
  while (!s.ready) s.step(0, false);
  for (let k = 0; k < (i % 2 ? L.CHARGE : L.CHARGE * 0.75); k++) s.step(0, true);
  s.step(0, false);
  for (let k = 0; k < 150 && Math.hypot(s.ball[0] - x, s.ball[1] - y) < 0.17; k++) s.advance(s.armAction());
  off.push(Math.abs((Math.atan2(s.ball[0] - x, s.ball[1] - y) * 180) / Math.PI - s.aim));
}
off.sort((a, b) => a - b);
check('the ball follows the arrow', off[8] < 2 && off[13] < 6, off.map((x) => x.toFixed(1)).join(' '));

{
  const s = new L.Shootout(env, new Rng(2));
  while (!s.ready) s.step(0, false);
  for (let k = 0; k < 30; k++) s.step(0, true);
  const wound = s.charge;
  s.relax();
  s.step(0, false);
  check('a wind-up taken back (let go while paused) is not a shot', wound > 0.4 && s.phase === 'aim' && s.charge === 0, `${wound} ${s.phase} ${s.charge}`);
}

const nothing = run(env, PLAYERS.nothing, 1);
check('doing nothing scores 0', nothing.score === 0 && nothing.shots.length === L.SHOTS && nothing.shots.every((s) => s.result === 'late'));
const again = [0, 1].map(() => JSON.stringify(run(env, PLAYERS.practised, 1004)));
check('same seed, same run (also after a restart)', again[0] === again[1]);
const [mash, slow, good] = ['mashing', 'beginner', 'practised'].map((k) => mean(seeds(6).map((s) => run(env, PLAYERS[k], s).score)));
check('mashing < beginner < practised', mash < 80 && slow > mash + 60 && good > slow + 40, `${mash} ${slow} ${good}`);
const expert = mean(seeds(6).map((s) => runRobot(env, ROBOTS.expert, s).score));
check('the expert\'s number still holds', Math.abs(expert - board.find((b) => b.name === 'Scripted expert').value) < 100, expert);

env.p.dispose();
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
