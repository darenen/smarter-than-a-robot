// Checks the total score and the title ladder (src/game/rating.js): points
// per game, what counts, titles for every total, and which game comes next.
//   node tools/test_rating.mjs
import fs from 'node:fs';
import * as R from '../src/game/rating.js';
import { GAMES, robotBoard } from '../src/game/games.js';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const policies = JSON.parse(fs.readFileSync(new URL('../public/policies/index.json', import.meta.url)));
const sheet = (bests) => R.scoreSheet((key) => (!(key in bests) ? null : typeof bests[key] === 'object' ? bests[key] : { score: bests[key] }), policies);
const pts = (bests, id) => sheet(bests).games.find((g) => g.id === id).points;

// --- the ladder: a total buys a bigger, newer model on every rung
{
  const L = R.LADDER;
  const rises = (list) => list.every((v, i) => i === 0 || v > list[i - 1]);
  check('ladder rises in points', rises(L.map((t) => t.at)) && L[0].at === 0 && L.at(-1).at <= R.MAX_TOTAL);
  check('ladder rises in size', rises(L.map((t) => t.size)));
  check('ladder rises in year', rises(L.filter((t) => t.year).map((t) => t.year)));
  check('every rung between the ends is a named model with a year', L.slice(1, -1).every((t) => t.name && t.year));
  const units = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
  check('labels say the size', L.slice(1, -1).every((t) => Math.abs(parseFloat(t.label) * units[t.label.at(-1)] - t.size) < t.size * 1e-9));
  check('lines are short', L.every((t) => t.line.length > 0 && t.line.length <= 50));
  check('"a", never "an", before a size', L.slice(1, -1).every((t) => !/^(8|11\D|18\D)/.test(t.label)));
  let last = 0, ok = true;
  for (let n = 0; n <= R.MAX_TOTAL; n++) {
    const t = R.titleAt(n), next = R.nextTitle(n), i = L.indexOf(t);
    if (i < last || t.at > n || (next ? next !== L[i + 1] || next.at <= n : i !== L.length - 1)) ok = false;
    last = i;
  }
  check(`every total from 0 to ${R.MAX_TOTAL} has a title and the next one`, ok && last === L.length - 1);
}

// --- points
{
  const board = [{ name: 'Oracle (reads the map)', value: 50 }, { name: 'Person', value: 40, human: true }, { name: 'A', value: 30 }, { name: 'Random robot', value: 10 }, { name: 'B', value: 0 }];
  check('the best robot is the 100 mark, not the Oracle or a person', R.topRobot(board).name === 'A' && R.pointsFor(board, 30) === 100);
  check('a straight line, rounded down', R.pointsFor(board, 20) === 50 && R.pointsFor(board, 29.9) === 99 && R.pointsFor(board, 10) === 0);
  check('capped at both ends', R.pointsFor(board, 1e6) === 100 && R.pointsFor(board, -5) === 0);
  check('a board without robots pays nothing', R.pointsFor([{ name: 'Random robot', value: 3 }], 9) === 0 && R.pointsFor([], 9) === 0);
  for (const g of GAMES) {
    const key = R.scoreKey(g), bd = robotBoard(g.id, policies), top = R.topRobot(bd);
    check(`${g.name}: best robot 100, random robot 0`, pts({ [key]: top.value }, g.id) === 100 && pts({ [key]: bd.find((b) => /^Random/.test(b.name)).value }, g.id) === 0);
    const p = Array.from({ length: 200 }, (_, i) => pts({ [key]: (i * top.value) / 150 }, g.id));
    check(`${g.name}: points stay in 0..100 and never fall`, p.every((v, i) => v >= 0 && v <= 100 && (i === 0 || v >= p[i - 1])));
  }
}

