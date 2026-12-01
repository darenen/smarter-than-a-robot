// Checks the Meta-World port against episodes recorded from the Python
// package (tools/export_models.py): reset state, observations, success step
// when replaying the recorded expert actions, and the JS expert policy.
//   node tools/test_mw.mjs [task-id ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { SawyerEnv } from '../src/envs/metaworld/sawyer.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';

const mj = await loadMujoco();
const root = new URL('../public/models/mw/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', root)));
const vectors = JSON.parse(fs.readFileSync(new URL('./testvectors/mw.json', import.meta.url)));
const only = process.argv.slice(2);

const maxAbs = (a, b) => a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0);
let failures = 0;

for (const task of MW_TASKS) {
  if (only.length && !only.includes(task.id)) continue;
  const cfg = manifest[task.id];
  const assets = {};
  for (const f of cfg.assets) assets[f] = new Uint8Array(fs.readFileSync(new URL('assets/' + f, root)));
  const xml = fs.readFileSync(new URL(cfg.xml, root), 'utf8');
  const p = Physics.fromXml(mj, xml, assets);
  const env = new SawyerEnv(p, task, cfg);
  const notes = [];
  let ok = true;

  for (const [e, rec] of vectors[task.id].entries()) {
    env.reset(rec.rand_vec);
    const qErr = maxAbs(Array.from(p.data.qpos), rec.qpos0);
    const tErr = maxAbs(env.targetPos, rec.target_pos);
    const oErr = maxAbs(env.obs.slice(0, 7), rec.obs0.slice(0, 7));
    const gErr = maxAbs(env.obs.slice(36), rec.obs0.slice(36));
    // 250 warm-up physics steps with contacts: allow WASM-vs-native noise.
    if (qErr > 1e-4 || tErr > 1e-5 || oErr > 1e-5 || gErr > 1e-5) {
      ok = false;
      notes.push(`ep${e} reset mismatch q=${qErr.toExponential(1)} target=${tErr.toExponential(1)} obs=${oErr.toExponential(1)} goal=${gErr.toExponential(1)}`);
    }

    // Replay recorded expert actions.
    let succ = null, firstObsErr = 0;
    for (let t = 0; t < rec.actions.length; t++) {
      const r = env.step(rec.actions[t]);
      firstObsErr = Math.max(firstObsErr, maxAbs(r.obs.slice(0, 7), rec.obs[t].slice(0, 7)));
      if (r.success && succ === null) { succ = t + 1; break; }
    }
    if (succ !== rec.success_step) {
      ok = false;
      notes.push(`ep${e} replay success step ${succ} != ${rec.success_step} (obs err ${firstObsErr.toExponential(1)})`);
    }

    // JS expert policy.
    env.reset(rec.rand_vec);
    let psucc = null, actErr = 0;
    for (let t = 0; t < 500; t++) {
      const a = env.expertAction();
      if (t < rec.actions.length) actErr = Math.max(actErr, maxAbs(a, rec.actions[t]));
      const r = env.step(a);
      if (r.success) { psucc = t + 1; break; }
    }
    if (psucc !== rec.success_step) {
      ok = false;
      notes.push(`ep${e} policy success ${psucc} != ${rec.success_step} (max action err ${actErr.toExponential(1)})`);
    } else if (actErr > 1e-4) {
      notes.push(`ep${e} policy actions drift ${actErr.toExponential(1)} (success step still matches)`);
    }
  }
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${task.id.padEnd(26)} ${notes.join(' | ')}`);
  p.dispose();
}
console.log(failures ? `${failures} FAILURES` : 'all Meta-World checks passed');
process.exit(failures ? 1 : 0);
