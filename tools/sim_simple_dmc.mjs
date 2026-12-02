// What can a person get on the DMC tasks that have no keyboard-playable robot
// (acrobot, hopper, humanoid)? Two kinds of simple human strategy, both with
// 150 ms reaction lag and keys that are off, held, or held with Shift:
//   * hold one fixed set of keys for the whole episode (best of every combo)
//   * acrobot only: "pump" rules that push the elbow with or against a swing
// Used to set game-show targets that are hard but not impossible.
//   node tools/sim_simple_dmc.mjs [--episodes 3] [task ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const i = args.indexOf('--episodes');
const episodes = i < 0 ? 3 : Number(args.splice(i, 2)[1]);
const only = args.length ? args : ['acrobot-swingup', 'hopper-stand', 'hopper-hop', 'humanoid-stand'];
const mj = await loadMujoco();

function run(env, seed, policy, lagS = 0.15) {
  env.reset(seed);
  const delay = Math.round(lagS / env.controlDt);
  const queue = [];
  while (!env.done) {
    queue.push(policy(env.p, env.t));
    env.step(queue.length > delay ? queue.shift() : new Array(env.nInputs).fill(0));
  }
  return env.ret;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

const PUMP = {
  'elbow with shoulder swing': (p) => [Math.sign(p.qvel('shoulder'))],
  'elbow against shoulder swing': (p) => [-Math.sign(p.qvel('shoulder'))],
  'elbow with elbow swing': (p) => [Math.sign(p.qvel('elbow'))],
  'elbow against elbow swing': (p) => [-Math.sign(p.qvel('elbow'))],
};

for (const id of only) {
  const task = DMC_TASKS.find((t) => t.id === id);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  const n = env.nInputs;
  const seeds = Array.from({ length: episodes }, (_, e) => 700 + e);
  const results = [];
  // every fixed combination of keys (-1, 0, +1 per input), held all episode
  const levels = [-1, 0, 1];
  for (let k = 0; k < levels.length ** n; k++) {
    const a = Array.from({ length: n }, (_, j) => levels[Math.floor(k / levels.length ** j) % levels.length]);
    const rets = seeds.map((s) => run(env, s, () => a));
    results.push([`hold [${a.join(',')}]`, median(rets), Math.max(...rets)]);
  }
  if (id === 'acrobot-swingup') {
    for (const [name, fn] of Object.entries(PUMP)) {
      const rets = seeds.map((s) => run(env, s, fn));
      results.push([name, median(rets), Math.max(...rets)]);
    }
  }
  results.sort((a, b) => b[1] - a[1]);
  console.log(`${id}: best of ${results.length} strategies (median / best over ${episodes} episodes)`);
  for (const [name, med, best] of results.slice(0, 4)) console.log(`   ${name.padEnd(30)} ${med.toFixed(0).padStart(4)} / ${best.toFixed(0)}`);
  p.dispose();
}
