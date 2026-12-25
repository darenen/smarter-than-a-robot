// Unit checks for the game logic that has no physics in it: the daily
// schedule and share line, saved bests, replays and score history, touch
// button names, key bindings, the arcade's task groups, the home screen's
// games and leaderboards, the Memory Maze generator, and the result card's
// chart of your recent runs.
//   node tools/test_game.mjs
import { daily, dateKey, prevKey, shareText, EPOCH } from '../src/game/daily.js';
import { rockerKeys, spoken } from '../src/ui/touch.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { MW_CONTROLS } from '../src/envs/metaworld/controls.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import { OTHER_TASKS } from '../src/other/tasks.js';
import { SUITES, groupTasks } from '../src/game/arcade.js';
import * as G from '../src/game/games.js';
import fs from 'node:fs';

// storage.js reads localStorage on first use: give it an in-memory one.
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
let otherTab = null; // storage.js's listener for changes made in another tab
globalThis.addEventListener = (type, fn) => { if (type === 'storage') otherTab = fn; };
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
check('a maze trail is not saved with the best', (S.recordResult('memory-maze-9x9', { suite: 'maze', score: 2, trail: { path: [[0, 0]], finds: [] } }), !('trail' in S.getBest('memory-maze-9x9'))));

// --- downloads: kept once they work, tried again if they failed
{
  const { remember } = await import('../src/core/remember.js');
  const map = new Map();
  let calls = 0;
  const flaky = () => remember(map, 'a', async () => { if (++calls === 1) throw new Error('offline'); return 'ok'; });
  const first = await flaky().catch((e) => e.message);
  check('a failed download is tried again, a good one is kept', first === 'offline' && await flaky() === 'ok' && await flaky() === 'ok' && calls === 2);
}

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

// --- two tabs open: this one must not save over what the other one did
{
  const key = 'smarter-than-a-robot:v1', theirs = JSON.parse(mem.get(key));
  theirs.bests['play:chase'] = { suite: 'play', score: 33 };
  mem.set(key, JSON.stringify(theirs));
  otherTab({ key });
  S.recordResult('play:claw', { suite: 'play', score: 100 });
  const both = JSON.parse(mem.get(key)).bests;
  check('a best from another tab is kept', both['play:chase']?.score === 33 && both['play:claw']?.score === 100);
}

// --- old or odd saved data: anything missing is filled in, never a crash
for (const old of ['{"bests":{"cartpole-swingup+easy":{"score":700}}}', '{"settings":{"game":"walker-walk"}}', 'null', 'not json']) {
  mem.set('smarter-than-a-robot:v1', old);
  otherTab({ key: null });
  check(`saved data ${old.slice(0, 24)} loads`, S.getBest('play:chase') === null && S.getRun('x') === null && S.getDaily('x') === null && S.getSetting('nope', 1) === 1);
}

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
  const all = [...DMC_TASKS, ...MW_TASKS, ...OTHER_TASKS];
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

