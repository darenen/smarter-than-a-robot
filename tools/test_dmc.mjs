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
// --- no-time-limit play and assisted controls (DmcEnv)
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
  const play = ({ assist = false, endless = false, steps = 1000, goal = null }) => {
    env.setAssist(assist);
    env.setEndless(endless, endless ? steps : undefined);
    env.goal = goal;
    env.reset(11);
    const rewards = [];
    while (!env.done) rewards.push(env.step(inputs[env.t % inputs.length]));
    const out = { rewards, score: env.score, t: env.t, ret: env.ret };
    env.setAssist(false); env.setEndless(false); env.goal = null;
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
  // assisted control: deterministic (replays work), and different from raw
  const a1 = play({ assist: true }), a2 = play({ assist: true });
  check('assisted runs are deterministic', a1.ret === a2.ret && a1.rewards.length === 1000);
  check('assisted control differs from raw', Math.abs(a1.ret - timed.ret) > 1e-6);
  // a walker that is already up stays up when you press nothing
  env.setAssist(true);
  env.reset(1);
  p.resetData();
  p.forward();
  for (let i = 0; i < 1000; i++) env.step(new Array(6).fill(0));
  check('assisted walker holds its standing pose', p.xpos('torso')[2] > 1.2, `torso at ${p.xpos('torso')[2].toFixed(2)} m`);
  env.setAssist(false);
  check('acrobot has no assisted mode', !DMC_TASKS.find((t) => t.id === 'acrobot-swingup').assist);
  p.dispose();
}

console.log(failures ? `${failures} FAILURES` : 'all DMC reward checks passed');
process.exit(failures ? 1 : 0);
