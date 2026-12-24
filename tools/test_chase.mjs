// Quick checks of Chase (src/play/chase.logic.js) in Node:
//   node tools/test_chase.mjs
import info from '../src/play/chase.info.js';
import * as C from '../src/play/chase.logic.js';
import { Rng } from '../src/core/rng.js';
import { best, physics, play, PLAYERS } from './sim_chase.mjs';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const game = (seed = 1, rules = C.RULES) => new C.ChaseGame(physics, best, new Rng(seed), rules);
const alone = { ...C.RULES, time: 1e9, warn: 1e9 }; // no robot ever gets started

// --- texts and board
const board = info.board();
check('points: the robot to beat is worth 100, a beginner\'s 4 over a third', info.points(board[0].value) === 100 && info.points(0) === 0 && info.points(4) > 33 && info.points(4) < 50);
check('goal and note fit', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90);
check('board: best first, every measured player exists', board.every((b, i) => (!i || b.value <= board[i - 1].value) && b.name in PLAYERS));

// --- the model: the benchmark's ball, ten times
{
  const m = physics.model;
  const gears = Array.from({ length: m.nu }, (_, i) => m.actuator_gear[i * 6]);
  check('one ball for you and one per robot', m.nq === 2 * (C.MAX_ROBOTS + 1) && m.nu === m.nq);
  check('the same motors for everybody', gears.every((g) => Math.abs(g - 0.1 * C.MOTOR) < 1e-9), gears.join());
  check('robots never get more power than you', C.RULES.power[0] <= 1 && C.RULES.power[1] <= 1);
}

// --- the policy
{
  const rng = new Rng(3);
  let off = 0;
  for (let i = 0; i < 20; i++) {
    const o = [0, 0, 0, 0].map(() => rng.uniform(-0.25, 0.25));
    const a = best.act(o), b = C.act(best, o);
    off = Math.max(off, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
  }
  check('the quick network sums match policy.js', off < 1e-4, off);
  // from every corner to the opposite one, twice as far as it ever trained
  const ends = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => {
    const g = game(1, alone);
    g._put(g.you, sx * 0.27, sy * 0.27);
    g.p.forward();
    const to = { x: -sx * 0.27, y: -sy * 0.27 };
    while (g.t < 5) g.step(C.goTo(best, g.you, to));
    return C.dist(g.you, to);
  });
  check('the trained robot gets across the arena', ends.every((d) => d < 0.03), ends.map((d) => d.toFixed(3)).join());
}

// --- rules
{
  const g = game(1, alone);
  while (g.t < 3) g.step([1, 0]);
  check('you stop at the wall', Math.abs(g.you.x - C.HALF) < 0.01 && Math.abs(g.you.y) < 1e-6, g.you.x);
  check('there are always five coins', g.coins.length === 5);
  g.coins[0].x = g.you.x; g.coins[0].y = g.you.y;
  const n = g.score, ev = g.step([0, 0]);
  check('touching a coin is a point, and another one appears', g.score === n + 1 && ev.some((e) => e.type === 'coin') && g.coins.length === 5);
}
{
  const g = game(2);
  let first = null;
  while (!first && g.t < 5) first = g.step([0, 0]).find((e) => e.type === 'arrive');
  check('a robot arrives at once, far away', first && g.t < 0.1 && Math.hypot(first.x, first.y) > 0.3);
  let hit = null;
  while (!hit && g.t < 10) hit = g.step([0, 0]).find((e) => e.type === 'caught');
  check('it comes and catches you if you stand still', hit && g.caught === 1 && g.t > 1.5, g.t);
  check('being caught clears the floor and makes you safe', !g.robots.some((r) => r.on || r.coming) && g.safe > 1);
  g.robots[0].on = true; g._put(g.robots[0], g.you.x, g.you.y);
  g.step([0, 0]);
  check('nobody catches you while you are safe', g.caught === 1);
  g.score = 7; g.safe = 0;
  g.robots[0].on = true; g._put(g.robots[0], g.you.x, g.you.y);
  const ev = g.step([0, 0]).find((e) => e.type === 'caught');
  check('being caught costs three points, never more than you have', ev.lost === 3 && g.score === 4 && hit.lost === 0);
}
{
  const g = game(3, { ...C.RULES, warn: 1e9 });
  g.step([0, 0]);
  const [a, b] = g.robots.slice(3);
  g._put(a, 0.2, 0.2); g._put(b, 0.215, 0.2);
  a.on = b.on = true; a.lead = b.lead = 0;
  const before = g.coins.length, ev = g.step([0, 0]);
  check('two robots that touch are out and leave two coins', ev.some((e) => e.type === 'crash') && !a.on && !b.on && g.coins.length === before + 2);
}
{
  const g = game(4);
  let most = 0;
  while (!g.over) { g.step([Math.sin(g.t * 2), Math.cos(g.t * 2)]); most = Math.max(most, g.robots.filter((r) => r.on || r.coming).length); }
  check('the run lasts 20 seconds', Math.abs(g.t - C.RULES.time) < 0.03, g.t);
  check('robots keep coming, never more than there are balls', most >= 4 && most <= C.MAX_ROBOTS && g.wanted === 7, most);
  check('loose coins never outnumber the drawn ones', g.coins.length <= C.MAX_COINS);
}

// --- players: the same seed is the same game, and skill shows
{
  const a = play(PLAYERS.practised, 5), b = play(PLAYERS.practised, 5);
  check('same seed, same run', JSON.stringify(a) === JSON.stringify(b));
  const mean = (name, n) => { let s = 0, t = 0; for (let k = 0; k < n; k++) { const r = play(PLAYERS[name], 1000 + k); s += r.score / n; t += r.t / n; } return { s, t }; };
  const none = mean('nothing', 2), mash = mean('mashing', 4), beg = mean('beginner', 5), pro = mean('practised', 4);
  const line = [none, mash, beg, pro].map((x) => x.s.toFixed(1)).join(' < ');
  check(`nothing < mashing < beginner < practised (${line})`, none.s < 0.5 && mash.s < beg.s && beg.s < pro.s, line);
  const dodger = mean('Scripted dodger', 6);
  check('the board\'s dodger is the player of that name in sim_chase.mjs', Math.abs(dodger.s - board.find((b) => b.name === 'Scripted dodger').value) < 10, dodger.s.toFixed(1));
}

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