// --- home-screen games: real tasks, a leaderboard to climb, working easy keys
{
  const policies = JSON.parse(fs.readFileSync(new URL('../public/policies/index.json', import.meta.url)));
  const { MAZE_TASKS, MAZE_SHORT, mazeTaskById } = await import('../src/envs/maze/maze.js');
  for (const g of G.GAMES) {
    const task = [...DMC_TASKS, ...MW_TASKS, ...MAZE_TASKS, MAZE_SHORT, ...OTHER_TASKS].find((t) => t.id === g.id);
    check(`${g.name} is a real benchmark task`, !!task);
    if (!task) continue;
    const board = G.robotBoard(g.id, policies);
    check(`${g.name}: leaderboard has robots, best first`, board.length >= 4 && board.every((b, i) => Number.isFinite(b.value) && (i === 0 || b.value <= board[i - 1].value)));
    check(`${g.name}: the random robot is on it`, board.some((b) => b.name === 'Random robot'));
    check(`${g.name}: says how to play it`, g.note.length > 20 && g.note.length <= 80 && g.goal.length <= 40, `${g.note.length} ${g.goal.length}`);
    if (task.suite === 'dmc') check(`${g.name}: a trained robot to play it behind the menu`, (policies[g.id] ?? []).length > 0);
    if (task.suite === 'other') check(`${g.name}: something plays it behind the menu`, typeof (await task.load()).default.pilot() === 'function');
    if (g.level) check(`${g.name}: its simpler controls exist, and the result says so`, !!task[g.level] && /controls/.test(g.about));
  }
  check('the menu is a full 3 by 2 grid', G.GAMES.length === 6 && new Set(G.GAMES.map((g) => g.name)).size === 6);
  {
    const full = G.robotBoard(MAZE_TASKS[0].id), short = G.robotBoard(MAZE_SHORT.id);
    check('the short maze: a quarter of the steps, and of every score', MAZE_SHORT.steps * 4 === MAZE_TASKS[0].steps && mazeTaskById(MAZE_SHORT.id) === MAZE_SHORT && full.length === short.length && full.every((b, i) => b.name === short[i].name && Math.abs(b.value / 4 - short[i].value) < 1e-9));
  }
  // Meta-World says solved or not: the score is the steps left
  {
    const mw = (success, successStep) => G.runScore({ suite: 'metaworld', score: +success, success, successStep });
    check('arm score: steps left, nothing if not solved', mw(true, 120) === 380 && mw(true, 500) === 0 && mw(false, null) === 0 && G.runScore({ suite: 'dmc', score: 412.5 }) === 412.5);
    check('Coffee gives you longer, and the score counts it', G.stepsOf('coffee-push-v3') === 1600 && G.runScore({ suite: 'metaworld', success: true, successStep: 700 }, 1600) === 900 && G.stepsOf('push-v3') === G.MW_STEPS);
    for (const t of MW_TASKS.filter((x) => G.gameById(x.id))) {
      const bd = G.robotBoard(t.id, policies);
      check(`${t.id}: the scripted expert sets the top, nobody is above the clock`, bd.find((b) => b.name === 'Scripted expert').value === bd[0].value && bd[0].value < G.stepsOf(t.id) && bd.at(-1).value === 0);
    }
  }
  {
    const bd = [{ name: 'A', value: 900 }, { name: 'B', value: 310 }, { name: 'C', value: 137 }];
    const goal = (you, step) => { const g = G.nextGoal(bd, you, step); return g && `${g.name ?? 'round'} ${g.value}`; };
    check('next goal: a close robot, else the next round number', goal(100) === 'C 137' && goal(140) === 'round 200' && goal(250) === 'B 310' && goal(310) === 'B 310' && goal(850) === 'A 900' && goal(901) === null);
    check('next goal in a maze: fives', G.nextGoal([{ name: 'I', value: 23.4 }], 3, 5).value === 5 && G.nextGoal([{ name: 'I', value: 23.4 }], 20, 5).name === 'I');
  }
  check('every game says what to do', G.GAMES.every((g) => g.goal && g.goal.length <= 40));
  // the game-over table: ranks, and fewer places above yours than the live board
  {
    const bd = Array.from({ length: 16 }, (_, i) => ({ name: `R${i}`, value: 900 - i * 50 }));
    const rows = G.boardRows(bd, 420, 'Me', 7, 1);
    check('game-over table: top three, the one above, you, the one below', rows.map((r) => (r.gap ? '..' : `${r.rank}${r.you ? '*' : ''}`)).join(' ') === '1 2 3 .. 10 11* 12 ..');
    check('live board keeps three above you', G.boardRows(bd, 420, 'Me').filter((r) => !r.gap).map((r) => r.rank).join() === '1,2,3,8,9,10,11,12');
  }

  // reach-and-hold games keep the benchmark's episode (no free 1,000 by waiting on the target)
  for (const id of ['cup-catch', 'reacher-easy']) check(`${id} is episodic`, DMC_TASKS.find((t) => t.id === id)?.episodic === true);
  // rows: short boards in full; long ones keep the top three, you and your neighbours
  const board = Array.from({ length: 12 }, (_, i) => ({ name: `R${i}`, value: 1000 - 80 * i }));
  check('rank: above everyone is #1', G.rankOf(board, 2000) === 1 && G.rankOf(board, -1) === 13);
  const rows = G.boardRows(board, 300, 'Me');
  check('long board keeps the top three and you', rows.slice(0, 3).map((r) => r.name).join() === 'R0,R1,R2' && rows.some((r) => r.you && r.name === 'Me'));
  const yi = rows.findIndex((r) => r.you);
  check('you sit between your neighbours', rows[yi - 1].value >= 300 && rows[yi + 1].value < 300 && rows.some((r) => r.gap));
  check('short board is shown whole', G.boardRows(board.slice(0, 5), 300).length === 6);
  // your best so far (a `mine` row) stays in view even when it's far from you
  const withMine = [...board, { name: 'Your best', value: 900 - 80 * 5 + 1, mine: true }].sort((a, b) => b.value - a.value);
  const low = G.boardRows(withMine, -1, 'Me');
  check('your best stays on a long board', low.some((r) => r.mine) && low.some((r) => r.you));
  // easy key maps: fewer keys, only real joints, no key used twice
  for (const t of DMC_TASKS.filter((x) => x.easy)) {
    const nu = t.controls.length;
    const cs = t.easy.controls;
    check(`${t.id}: easy has fewer keys`, cs.length < nu);
    check(`${t.id}: easy keys drive real joints`, cs.every((c) => [...Object.keys(c.on.pos), ...Object.keys(c.on.neg)].every((j) => +j >= 0 && +j < nu)));
    const codes = cs.flatMap((c) => [...c.neg, ...c.pos]);
    check(`${t.id}: easy keys are distinct`, new Set(codes).size === codes.length);
  }
}

