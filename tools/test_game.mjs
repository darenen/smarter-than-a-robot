// Unit checks for the game logic that has no physics in it: the daily
// schedule and share line, saved bests and replays, touch button names, key
// bindings, the arcade's task groups and the game show's rounds.
//   node tools/test_game.mjs
import { daily, dateKey, prevKey, shareText, EPOCH } from '../src/game/daily.js';
import { rockerKeys, spoken } from '../src/ui/touch.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { MW_CONTROLS } from '../src/envs/metaworld/controls.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import { SUITES, groupTasks } from '../src/game/arcade.js';
import * as SHOW from '../src/game/show.js';
import { info } from '../src/game/baselines.js';
import fs from 'node:fs';

// storage.js reads localStorage on first use: give it an in-memory one.
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const S = await import('../src/game/storage.js');

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- daily schedule
const days = [];
for (let k = EPOCH, i = 0; i < 36; i++) {
  days.push(daily(k));
  const [y, m, d] = k.split('-').map(Number);
  k = dateKey(new Date(y, m - 1, d + 1));
}
check('daily #1 is the epoch', days[0].n === 1 && days[0].key === EPOCH);
check('daily numbers count up by one', days.every((d, i) => d.n === i + 1));
check('a 36-day cycle uses every task once', new Set(days.map((d) => d.taskId)).size === 36);
check('cycle repeats after 36 days', daily(dateKey(new Date(2027, 0, 6))).taskId === days[0].taskId);
check('same day, same seed', daily('2026-12-25').seed === daily('2026-12-25').seed);
check('different days, different seeds', daily('2026-12-25').seed !== daily('2026-12-26').seed);
check('seed is a uint32', Number.isInteger(days[5].seed) && days[5].seed >= 0 && days[5].seed < 2 ** 32);
check('days before the epoch clamp to #1', daily('2026-11-01').n === 1);
check('prevKey crosses a month', prevKey('2026-12-01') === '2026-11-30');
check('prevKey crosses a year', prevKey('2027-01-01') === '2026-12-31');
check('prevKey handles leap day', prevKey('2028-03-01') === '2028-02-29');
check('dateKey pads', dateKey(new Date(2027, 0, 5)) === '2027-01-05');

// --- share line
const dmc = shareText({ n: 3, taskName: 'Walker Walk', suite: 'dmc', best: { score: 612.4 }, opponent: { value: 341, name: 'SAC @ 100K' }, tries: 3 });
check('share: DMC win line', dmc.split('\n')[1] === '🧑 612 vs 🤖 341 (SAC @ 100K) · I win 🏆', dmc);
check('share: DMC bar', dmc.split('\n')[2] === '▰▰▰▰▰▰▱▱▱▱ · 3 tries', dmc);
const lose = shareText({ n: 1, taskName: 'X', suite: 'dmc', best: { score: 10 }, opponent: { value: 500, name: 'R' }, tries: 1 });
check('share: DMC loss and one try', lose.includes('robot wins 🤖') && lose.endsWith('1 try'), lose);
const mw = shareText({ n: 2, taskName: 'Push', suite: 'metaworld', best: { success: true, successStep: 88 }, opponent: { expertSteps: 61 }, tries: 2, url: 'https://x' });
check('share: Meta-World solved', mw.split('\n')[1] === '🧑 solved in 88 steps · scripted expert: 61 ✅' && mw.endsWith('https://x'), mw);
const mwNo = shareText({ n: 2, taskName: 'Push', suite: 'metaworld', best: { success: false }, tries: 4 });
check('share: Meta-World not solved', mwNo.split('\n')[1] === '🧑 not solved yet ❌', mwNo);

// --- bests and replays
const tape = Array.from({ length: 30 }, (_, i) => Math.fround(Math.sin(i)));
const dmcRun = (score, t = tape) => ({ suite: 'dmc', score, seed: 7, speed: 1, tape: t, nInputs: 3 });
check('first DMC result is a best', S.recordResult('cartpole-swingup', dmcRun(100)) === true);
check('worse DMC result is not', S.recordResult('cartpole-swingup', dmcRun(50, tape.map(() => 0))) === false);
check('attempts are counted', S.getBest('cartpole-swingup').attempts === 2);
const run = S.getRun('cartpole-swingup');
check('replay keeps the best run, not the latest', run.score === 100);
check('replay inputs round-trip exactly', eq(Array.from(run.actions), tape) && run.n === 3 && run.seed === 7);
check('best does not store the input tape', !('tape' in S.getBest('cartpole-swingup')));
const mwRun = (success, successStep) => ({ suite: 'metaworld', success, successStep, score: +success, seed: 1, speed: 0.5, tape, nInputs: 4 });
S.recordResult('push-v3', mwRun(false, null));
check('first unsolved MW run is saved for replay', S.getRun('push-v3')?.success === false);
check('solving beats not solving', S.recordResult('push-v3', mwRun(true, 120)) === true);
check('fewer steps beats more', S.recordResult('push-v3', mwRun(true, 90)) === true && S.recordResult('push-v3', mwRun(true, 95)) === false);
check('MW replay is the fastest solve', S.getRun('push-v3').successStep === 90);

