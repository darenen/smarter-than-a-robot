// Checks the JS DMC observation port against dm_control (tools/train_sac.py vectors).
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { OBS } from '../src/envs/dmc/obs.js';
const mj = await loadMujoco();
let fail = 0;
for (const [id, fn] of Object.entries(OBS)) {
  const f = new URL(`./testvectors/obs-${id}.json`, import.meta.url);
  if (!fs.existsSync(f)) { console.log(`skip ${id} (no vectors yet)`); continue; }
  const task = DMC_TASKS.find((t) => t.id === id);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  let maxErr = 0;
  for (const s of JSON.parse(fs.readFileSync(f))) {
    p.resetData();
    if (s.mods.geom_pos_target) { const t = p.id('geom', 'target'); s.mods.geom_pos_target.forEach((v, k) => (p.model.geom_pos[t * 3 + k] = v)); p.model.geom_size[t * 3] = s.mods.geom_size_target0; }
    if (s.mods.site_pos_target) { const t = p.id('site', 'target'); s.mods.site_pos_target.forEach((v, k) => (p.model.site_pos[t * 3 + k] = v)); }
    if (id === 'finger-turn-easy') p.model.site_size[p.id('site', 'target') * 3] = 0.07; // set by Turn.initialize_episode
    s.qpos.forEach((v, i) => (p.data.qpos[i] = v)); s.qvel.forEach((v, i) => (p.data.qvel[i] = v)); s.act.forEach((v, i) => (p.data.act[i] = v));
    p.forward();
    const o = fn(p);
    if (o.length !== s.obs.length) { console.log(`FAIL ${id} length ${o.length} != ${s.obs.length} (${s.keys})`); fail++; maxErr = Infinity; break; }
    // Touch sensors are acceleration-stage: after dm_control's legacy step they
    // hold the previous step's contact forces, which a fresh mj_forward can't
    // reproduce from (qpos, qvel) alone. Skip them for hopper.
    const n = id.startsWith('hopper') ? o.length - 2 : o.length;
    for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(o[i] - s.obs[i]));
  }
  const ok = maxErr < 1e-4;
  if (!ok && maxErr !== Infinity) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id.padEnd(18)} maxErr=${maxErr.toExponential(2)}`);
  p.dispose();
}
process.exit(fail ? 1 : 0);
