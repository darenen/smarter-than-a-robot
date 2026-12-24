// Quick checks for Freeze (src/play/freeze.logic.js): clips are the same every
// time, worth asking about, stay in the picture, and score as they should.
//   node tools/test_freeze.mjs
import { Rng } from '../src/core/rng.js';
import info from '../src/play/freeze.info.js';
import { SCENES, ROUNDS, AHEAD, MAX_SCORE, plan, makeRound, points } from '../src/play/freeze.logic.js';
import { loadScenes, features, NIN } from './train_freeze.mjs';
import { unpack, rival } from '../src/play/freeze.rival.js';
import fs from 'node:fs';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const envs = await loadScenes();
const make = ({ key, seed }) => makeRound(envs[key], key, new Rng(seed));

// --- a run
check('a run has 7 rounds, the same for the same seed', plan(3).length === ROUNDS && JSON.stringify(plan(3)) === JSON.stringify(plan(3)) && JSON.stringify(plan(3)) !== JSON.stringify(plan(4)));
const seen = new Set();
for (let s = 0; s < 40; s++) for (const r of plan(s)) seen.add(r.key);
check('every scene turns up', Object.keys(SCENES).every((k) => seen.has(k)));

// --- rounds, over 40 runs
const all = [];
for (let s = 1; s <= 40; s++) all.push(...plan(s).map((r) => ({ ask: r, round: make(r) })));
const each = (name, f) => { const bad = all.find((x) => !f(x.round)); check(name, !bad, bad && JSON.stringify(bad.ask)); };
each('found without giving up', (r) => r.tries < 100);
each('a second is left to predict after the freeze', (r) => r.track.length === r.freeze + AHEAD + 1 && r.frames.length === r.track.length);
each('the dot stays in the picture', (r) => { const b = SCENES[r.key].box; return r.track.slice(1).every(([x, y]) => Math.abs(x - b[0]) <= b[2] && Math.abs(y - b[1]) <= b[3]); });
each('no numbers go missing', (r) => r.frames.every((q) => q.every(Number.isFinite)));
each('tapping the dot where it stopped scores 15 at most', (r) => points(r, r.track[r.freeze]) <= 15);
each('the right spot scores 100, no answer 0', (r) => points(r, r.track.at(-1)) === 100 && points(r, null) === 0);
each('closer is better, far off is 0', (r) => {
  const [x, y] = r.track.at(-1), { reach } = SCENES[r.key], at = (d) => points(r, [x + d * reach, y]);
  return at(0.04) === 100 && at(0.2) > at(0.5) && at(0.5) > at(0.8) && at(1) === 0 && at(9) === 0;
});
const again = all.slice(0, 14).map(({ ask }) => make(ask));
check('the same seed gives the same clip', again.every((r, i) => r.freeze === all[i].round.freeze && r.track.every((p, k) => p[0] === all[i].round.track[k][0] && p[1] === all[i].round.track[k][1])));
check('what the networks see is finite', all.every(({ round }) => { const x = features(round); return x.length === NIN && x.every(Number.isFinite); }));

// --- the board
const board = info.board();
check('board: best first, the random robot last, nobody above the maximum', board.every((b, i) => b.value <= (board[i - 1]?.value ?? MAX_SCORE)) && board.at(-1).name === 'Random robot');
const rng = new Rng(9);
let sum = 0;
for (const { round } of all) for (let i = 0; i < 20; i++) { const b = SCENES[round.key].box; sum += points(round, [b[0] + rng.uniform(-b[2], b[2]), b[1] + rng.uniform(-b[3], b[3])]); }
const random = sum / 20 / 40;
check('board: the random robot scores what it says', Math.abs(random - board.at(-1).value) < 15, `${random.toFixed(1)} vs ${board.at(-1).value}`);
{
  const net = unpack(JSON.parse(fs.readFileSync(new URL('../public/policies/freeze-100.json', import.meta.url))));
  let sum = 0;
  const runs = 40;
  for (let r = 0; r < runs; r++) for (const { key, seed } of plan(9000 + r)) { const round = makeRound(envs[key], key, new Rng(seed)); sum += points(round, rival(net, round)); }
  const says = board.find((b) => b.name === 'World model · 100').value;
  check('the robot that plays along is as good as the board says', Math.abs(sum / runs - says) < 45, `${(sum / runs).toFixed(1)} vs ${says}`);
}
check('texts fit', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90);

console.log(fail ? `${fail} failed` : 'all ok');
process.exit(fail ? 1 : 0);