// --- daily records and streak
check('first daily try is not a "new best"', S.recordDaily('2026-12-01', { suite: 'dmc', score: 10 }) === false);
check('beating today counts', S.recordDaily('2026-12-01', { suite: 'dmc', score: 20 }) === true);
check('daily tries add up', S.getDaily('2026-12-01').tries === 2 && S.getDaily('2026-12-01').best.score === 20);
S.recordDaily('2026-12-02', { suite: 'dmc', score: 5 });
check('streak counts consecutive days', S.dailyStreak('2026-12-02', prevKey) === 2);
check('streak survives an unplayed today', S.dailyStreak('2026-12-03', prevKey) === 2);
check('streak breaks after a gap', S.dailyStreak('2026-12-05', prevKey) === 0);

// --- storage full: replays are dropped, bests kept
const realSet = localStorage.setItem;
localStorage.setItem = (k, v) => { if (JSON.parse(v).runs && Object.keys(JSON.parse(v).runs).length) throw new Error('QuotaExceeded'); realSet(k, v); };
S.recordResult('reacher-easy', dmcRun(300));
localStorage.setItem = realSet;
const saved = JSON.parse(mem.get('smarter-than-a-robot:v1'));
check('when storage is full, replays go and bests stay', Object.keys(saved.runs).length === 0 && saved.bests['reacher-easy']?.score === 300);

// --- touch button names
const names = (controls) => controls.filter((c) => !c.toggle).flatMap((c) => spoken(c, rockerKeys(c)));
const walker = DMC_TASKS.find((t) => t.id === 'walker-walk').controls;
check('walker: "Right hip: forward" / "Right hip: back"', eq(names(walker).slice(0, 2), ['Right hip: forward', 'Right hip: back']), names(walker).join(', '));
check('cartpole: left/right', eq(names(DMC_TASKS.find((t) => t.id === 'cartpole-swingup').controls), ['Push cart left', 'Push cart right']));
check('Meta-World: up first, then down', eq(names(MW_CONTROLS).slice(-2), ['Up', 'Down']), names(MW_CONTROLS).join(', '));
const humanoid = DMC_TASKS.find((t) => t.id === 'humanoid-stand').controls;
check('humanoid: "Legs: extend" / "Legs: tuck"', eq(names(humanoid).slice(0, 2), ['Legs: extend', 'Legs: tuck']), names(humanoid).join(', '));
check('every touch button has a name', DMC_TASKS.every((t) => names(t.controls).every((n) => n && !/undefined/.test(n))));

// --- key bindings
const K = await import('../src/game/keys.js');
const walkerTask = DMC_TASKS.find((t) => t.id === 'walker-walk');
check('no bindings: every key is its own', K.shownKey(K.getKeyMap(walkerTask), 'KeyQ') === 'KeyQ');
K.setBinding(walkerTask, 'KeyQ', 'KeyZ');
let km = K.getKeyMap(walkerTask);
check('rebinding shows the new key', K.shownKey(km, 'KeyQ') === 'KeyZ' && eq(km, { KeyZ: 'KeyQ' }));
check('bindings are shared within a domain', eq(K.getKeyMap(DMC_TASKS.find((t) => t.id === 'walker-run')), km));
check('other domains are untouched', eq(K.getKeyMap(DMC_TASKS.find((t) => t.id === 'hopper-hop')), {}));
K.setBinding(walkerTask, 'KeyA', 'KeyW');
km = K.getKeyMap(walkerTask);
check('taking another action\'s key leaves it unbound', K.shownKey(km, 'KeyW') === null && K.shownKey(km, 'KeyA') === 'KeyW');
K.setBinding(walkerTask, 'KeyQ', 'KeyW');
km = K.getKeyMap(walkerTask);
check('a key moves rather than doing two things', eq(km, { KeyW: 'KeyQ' }) && K.shownKey(km, 'KeyA') === 'KeyA');
K.setBinding(walkerTask, 'KeyQ', 'KeyQ');
check('binding a key back to itself clears it', eq(K.getKeyMap(walkerTask), {}));
K.setBinding(walkerTask, 'KeyQ', 'KeyZ');
K.resetKeys(walkerTask);
check('reset restores the defaults', eq(K.getKeyMap(walkerTask), {}));
check('pause, camera and side view keys are reserved', ['Escape', 'KeyC', 'KeyV', 'ShiftLeft'].every((k) => k in K.RESERVED));

