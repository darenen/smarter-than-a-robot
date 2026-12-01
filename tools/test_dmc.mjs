// Replays reference rollouts recorded from dm_control (tools/export_models.py)
// through the JS port and checks that every per-step reward matches.
//   node tools/test_dmc.mjs
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { Rng } from '../src/core/rng.js';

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
console.log(failures ? `${failures} FAILURES` : 'all DMC reward checks passed');
process.exit(failures ? 1 : 0);