// --- Train mode: every picture trick stays on the screen, and they all get a turn
{
  const { AUGMENTS, dealer } = await import('../src/game/augment.js');
  const { Rng } = await import('../src/core/rng.js');
  const rng = new Rng(5);
  const nums = (css) => (css.match(/-?[\d.]+(?=%|\))/g) ?? []).map(Number);
  for (const a of AUGMENTS) {
    let ok = true;
    for (let i = 0; i < 300; i++) {
      const l = a.look(rng);
      if (Object.keys(l).length !== 1) ok = false;
      if (a.id === 'crop' || a.id === 'translate') { // never past the picture's edge, or out of its frame
        const [x, y, z] = nums(l.transform), room = 50 * Math.abs(z - 1) + 0.01;
        if (!(Math.abs(x) <= room && Math.abs(y) <= room)) ok = false;
      }
      if (l.cut && !(l.cut.x >= 0 && l.cut.y >= 0 && l.cut.x + l.cut.w <= 1 && l.cut.y + l.cut.h <= 1 && l.cut.w < 0.3 && l.cut.h < 0.3)) ok = false;
      if (l.clip && !nums(l.clip).every((v) => v >= 0 && v <= 16)) ok = false;
    }
    check(`train: ${a.name} stays within its limits`, ok);
  }
  const deal = dealer(rng), seen = Array.from({ length: 10 * AUGMENTS.length }, () => deal().id);
  check('train: each trick once a round, never twice running', seen.every((id, i) => id !== seen[i - 1]) && Array.from({ length: 10 }, (_, k) => new Set(seen.slice(k * AUGMENTS.length, (k + 1) * AUGMENTS.length)).size).every((n) => n === AUGMENTS.length));
  const { default: car } = await OTHER_TASKS.find((t) => t.id === 'car-racing').load();
  const run = car.create(new Rng(1));
  const before = JSON.stringify(run.track);
  car.randomize(run, new Rng(2));
  check('train: new colours for the road, same road', run.paint.road.every((v) => v >= 0 && v <= 210) && /^rgb\(\d+,\d+,\d+\)$/.test(run.paint.grass) && JSON.stringify(run.track) === before);
}

// --- Memory Maze: the generator's mazes are sound, the board is the paper's
{
  const { MAZE_TASKS, MazeEnv, generateLayout, mazeBoard } = await import('../src/envs/maze/maze.js');
  const { Rng } = await import('../src/core/rng.js');
  check('All games has a maze of every size', G.MAZE_GOAL.length <= 40 && G.MAZE_SIZES.every((n) => MAZE_TASKS.some((t) => t.id === G.mazeId(n))));
  for (const task of MAZE_TASKS) {
    let sound = true;
    for (let seed = 1; seed <= 25; seed++) {
      const L = generateLayout(task, new Rng(seed));
      const open = (r, c) => L.entity[r]?.[c] !== undefined && !/[0-9*]/.test(L.entity[r][c]);
      const n = L.cells;
      // outer wall all round, every open cell reachable from a spawn, targets in distinct cells
      const border = L.entity.every((row, r) => row.every((ch, c) => (r > 0 && c > 0 && r < n - 1 && c < n - 1) || /[0-9]/.test(ch)));
      const seen = new Set();
      const stack = [L.spawns[0]];
      while (stack.length) {
        const [r, c] = stack.pop();
        const k = r * n + c;
        if (seen.has(k) || !open(r, c)) continue;
        seen.add(k);
        stack.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]);
      }
      const nOpen = L.entity.flat().filter((ch) => !/[0-9*]/.test(ch)).length;
      const distinct = new Set(L.targets.map(([r, c]) => r * n + c)).size === task.targets;
      if (!border || seen.size !== nOpen || L.targets.length !== task.targets || !distinct) sound = false;
    }
    check(`${task.id}: 25 mazes are walled in, connected, with ${task.targets} targets`, sound);
    const board = G.robotBoard(task.id, {});
    check(`${task.id}: board is the paper's, best first`, board[0].name.startsWith('Oracle') && board.some((b) => b.human && b.value === task.human) && board.every((b, i) => i === 0 || b.value <= board[i - 1].value));
    check(`${task.id}: random robot on the board`, board.some((b) => b.name === 'Random robot'));
  }
  // the six discrete actions: forward rolls (roll ctrl -1), left/right steer -1/+1
  const D = MazeEnv.discrete;
  check('maze actions: noop, forward, left, right, combos', [[0, 0], [1, 0], [0, -1], [0, 1], [1, -1], [1, 1]].map(D).map(String).join(' ') === '0,0 -1,0 0,-1 0,1 -1,-1 -1,1');
  check('maze actions: back does nothing, shift still moves', String(D([-1, 0])) === '0,0' && String(D([0.35, 0.35])) === '-1,1');
  check('mazeBoard without a random score has no random row', !mazeBoard(MAZE_TASKS[0]).some((b) => b.name === 'Random robot'));
}

console.log(fail ? `\n${fail} game check(s) failed` : '\nall game checks passed');
process.exit(fail ? 1 : 0);