// --- arcade tabs: every task sits in exactly one named group of its suite
{
  const all = [...DMC_TASKS, ...MW_TASKS];
  check('arcade has a tab per suite', eq(SUITES.map((s) => s.id).sort(), [...new Set(all.map((t) => t.suite))].sort()));
  for (const s of SUITES) {
    const groups = groupTasks(s.id, all);
    const ids = groups.flatMap((g) => g.tasks.map((t) => t.id));
    const want = all.filter((t) => t.suite === s.id).map((t) => t.id);
    check(`${s.short} tab lists each task once`, ids.length === want.length && eq([...ids].sort(), [...want].sort()), `${ids.length} vs ${want.length}`);
    check(`${s.short} tab needs no "More" group`, !groups.some((g) => g.name === 'More'));
    const listed = s.groups.flatMap(([, g]) => g);
    check(`${s.short} groups name only real tasks`, listed.every((id) => want.includes(id)), listed.filter((id) => !want.includes(id)).join(', '));
  }
  const extra = { id: 'new-task', suite: 'dmc', name: 'New' };
  check('unlisted task lands in "More"', groupTasks('dmc', [...all, extra]).at(-1).tasks[0] === extra);
}

// --- game show: locomotion only, every target needs real play
{
  const policies = JSON.parse(fs.readFileSync(new URL('../public/policies/index.json', import.meta.url)));
  const LOCO = ['walker', 'cheetah', 'acrobot', 'humanoid']; // the hopper is too hard to be fun
  check('show has 10 rounds', SHOW.ROUNDS.length === 10 && SHOW.LADDER.length === 10);
  for (const [i, r] of [...SHOW.ROUNDS.map((r, i) => [`round ${i + 1}`, r]), ...SHOW.FINALS.map((r, i) => [`final ${i + 1}`, r])]) {
    const task = DMC_TASKS.find((t) => t.id === r.task);
    check(`${i} (${r.task}) is a locomotion task`, !!task && LOCO.includes(task.domain));
    if (!task) continue;
    if (r.method === 'sac-here') check(`${i} uses a real trained-here checkpoint`, !!policies[r.task]?.some((c) => c.step === r.step));
    const tgt = SHOW.target(r, 'dmc', policies).value;
    const floor = Math.max(info(r.task).idleMax ?? 0, info(r.task).random ?? 0);
    check(`${i} target ${tgt} beats doing nothing (${floor.toFixed(0)})`, tgt > floor);
    check(`${i} marks interpolated scores`, !!r.interpolated === (r.method !== 'sac-here' && r.step % 100000 !== 0));
    // easy and medium controls: the target must beat pressing nothing at that
    // level, and on walk/run rounds that need moving, standing still too
    for (const level of ['medium', 'easy']) {
      if (!task.assist) {
        check(`${i} has no ${level} opponent (no ${level} controls)`, !r[level]);
        continue;
      }
      const a = SHOW.asPlayed(r, level);
      const at = SHOW.target(a, 'dmc', policies).value;
      const idle = SHOW.IDLE_MAX[level][r.task];
      check(`${i} ${level} target ${at} beats pressing nothing (${idle})`, idle !== undefined && at > idle);
      if (r.move) check(`${i} ${level} target ${at} beats standing still (${SHOW.STILL[level][r.task]})`, at > SHOW.STILL[level][r.task]);
      if (r[level]) check(`${i} ${level} opponent marks interpolation`, !!a.interpolated === (a.method !== 'sac-here' && a.step % 100000 !== 0));
    }
  }
  check('grades climb', SHOW.ROUNDS.every((r, i) => i === 0 || r.grade >= SHOW.ROUNDS[i - 1].grade));
}

console.log(fail ? `\n${fail} game check(s) failed` : '\nall game checks passed');
process.exit(fail ? 1 : 0);
