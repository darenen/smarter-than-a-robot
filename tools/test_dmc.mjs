// Replays reference rollouts recorded from dm_control (tools/export_models.py)
// through the JS port and checks that every per-step reward matches.
//   node tools/test_dmc.mjs
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { Rng } from '../src/core/rng.js';
import { DmcEnv, WINDOW } from '../src/envs/dmc/DmcEnv.js';

const mj = await loadMujoco();
const vectors = JSON.parse(fs.readFileSync(new URL('./testvectors/dmc.json', import.meta.url)));

const ALIAS = {
  'ball_in_cup-catch': 'cup-catch',
  'finger-turn_easy': 'finger-turn-easy',
  'point_mass-easy': 'point_mass-easy',
};

let failures = 0;
for (const [key, vec] of Object.entries(vectors)) {
  const id = ALIAS[key] ?? key;
  const task = DMC_TASKS.find((t) => t.id === id);
  if (!task) { console.log(`skip ${key}`); continue; }
  const xml = fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8');
  const p = Physics.fromXml(mj, xml);

  // Check our init() runs (randomization) without throwing, then overwrite
  // with the reference initial state.
  p.resetData();
  task.init(p, new Rng(123));
  p.resetData();

  const mm = vec.model_mods;
  if (mm.geom_size_target0 !== undefined) {
    const tid = p.id('geom', 'target');
    p.model.geom_size[tid * 3] = mm.geom_size_target0;
    for (let k = 0; k < 3; k++) p.model.geom_pos[tid * 3 + k] = mm.geom_pos_target[k];
  }
  if (mm.site_pos_target !== undefined) {
    const sid = p.id('site', 'target');
    for (let k = 0; k < 3; k++) p.model.site_pos[sid * 3 + k] = mm.site_pos_target[k];
    p.model.site_size[sid * 3] = mm.site_size_target0;
    p.model.dof_damping[p.dofAdr('hinge')] = mm.dof_damping_hinge;
  }
  vec.init.qpos.forEach((v, i) => (p.data.qpos[i] = v));
  vec.init.qvel.forEach((v, i) => (p.data.qvel[i] = v));
  vec.init.act.forEach((v, i) => (p.data.act[i] = v));
  p.data.time = vec.init.time;
  p.forward();

  if (task.nSubSteps !== vec.n_sub_steps) {
    console.log(`FAIL ${key}: nSubSteps ${task.nSubSteps} != ${vec.n_sub_steps}`);
    failures++;
  }
  let maxErr = 0, firstBad = -1, retJs = 0, retPy = 0;
  for (let t = 0; t < vec.actions.length; t++) {
    const a = vec.actions[t];
    for (let i = 0; i < a.length; i++) p.data.ctrl[i] = a[i];
    p.stepLegacy(task.nSubSteps);
    const r = task.reward(p);
    retJs += r; retPy += vec.rewards[t];
    const err = Math.abs(r - vec.rewards[t]);
    if (err > maxErr) maxErr = err;
    if (err > 1e-5 && firstBad < 0) firstBad = t;
  }
  // WASM and native libm differ in the last bits; contact-rich systems
  // amplify that chaotically. Require bit-level agreement early on and close
  // returns overall.
  const exact = maxErr < 1e-5;
  const drift = !exact && firstBad >= 5 && Math.abs(retJs - retPy) <= Math.max(5, 0.05 * Math.abs(retPy));
  const ok = exact || drift;
  if (!ok) failures++;
  console.log(`${exact ? 'ok  ' : drift ? 'ok~ ' : 'FAIL'} ${key.padEnd(22)} maxErr=${maxErr.toExponential(2)} firstBad=${firstBad} return js=${retJs.toFixed(3)} py=${retPy.toFixed(3)}`);

  // Smoke test a full randomized episode.
  p.resetData();
  task.init(p, new Rng(7));
  p.forward();
  for (let t = 0; t < 50; t++) { p.stepLegacy(task.nSubSteps); task.reward(p); }
  p.dispose();
}
// --- no-time-limit play and control levels (DmcEnv)
{
  const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
    if (!ok) failures++;
  };
  const task = DMC_TASKS.find((t) => t.id === 'walker-walk');
  const p = Physics.fromXml(mj, fs.readFileSync(new URL('../public/models/dmc/walker.xml', import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  const rng = new Rng(5);
  const inputs = Array.from({ length: 3000 }, () => Array.from({ length: 6 }, () => [-1, 0, 1][Math.floor(rng.uniform(0, 3))]));
  const play = ({ level = 'hard', endless = false, steps = 1000, goal = null }) => {
    env.setLevel(level);
    env.setEndless(endless, endless ? steps : undefined);
    env.goal = goal;
    env.reset(11);
    const rewards = [];
    while (!env.done) rewards.push(env.step(inputs[env.t % inputs.length]));
    const out = { rewards, score: env.score, t: env.t, ret: env.ret };
    env.setLevel('hard'); env.setEndless(false); env.goal = null;
    return out;
  };
  // endless: score = best WINDOW-step stretch
  const long = play({ endless: true, steps: 3000 });
  let best = 0;
  for (let i = 0; i < long.rewards.length; i++) {
    const s = long.rewards.slice(Math.max(0, i - WINDOW + 1), i + 1).reduce((a, b) => a + b, 0);
    best = Math.max(best, s);
  }
  check('endless score is the best 1000-step stretch', Math.abs(long.score - best) < 1e-6, `${long.score} vs ${best}`);
  check('endless runs past 1000 steps', long.t === 3000);
  // the same inputs without endless give the normal return over the first 1000 steps
  const timed = play({});
  check('timed play still ends at 1000 steps', timed.t === 1000 && Math.abs(timed.score - long.rewards.slice(0, 1000).reduce((a, b) => a + b, 0)) < 1e-6);
  // goal: the run ends on the step the best stretch passes it
  const goal = long.score / 2;
  const g = play({ endless: true, steps: 3000, goal });
  check('endless run stops once it beats the goal', g.score > goal && g.t < 3000 && play({ endless: true, steps: g.t - 1 }).score <= goal);
  // easy and medium: deterministic (replays work), and unlike each other and hard
  const m1 = play({ level: 'medium' }), m2 = play({ level: 'medium' });
  const e1 = play({ level: 'easy' }), e2 = play({ level: 'easy' });
  check('medium and easy runs are deterministic', m1.ret === m2.ret && e1.ret === e2.ret && m1.rewards.length === 1000);
  check('hard, medium and easy all play differently', new Set([timed.ret, m1.ret, e1.ret]).size === 3);
  // from the standing pose, with keys given per step
  const fromStanding = (level, keysAt, steps, kick = 0) => {
    env.setLevel(level);
    env.reset(1);
    p.resetData();
    p.data.qvel[p.dofAdr('rooty')] = kick;
    p.forward();
    for (let i = 0; i < steps; i++) env.step(keysAt(i));
  };
  const knee = () => p.qpos('right_knee');
  // a held key swings its joint toward that end of its range, Shift about a
  // third of the way; let go and it springs back straight
  fromStanding('medium', () => [0, -1, 0, 0, 0, 0], 100);
  const bent = knee();
  check('medium: holding a key swings the joint (right knee bends)', bent < -2, `knee at ${bent.toFixed(2)} rad`);
  fromStanding('medium', () => [0, -0.35, 0, 0, 0, 0], 100);
  const part = knee();
  check('medium: Shift swings it about a third of the way', part < -0.6 && part > -1.2, `knee at ${part.toFixed(2)} rad`);
  fromStanding('medium', (i) => [0, i < 100 ? -1 : 0, 0, 0, 0, 0], 200);
  check('medium: letting go springs it back straight', knee() > -0.2, `knee at ${knee().toFixed(2)} rad`);
  // a walker that is already up stays up when you press nothing
  for (const level of ['medium', 'easy']) {
    fromStanding(level, () => new Array(6).fill(0), 1000);
    check(`${level}: a standing walker stays up`, p.xpos('torso')[2] > 1.2, `torso at ${p.xpos('torso')[2].toFixed(2)} m`);
  }
  // easy's balance: a tip that topples it on medium, it recovers from on easy
  fromStanding('medium', () => new Array(6).fill(0), 1000, -1);
  const tippedMedium = p.xpos('torso')[2];
  fromStanding('easy', () => new Array(6).fill(0), 1000, -1);
  check('easy: rights itself after a tip that topples it on medium', tippedMedium < 1 && p.xpos('torso')[2] > 1.2, `torso at ${tippedMedium.toFixed(2)} m (medium) vs ${p.xpos('torso')[2].toFixed(2)} m (easy)`);
  // ... but a walker lying on the ground keeps still instead of flailing
  // (seed 2 starts it tipped past 80 degrees, so it lands on its side)
  env.setLevel('easy');
  env.reset(2);
  let flail = 0;
  for (let i = 0; i < 1000; i++) {
    const before = env.joints().map((j) => p.data.qpos[j.q]);
    env.step(new Array(6).fill(0));
    if (i >= 800) flail = Math.max(flail, ...env.joints().map((j, k) => Math.abs(p.data.qpos[j.q] - before[k]) / env.controlDt));
  }
  check('easy: a fallen walker lies still', p.xpos('torso')[2] < 0.6 && flail < 0.5, `torso at ${p.xpos('torso')[2].toFixed(2)} m, joints up to ${flail.toFixed(2)} rad/s`);
  // easy's own key map: two key pairs, a whole leg each
  env.setLevel('easy');
  check('easy walker has 2 inputs (hard has 6)', env.nInputs === 2 && env.controls.length === 2);
  fromStanding('easy', () => [1, 0], 20);
  const q = (n) => p.qpos(n);
  check('easy: Q swings the right leg forward', q('right_hip') > 0.25 && Math.abs(q('left_hip')) < 0.2, `hips ${q('right_hip').toFixed(2)} / ${q('left_hip').toFixed(2)}`);
  env.setLevel('hard');
  check('hard walker has 6 inputs again', env.nInputs === 6);
  check('acrobot has only hard controls', !DMC_TASKS.find((t) => t.id === 'acrobot-swingup').assist);
  p.dispose();
}

// Get up on Easy: pumping the legs gets the walker up, holding a key doesn't
{
  const task = DMC_TASKS.find((t) => t.id === 'walker-stand');
  const p = Physics.fromXml(mj, fs.readFileSync(new URL('../public/models/dmc/walker.xml', import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  env.setLevel('easy');
  env.setEndless(true, 600);
  const ups = (keys) => [31, 62, 93, 124, 155, 186].filter((seed) => {
    env.reset(seed);
    while (!env.done) env.step(keys(env.t * env.controlDt));
    return p.xpos('torso')[2] > 1.1;
  }).length;
  const none = ups(() => [0, 0]), held = ups(() => [1, 0]), pump = ups((t) => (Math.floor(t / 0.5) % 2 ? [-1, 0] : [0, -1]));
  const ok = pump >= 4 && pump > held + 1 && pump > none + 1;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} Get up on easy: pumping beats holding a key or nothing (stood up in ${pump} of 6 pumping, ${held} holding, ${none} doing nothing)`);
  p.dispose();
}

console.log(failures ? `${failures} FAILURES` : 'all DMC reward checks passed');
process.exit(failures ? 1 : 0);
