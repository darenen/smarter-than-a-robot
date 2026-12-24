// Judge, measured: robots and scripted people answer the same rounds as the
// browser game (src/play/judge.logic.js), and the table of pairs it draws from
// is made here too.
//   node tools/sim_judge.mjs [runs]    the board's numbers and the scripted players (about 15 minutes; seconds with a cache)
//   node tools/sim_judge.mjs --pool    play every pair of checkpoints from STARTS starts, keep the ones that
//                                      are visibly different, and write them into judge.logic.js
//   --cache <dir>                      keep the played clips there and reuse them
//   --only <task>                      just fill the cache for one task
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';
import { MlpPolicy } from '../src/game/policy.js';
import { JOBS, JudgeRun, LIMIT, POOL, ROUNDS, TOP_SCORE, evalScore, points, robot } from '../src/play/judge.logic.js';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const cacheDir = opt('--cache');
const only = opt('--only');
const makePool = args.includes('--pool');
const runs = Number(args.find((a) => /^\d+$/.test(a)) ?? 4000);

const file = (p) => new URL(`../${p}`, import.meta.url);
const policies = JSON.parse(fs.readFileSync(file('public/policies/index.json')));
const STARTS = 60; // starts tried for the pool: 1..60
const TRAIN = 100; // the learned judge practises on other starts: 1001..1100
const WAIT = 2; // the robot judges watch this long, then answer
const TICK = 0.1; // clips are kept in steps of this many seconds

// ---- playing the clips --------------------------------------------------------

/**
 * How well the job seems to be going to someone watching, 0 to 1. The reward
 * itself where it is smooth; where it only switches on at the goal (or also
 * grades things you can't see, like motor effort), a smooth version.
 */
