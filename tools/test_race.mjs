// Quick checks of Race (src/play/race.logic.js): node tools/test_race.mjs
import info from '../src/play/race.info.js';
import * as R from '../src/play/race.logic.js';
import { GAIT } from '../src/play/race.gait.js';
import { FALLEN } from '../src/play/walkers.js';
import { run } from './sim_race.mjs';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const board = info.board();
check('goal and note fit', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90, `${info.goal.length} ${info.note.length}`);
check('board: best first, ends in the random robot', board.every((b, i) => !i || b.value < board[i - 1].value) && board.at(-1).name === 'Random robot');
check('the stride: rows of six angles and six motor signals in range', GAIT.length === 32 && GAIT.every((r) => r.length === 12 && r.slice(6).every((x) => Math.abs(x) <= 1)));

// --- nobody taps
const still = run(() => () => {}, 1);
check('no taps: you stand there, on your feet', Math.abs(still.you.x) < 2 && still.you.height > FALLEN && still.place === 4, `${still.you.x} ${still.you.height}`);
check('the run lasts 20 seconds', Math.abs(still.t - R.TIME) < 0.03 && still.tap(1) === false, still.t);
const [walk, slow, fast] = still.rivals.map((w) => w.x);
check('the robots run what the board says', Math.abs(walk - 26) < 3 && Math.abs(slow - 81) < 5 && Math.abs(fast - 111) < 5, [walk, slow, fast].map(Math.round).join());

// --- taps
const one = run(() => (g) => g.tap(1), 1);
check('the same foot over and over is one tap', Math.abs(one.you.x) < 3, one.you.x);
const beat = (b, s = 0.1) => run((r) => R.tapper(r, b, s), 2).score;
const good = beat(R.BEAT), mash = beat(0.13), slack = beat(0.55);
check(`in stride beats mashing and dawdling (${[mash, good, slack].map(Math.round).join(', ')} m)`, good > mash * 1.4 && good > slack * 1.4);
check('a good rhythm can catch the slower runner, not the best one', good > 70 && good < fast, good);
check('same seed, same race', beat(R.BEAT) === good);
check('random taps come last', run(R.randomRobot, 3).score < 40);

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
