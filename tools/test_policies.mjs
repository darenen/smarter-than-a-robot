// Runs each trained policy's final checkpoint in the JS port and compares
// the average return with the Python evaluation stored in the checkpoint.
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';
import { MlpPolicy } from '../src/game/policy.js';
globalThis.atob ??= (s) => Buffer.from(s, 'base64').toString('binary');
const mj = await loadMujoco();
const index = JSON.parse(fs.readFileSync(new URL('../public/policies/index.json', import.meta.url)));
const only = process.argv.slice(2);
for (const id of Object.keys(index)) {
  if (only.length && !only.includes(id)) continue;
  const task = DMC_TASKS.find((t) => t.id === id);
  const data = JSON.parse(fs.readFileSync(new URL(`../public/policies/${id}.json`, import.meta.url)));
  const ck = data.checkpoints.at(-1);
  const env = new DmcEnv(Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8')), task);
  env.policy = new MlpPolicy(ck);
  const rets = [];
  for (let ep = 0; ep < 3; ep++) {
    env.reset(100 + ep);
    while (!env.done) env.step(env.expertAction());
    rets.push(env.ret);
  }
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  console.log(`${id.padEnd(18)} ckpt ${ck.step / 1000}K  python ${ck.eval_return.toFixed(1).padStart(6)}  js ${m.toFixed(1).padStart(6)}`);
  env.p.dispose();
}
