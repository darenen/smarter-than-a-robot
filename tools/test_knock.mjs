// Quick checks of Knockdown (src/play/knock.logic.js): node tools/test_knock.mjs
import info from '../src/play/knock.info.js';
import * as K from '../src/play/knock.logic.js';
import { Rng } from '../src/core/rng.js';
import { p, minds, play, PLAYERS } from './sim_knock.mjs';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const game = (seed = 1, rules = K.RULES) => new K.KnockGame(p, minds, new Rng(seed), rules);
const calm = { ...K.RULES, field: [3, 3] }; // three at a time: a new one only when one has left

// --- the menu
const board = info.board();
check('goal and note fit', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90, `${info.goal.length} ${info.note.length}`);
check('board: best first, every one is a player in sim_knock.mjs, the last is random', board.every((b, i) => (!i || b.value < board[i - 1].value) && b.name in PLAYERS) && board.at(-1).name === 'Random robot');

// --- nobody fires: robots arrive, and a score never goes below zero
{
  const g = game(1, calm), ev = [];
  const first = g.robots.filter((r) => r.on);
  while (!g.over) ev.push(...g.step());
  const past = ev.filter((e) => e.type === 'past').map((e) => e.robot);
  check('left alone, the first three walk past, and nobody falls', first.length === 3 && first.every((r) => past.includes(r)) && g.score === 0 && ev.every((e) => e.type !== 'down'), ev.map((e) => e.type).join());
  check('the run lasts 20 seconds', Math.abs(g.t - K.TIME) < 0.03, g.t);
  check('nothing happens after it', g.step().length === 0 && g.shoot({ x: -5, y: 0, z: 1 }) === null);
}
// --- a ball
{
  const g = game(2, calm), first = g.robots.filter((x) => x.on), r = g.robots[2], ev = [];
  check('the first shot is ready at once, the next one is not', g.shoot(g.lead(r, 1.4)) !== null && g.shoot(g.lead(r, 1.4)) === null);
  while (g.t < 2) ev.push(...g.step());
  const hit = ev.find((e) => e.type === 'hit'), down = ev.find((e) => e.type === 'down');
  check('a shot at the head hits the robot it was aimed at and knocks it over', hit?.robot === r && down?.robot === r && down.points === 10 && g.score === 10, ev.map((e) => e.type).join());
  check('the others are still up', first.length === 3 && first.every((x) => x === r || (x.on && !x.down)), first.map((x) => [x.on, x.down]).join(' '));
  check('it is gone from the field afterwards, and a new one has set off', (!r.on && r.x > 50 || r.on && !r.down) && ev.some((e) => e.type === 'send'));
}
{
  const g = game(3, calm);
  g.score = 25;
  while (!g.past) g.step();
  check('one that gets past costs 10', g.score === 15);
}
// --- what a click is aimed at
{
  const g = game(4, calm), r = g.robots[2], cam = [4.9, 0, 2.4];
  const to = (x, y, z) => K.pick(g, cam, [x - cam[0], y - cam[1], z - cam[2]]);
  const on = to(r.x, r.y + 0.1, 1.3), near = to(r.x, r.y + 0.35, 1.2), floor = to(-3, 1.5, 0), sky = to(-9, 1, 5);
  check('a click on a robot, or right beside it, is a shot at that robot', Math.abs(on.y - r.y) < 0.15 && on.z > 1 && Math.abs(near.y - r.y) <= 0.2 && Math.abs(on.x - r.x) < 1);
  check('a click on the floor goes there', Math.abs(floor.x + 3) < 1e-6 && Math.abs(floor.y - 1.5) < 1e-6 && floor.z === 0);
  check('a click in the sky still fires somewhere ahead', sky.x < -9 && Number.isFinite(sky.y + sky.z));
}
{
  const { v, s } = K.aim({ x: -6, y: 1, z: 1.2 });
  check('the aim lands: position after the flight time', Math.abs(K.GUN.x + v[0] * s + 6) < 1e-9 && Math.abs(v[1] * s - 1) < 1e-9 && Math.abs(K.GUN.z + v[2] * s - (K.G * s * s) / 2 - 1.2) < 1e-9);
}
// --- players
{
  const a = play(PLAYERS['Quick shot'], 5), b = play(PLAYERS['Quick shot'], 5);
  check('same seed, same run', a.score === b.score && a.downs === b.downs && a.shots === b.shots, `${a.score} ${b.score}`);
  const mean = (name) => [1, 2, 3].reduce((s, k) => s + play(PLAYERS[name], k).score / 3, 0);
  const [top, slow, rnd] = ['Marksman', 'Slow shot', 'Random robot'].map(mean);
  check(`better aim, more points (${[rnd, slow, top].map(Math.round).join(' < ')})`, rnd < slow - 40 && slow < top - 100);
  check('the board is what they score', Math.abs(top - board[0].value) < 90 && Math.abs(rnd - board.at(-1).value) < 60, `${top} ${rnd}`);
  check('red ones pay more than blue ones', K.KINDS.run.points === 3 * K.KINDS.walk.points);
}

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
