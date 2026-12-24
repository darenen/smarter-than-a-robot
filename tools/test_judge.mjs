// Judge: quick checks of the rules, the pairs and the texts (tools/sim_judge.mjs measures the board).
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';
import { MlpPolicy } from '../src/game/policy.js';
import info from '../src/play/judge.info.js';
import { JOBS, JudgeRun, LIMIT, MAX_STREAK, POOL, QUICK, RIGHT, ROUNDS, SPEED, TIERS, TOP_SCORE, evalScore, makeRounds, points, robot } from '../src/play/judge.logic.js';

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`); if (!ok) failed++; };
const file = (p) => new URL(`../${p}`, import.meta.url);
const policies = JSON.parse(fs.readFileSync(file('public/policies/index.json')));

// --- texts and board
check('goal fits, note is one line', info.goal.length <= 40 && info.note.length >= 21 && info.note.length <= 90, `${info.goal.length} ${info.note.length}`);
const board = info.board(policies);
check('board: four or more, best first, random last', board.length >= 4 && board.every((b, i) => !i || b.value <= board[i - 1].value) && board.at(-1).name === 'Random robot');
check('board: nobody is above a perfect run', board[0].value < TOP_SCORE);

// --- the pairs
check('every pair: known job, real checkpoints, the longer-trained one scores clearly more', POOL.flat().every(([t, lo, hi, starts]) => JOBS[t] && lo < hi && (lo === 0 || policies[t].some((c) => c.step === lo)) && policies[t].some((c) => c.step === hi) && evalScore(policies, t, hi) >= evalScore(policies, t, lo) + 40 && starts.length >= 3));
check('the first rounds are untrained against fully trained', POOL[0].every(([t, lo, hi]) => lo === 0 && hi === policies[t].at(-1).step));
check('jobs are said in a few words', Object.values(JOBS).every((j) => j.length <= 22));
{
  let ok = true, left = 0;
  const seenJobs = new Set();
  for (let s = 1; s <= 500; s++) {
    const r = makeRounds(new Rng(s));
    ok &&= r.length === ROUNDS && new Set(r.map((x) => x.task)).size === ROUNDS && r.every((x, i) => x.tier === TIERS[i] && x.steps[x.best] > x.steps[1 - x.best] && x.start > 0);
    r.forEach((x) => { left += x.best === 0; seenJobs.add(x.task); });
  }
  check('500 runs: ten different jobs, the right side marked', ok);
  check('left is right about half the time', Math.abs(left / 5000 - 0.5) < 0.03, left / 5000);
  check('every job comes up', seenJobs.size === Object.keys(JOBS).length, [...seenJobs].join());
  check('a seed always gives the same run', JSON.stringify(makeRounds(new Rng(7))) === JSON.stringify(makeRounds(new Rng(7))) && JSON.stringify(makeRounds(new Rng(7))) !== JSON.stringify(makeRounds(new Rng(8))));
}

// --- scoring
check('points: fast beats slow, a streak multiplies up to its limit', points(0, 1) === RIGHT + SPEED && points(QUICK, 1) === RIGHT + SPEED && points(LIMIT, 1) === RIGHT && points(0, 3) === 3 * (RIGHT + SPEED) && points(0, 9) === MAX_STREAK * (RIGHT + SPEED));
const play = (seed, side) => { const run = new JudgeRun(seed); while (!run.over) run.answer(...side(run.round)); return run; };
check('all right and fast is the top score', play(3, (r) => [r.best, 0.5]).score === TOP_SCORE);
check('no answers, no points', play(3, () => [null, LIMIT]).score === 0 && play(3, () => [null, LIMIT]).marks.every((m) => m === 'miss'));
check('an answer after the bell does not count', play(3, (r) => [r.best, LIMIT]).score === 0);
{
  const run = new JudgeRun(5);
  run.answer(run.round.best, 0); run.answer(run.round.best, 0);
  const wrong = run.answer(1 - run.round.best, 0), again = run.answer(run.round.best, 0);
  check('a wrong answer scores nothing and starts the streak again', wrong.points === 0 && wrong.streak === 0 && again.streak === 1 && again.points === RIGHT + SPEED);
}

// --- a few clips, really played: same start, and the longer-trained robot ahead when the bell goes
const mj = await loadMujoco();
const rng = new Rng(11);
for (const tier of POOL) {
  const [id, lo, hi, starts] = tier[Math.floor(rng.random() * tier.length)], start = starts[Math.floor(rng.random() * starts.length)];
  const task = DMC_TASKS.find((t) => t.id === id), xml = fs.readFileSync(file(`public/models/dmc/${task.domain}.xml`), 'utf8');
  const { checkpoints } = JSON.parse(fs.readFileSync(file(`public/policies/${id}.json`)));
  const envs = [lo, hi].map(() => new DmcEnv(Physics.fromXml(mj, xml), task));
  const steps = [lo, hi].map((s, k) => robot(envs[k], s ? new MlpPolicy(checkpoints.find((c) => c.step === s)) : null, start));
  const same = [...envs[0].p.data.qpos].join() === [...envs[1].p.data.qpos].join();
  for (let t = 0; t < LIMIT / envs[0].controlDt; t++) steps.forEach((s) => s());
  check(`${id}, start ${start}: same start, ${hi} steps ahead of ${lo}`, same && envs[1].ret > envs[0].ret, envs.map((e) => e.ret.toFixed(1)).join(' v '));
  envs.forEach((e) => e.p.dispose());
}

console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