// --- the total
{
  const none = sheet({});
  check('nothing played: 0, untrained', none.total === 0 && none.played === 0 && none.title === R.LADDER[0] && none.games.every((g) => g.points === null));
  const all = Object.fromEntries(GAMES.map((g) => [R.scoreKey(g), 1e9]));
  check('best robot matched everywhere: full marks, top title', sheet(all).total === R.MAX_TOTAL && sheet(all).title === R.LADDER.at(-1));
  check('a zero is played, not missing', pts({ 'cup-catch': 0 }, 'cup-catch') === 0);
  check('games that left the menu are ignored', sheet({ 'cartpole-balance': 1000, 'cheetah-run+easy': 900, 'point_mass-easy': 900, 'hammer-v3': { suite: 'metaworld', score: 1, success: true, successStep: 90 }, 'reacher-easy': 900, 'memory-maze-15x15': 20, 'play:knock': 300, 'play:claw-20s': 700 }).total === 0);
  check('Walker counts its simple controls, not the other levels', pts({ 'walker-walk': 900, 'walker-walk+medium': 900 }, 'walker-walk') === null && pts({ 'walker-walk+easy': 500 }, 'walker-walk') > 40);
  const mug = (success, successStep) => pts({ 'coffee-push-v3': { suite: 'metaworld', score: +success, success, successStep } }, 'coffee-push-v3');
  check('Coffee: quicker is worth more, as quick as the expert is 100, not solved is 0', mug(true, 56) === 100 && mug(true, 150) > mug(true, 300) && mug(true, 300) > 30 && mug(false, null) === 0);
  check('Slime: a score below zero still earns points, losing every ball is 0', pts({ 'slime-volley': -2 }, 'slime-volley') > 30 && pts({ 'slime-volley': -5 }, 'slime-volley') === 0);
  let prev = -1, ok = true;
  for (let s = 0; s <= 1000; s += 10) { const t = sheet({ 'cup-catch': s, 'walker-walk+easy': 300 }).total; if (t < prev) ok = false; prev = t; }
  check('a better score never lowers the total', ok);
}

// --- what to play next
{
  const S = (points) => ({ games: GAMES.map((g, i) => ({ id: g.id, name: g.name, points: points[i] })) });
  const at = (points, i) => { const n = R.nextGame(S(points), GAMES[i].id); return n && GAMES.findIndex((g) => g.id === n.id); };
  check('next: the first unplayed game after this one', at([50, null, 50, 50, null, 50], 3) === 4);
  check('next: wraps round to one you skipped', at([50, null, 50, 50, 50, 50], 5) === 1);
  check('next: all played, the most points left', at([90, 80, 20, 70, 60, 30], 0) === 2);
  check('next: never this game again', at([90, 80, 20, 70, 60, 30], 2) === 5);
  check('next: a full-marks game is not suggested', at([100, 100, 100, 99, 100, 10], 5) === 3);
  check('next: nothing when all the others are at 100', at([100, 100, 100, 20, 100, 100], 3) === null);
  const seen = [0], points = GAMES.map(() => null);
  points[0] = 10;
  while (seen.length < GAMES.length) { const n = at(points, seen.at(-1)); points[n] = 10; seen.push(n); }
  check('next, next, next plays all six once', new Set(seen).size === GAMES.length);
}

// --- the text to paste
{
  const s = sheet({ 'cup-catch': 2000, 'slime-volley': -5 });
  const text = R.shareText(s);
  check('share: title, year and total', /^I'm a 117M model, straight out of 2018\. 100\/600\n/.test(text), text);
  const row = GAMES.map((g) => (g.id === 'cup-catch' ? '🟩' : '⬛')).join('');
  check('share: a square per game, nothing given away', text.split('\n')[1] === row, text);
  check('share: untrained and human read well', R.shareText(sheet({})).startsWith("I'm an untrained model, fresh out of the box. 0/600") && R.titleWords(R.LADDER.at(-1)) === 'human');
}

console.log(fail ? `\n${fail} rating check(s) failed` : '\nall rating checks passed');
process.exit(fail ? 1 : 0);