const clip = (x) => Math.max(0, Math.min(1, x));
const gap = (p, a, b) => { const x = p.geomXpos(a), y = p.geomXpos(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const upright = (p) => (1 + p.data.xmat[2 * 9 + 8]) / 2; // body 2: the pole
const near = (p, a, b, scale) => clip(1 - (gap(p, a, b) - p.model.geom_size[3 * p.id('geom', b)]) / scale);
const hopperUp = (p) => clip((p.xipos('torso')[2] - p.xipos('foot')[2]) / 0.6);
const LOOK = {
  'cartpole-balance': upright,
  'cartpole-swingup': upright,
  'pendulum-swingup': (p) => (1 + p.xmat('pole', 'zz')) / 2,
  'point_mass-easy': (p) => near(p, 'pointmass', 'target', 0.2),
  'reacher-easy': (p) => near(p, 'finger', 'target', 0.15),
  'reacher-hard': (p) => near(p, 'finger', 'target', 0.15),
  'finger-spin': (p) => clip(-p.sensor('hinge_velocity')[0] / 18),
  'hopper-stand': hopperUp,
  'hopper-hop': (p) => hopperUp(p) * clip(p.sensor('torso_subtreelinvel')[0]),
};

const mj = await loadMujoco();

/**
 * Every robot on one task from each start: {step: {start: clip}}, where a clip is
 * {reward: [running mean every TICK], look: [mean in each TICK], f: [what the simple judges see in the first WAIT s]}.
 */
function playTask(id, starts, seconds) {
  const task = DMC_TASKS.find((t) => t.id === id);
  const data = JSON.parse(fs.readFileSync(file(`public/policies/${id}.json`)));
  const env = new DmcEnv(Physics.fromXml(mj, fs.readFileSync(file(`public/models/dmc/${task.domain}.xml`), 'utf8')), task);
  const p = env.p, nb = p.model.nbody, out = {};
  const look = LOOK[id] ?? (() => env.lastReward);
  const every = Math.round(TICK / env.controlDt), ticks = Math.round(seconds / TICK), wait = Math.round(WAIT / TICK);
  for (const ck of [null, ...data.checkpoints]) {
    const policy = ck && new MlpPolicy(ck);
    const byStart = (out[ck?.step ?? 0] = {});
    for (const start of starts) {
      const step = robot(env, policy, start);
      const reward = [], looks = [];
      let sum = 0;
      let last = Float64Array.from(p.data.xpos), v = new Float64Array(3 * nb), x0 = 0;
      for (let b = 1; b < nb; b++) x0 += last[3 * b];
      let moved = 0, jerked = 0, late = 0, high = 0;
      for (let t = 0; t < ticks; t++) {
        let l = 0;
        for (let i = 0; i < every; i++) { sum += step(); l += look(p); }
        reward.push(+(sum / ((t + 1) * every)).toFixed(4));
        looks.push(+(l / every).toFixed(3));
        if (t >= wait) continue;
        // what anyone can see: how far each part moved in this tick, and how abruptly
        const now = Float64Array.from(p.data.xpos), w = new Float64Array(3 * nb);
        let m = 0, j = 0, top = 0;
        for (let k = 3; k < 3 * nb; k++) { w[k] = now[k] - last[k]; m += Math.abs(w[k]); j += Math.abs(w[k] - v[k]); if (k % 3 === 2) top = Math.max(top, now[k]); }
        moved += m; jerked += j; if (t >= wait - 5) { late += m; high += top; }
        last = now; v = w;
      }
      let x1 = 0;
      for (let b = 1; b < nb; b++) x1 += last[3 * b];
      byStart[start] = { reward, look: looks, f: [moved, jerked, late, high, x1 - x0].map((x) => +(x / (nb - 1)).toFixed(4)) };
    }
  }
  p.dispose();
  return out;
}

function clips(id, starts, seconds, tag) {
  const path = cacheDir && `${cacheDir}/${tag}-${id}.json`;
  if (path && fs.existsSync(path)) return JSON.parse(fs.readFileSync(path));
  const out = playTask(id, starts, seconds);
  if (path) fs.writeFileSync(path, JSON.stringify(out));
  return out;
}
const range = (n, from) => Array.from({ length: n }, (_, i) => from + i);
const poolClips = (id) => clips(id, range(STARTS, 1), LIMIT, 'pool');
const trainClips = (id) => clips(id, range(TRAIN, 1001), WAIT, 'train');

if (only) {
  poolClips(only);
  trainClips(only);
  process.exit(0);
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const played = Object.fromEntries(Object.keys(JOBS).map((id) => [id, poolClips(id)]));

// ---- the pool of pairs --------------------------------------------------------

if (makePool) {
  // a pair counts if the longer-trained robot scores at least EVAL more (of
  // 1000) in its evaluation, and in the clip both its reward and its look are ahead:
  // by SEEN over the whole five seconds, by half that after three, and not behind after two.
  // How far its look is ahead decides how hard the round is
  const EVAL = 40, SEEN = 0.12, KEEP = 10;
  const pool = [[], [], [], []], count = [0, 0, 0, 0];
  for (const id of Object.keys(JOBS)) {
    const steps = Object.keys(played[id]).map(Number).sort((a, b) => a - b);
    for (const hi of steps) for (const lo of steps) {
      if (lo >= hi || evalScore(policies, id, hi) < evalScore(policies, id, lo) + EVAL) continue;
      const tiers = [[], [], [], []];
      for (let s = 1; s <= STARTS; s++) {
        const a = played[id][hi][s], b = played[id][lo][s];
        const looks = (sec) => mean(a.look.slice(0, sec / TICK)) - mean(b.look.slice(0, sec / TICK));
        const ahead = (sec) => Math.min(a.reward[sec / TICK - 1] - b.reward[sec / TICK - 1], looks(sec));
        if (ahead(LIMIT) < SEEN || ahead(3) < SEEN / 2 || ahead(2) < 0) continue;
        const g = looks(LIMIT);
        // the first rounds are always the untrained robot against the best one
        // and the last rounds always two trained ones that are close
        const tier = lo === 0 && hi === steps.at(-1) ? (g > 0.35 ? 0 : 1) : g > 0.5 ? 1 : g > 0.28 || lo === 0 ? 2 : 3;
        tiers[tier].push(s);
      }
      tiers.forEach((s, k) => { if (s.length >= 3) { pool[k].push([id, lo, hi, s.slice(0, KEEP)]); count[k] += Math.min(KEEP, s.length); } });
    }
  }
  pool.forEach((l, k) => console.log(`tier ${k}: ${l.length} pairs, ${count[k]} rounds, ${new Set(l.map((x) => x[0])).size} jobs\n${l.map(([t, lo, hi, s]) => `   ${t} ${lo} v ${hi} (${s.length})`).join('\n')}`));
  const text = `/* pool */\nexport const POOL = [\n${pool.map((l) => `  [\n${l.map(([t, lo, hi, s]) => `    ['${t}', ${lo}, ${hi}, [${s.join(', ')}]],`).join('\n')}\n  ],`).join('\n')}\n];\n/* /pool */`;
  const logic = file('src/play/judge.logic.js');
  fs.writeFileSync(logic, fs.readFileSync(logic, 'utf8').replace(/\/\* pool \*\/[\s\S]*\/\* \/pool \*\//, text));
  process.exit(0);
}

// ---- robots -------------------------------------------------------------------
// They watch the first WAIT seconds and then answer. A judge is (round, rng) -> [side, seconds].

const seen = (r, k) => played[r.task][r.steps[k]][r.start];
const coin = (rng) => (rng.random() < 0.5 ? 0 : 1);
/** Picks the side where `f` is higher. */
const higher = (f) => (r, rng) => { const d = f(seen(r, 0)) - f(seen(r, 1)); return [Math.abs(d) < 1e-9 ? coin(rng) : d > 0 ? 0 : 1, WAIT]; };

/**
 * A small learned judge: logistic regression on how the two robots' motion
 * differs (how much and how abruptly the parts move, how much at the end, how
 * high the body is, how far it got), with its own weights per job. It
 * practises on `n` pairs from starts the game never uses, told only which
 * robot trained longer.
 */
const practice = Object.fromEntries(Object.keys(JOBS).map((id) => [id, trainClips(id)]));
const NF = 5, tasks = Object.keys(JOBS);
const scale = Object.fromEntries(tasks.map((id) => {
  const all = Object.values(practice[id]).flatMap((s) => Object.values(s).map((c) => c.f));
  return [id, range(NF, 0).map((k) => { const m = mean(all.map((f) => f[k])); return Math.sqrt(mean(all.map((f) => (f[k] - m) ** 2))) || 1; })];
}));
const difference = (id, a, b) => a.f.map((x, k) => (x - b.f[k]) / scale[id][k]);
function train(n, seed) {
  const rng = new Rng(seed), data = [];
  while (data.length < n) {
    const id = tasks[Math.floor(rng.random() * tasks.length)], steps = Object.keys(practice[id]);
    const a = steps[Math.floor(rng.random() * steps.length)], b = steps[Math.floor(rng.random() * steps.length)];
    if (Math.abs(evalScore(policies, id, +a) - evalScore(policies, id, +b)) < 40) continue; // as in the game
    const start = 1001 + Math.floor(rng.random() * TRAIN);
    data.push({ id, x: difference(id, practice[id][a][start], practice[id][b][start]), y: +a > +b ? 1 : 0 });
  }
  // shared weights plus a correction per job, both kept small (L2), by gradient descent
  const all = new Float64Array(NF), per = Object.fromEntries(tasks.map((id) => [id, new Float64Array(NF)]));
  const say = (id, x) => x.reduce((s, v, k) => s + v * (all[k] + per[id][k]), 0);
  for (let it = 0; it < 400; it++) {
    const ga = new Float64Array(NF), gp = Object.fromEntries(tasks.map((id) => [id, new Float64Array(NF)]));
    for (const { id, x, y } of data) { const e = 1 / (1 + Math.exp(-say(id, x))) - y; x.forEach((v, k) => { ga[k] += e * v; gp[id][k] += e * v; }); }
    for (let k = 0; k < NF; k++) {
      all[k] -= (0.5 * ga[k]) / n + 0.0005 * all[k];
      for (const id of tasks) per[id][k] -= (4 * gp[id][k]) / n + 0.002 * per[id][k];
    }
  }
  return (r) => [say(r.task, difference(r.task, seen(r, 0), seen(r, 1))) > 0 ? 0 : 1, WAIT];
}
/** Several judges, each with its own practice pairs, taking turns: one lucky set doesn't decide the number. */
const several = (n, k) => { const js = range(k, 1).map((s) => train(n, 100 * n + s)); return (r, rng) => js[Math.floor(rng.random() * k)](r); };

// ---- people -------------------------------------------------------------------
// Someone who sees how well each robot is doing (LOOK) through noise, adds it up
// until sure enough, and answers a reaction time later: slow and unsure, or
// quick and sharp. These are guesses at people, used only to tune the scoring.
const person = ({ react, noise, sure }) => (r, rng) => {
  const a = seen(r, 0).look, b = seen(r, 1).look;
  let e = 0;
  for (let k = 0; k * TICK < LIMIT - react - 0.2; k++) {
    e += (a[k] - b[k]) * TICK + noise * Math.sqrt(TICK) * rng.randn();
    if (Math.abs(e) > sure) return [e > 0 ? 0 : 1, (k + 1) * TICK + react];
  }
  return [e > 0 ? 0 : 1, LIMIT - 0.2];
};

const ROBOTS = [
  ['Peeks at reward', higher((c) => c.reward[WAIT / TICK - 1])],
  ['Judge · 5K pairs', several(5000, 3)],
  ['Judge · 50 pairs', several(50, 20)],
  ['Picks the taller', higher((c) => c.f[3])],
  ['Picks the busier', higher((c) => c.f[0])],
  ['Random robot', (r, rng) => [coin(rng), WAIT]],
  ['(Picks the steadier one)', higher((c) => -c.f[1])], // worse than a coin, so not on the board
];
const PEOPLE = [
  ['does nothing', () => [null, LIMIT]],
  ['mashes: a random side at once', (r, rng) => [coin(rng), 0.1]],
  ['always the left one, at once', () => [0, 0.1]],
  ['beginner', person({ react: 0.3, noise: 0.4, sure: 0.45 })],
  ['practised', person({ react: 0.2, noise: 0.25, sure: 0.4 })],
];

function measure(judge) {
  const scores = [], byTier = [0, 0, 0, 0], n = [0, 0, 0, 0];
  let time = 0, right = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const run = new JudgeRun(seed), rng = new Rng(seed + 1e6);
    while (!run.over) {
      const { tier } = run.round, [side, t] = judge(run.round, rng), a = run.answer(side, t);
      n[tier]++; byTier[tier] += a.right; right += a.right; time += t;
    }
    scores.push(run.score);
  }
  const m = mean(scores), sorted = [...scores].sort((a, b) => a - b), q = (p) => sorted[Math.floor(p * (runs - 1))];
  return { m, sd: Math.sqrt(mean(scores.map((x) => (x - m) ** 2))), q10: q(0.1), q90: q(0.9), right: right / runs / ROUNDS, time: time / runs / ROUNDS, tiers: byTier.map((x, i) => x / n[i]) };
}

console.log(`${runs} runs each; top score ${TOP_SCORE}; ${POOL.flat().reduce((a, p) => a + p[3].length, 0)} different pairs of clips; robots answer after ${WAIT} s (${points(WAIT, 1)} points for a first right one)`);
console.log(`${''.padEnd(32)} score  ± sd   10%-90%   right  after   right by difficulty`);
for (const list of [ROBOTS, PEOPLE]) {
  for (const [name, judge] of list) {
    const r = measure(judge);
    console.log(`${name.padEnd(32)} ${r.m.toFixed(1).padStart(5)} ${r.sd.toFixed(0).padStart(5)}   ${`${r.q10}-${r.q90}`.padEnd(9)} ${(100 * r.right).toFixed(0).padStart(3)}%  ${r.time.toFixed(1)} s   ${r.tiers.map((x) => `${(100 * x).toFixed(0)}%`).join(' ')}`);
  }
  console.log('');
}
