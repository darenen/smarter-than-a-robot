// Writes public/policies/index.json: { taskId: [{step, eval_return}] }.
// eval_return is the mean over 10 episodes, measured with the JS port itself
// (the same code the site runs), not the short eval logged during training.
import fs from 'node:fs';
import loadMujoco from '@mujoco/mujoco';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';
import { MlpPolicy } from '../src/game/policy.js';

globalThis.atob ??= (s) => Buffer.from(s, 'base64').toString('binary');
const EPISODES = 10;
const mj = await loadMujoco();
const dir = new URL('../public/policies/', import.meta.url);
const index = {};
for (const f of fs.readdirSync(dir).sort()) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  const d = JSON.parse(fs.readFileSync(new URL(f, dir)));
  const task = DMC_TASKS.find((t) => t.id === d.task);
  if (!task || !d.checkpoints?.length) continue;
  const env = new DmcEnv(Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8')), task);
  index[d.task] = d.checkpoints.map((c) => {
    env.policy = new MlpPolicy(c);
    let sum = 0;
    for (let ep = 0; ep < EPISODES; ep++) {
      env.reset(9000 + ep);
      while (!env.done) env.step(env.expertAction());
      sum += env.ret;
    }
    return { step: c.step, eval_return: Math.round((sum / EPISODES) * 10) / 10 };
  });
  env.p.dispose();
  console.log(`${d.task}: ${index[d.task].map((c) => `${c.step / 1000}K=${c.eval_return}`).join(' ')}`);
}
fs.writeFileSync(new URL('index.json', dir), JSON.stringify(index, null, 1));
