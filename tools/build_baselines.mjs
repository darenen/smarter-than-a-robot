// Builds src/data/baselines.json from:
//  - tools/baselines/<method>/<task>.csv  (TD-MPC2 results release; mean over seeds)
//  - a random-policy rollout of every DMC task (computed here, 5 episodes)
//  - src/data/expert_stats.json (Meta-World scripted expert + random policy)
//   node tools/build_baselines.mjs
import fs from 'node:fs';
import loadMujoco from '@mujoco/mujoco';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import { Rng } from '../src/core/rng.js';

const here = (p) => new URL(p, import.meta.url);
const METHODS = ['tdmpc2', 'dreamerv3', 'sac', 'tdmpc'];

function loadCurve(method, file, isMw) {
  const path = here(`./baselines/${method}/${file}.csv`);
  if (!fs.existsSync(path)) return null;
  const rows = fs.readFileSync(path, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').map(Number));
  const byStep = new Map();
  for (const [step, val] of rows) {
    if (!byStep.has(step)) byStep.set(step, []);
    byStep.get(step).push(val);
  }
  return [...byStep.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([s, v]) => {
      const m = v.reduce((x, y) => x + y, 0) / v.length;
      return [s, isMw ? Math.round(m * 1000) / 1000 : Math.round(m * 10) / 10];
    });
}

const mj = await loadMujoco();
const out = { source: 'https://github.com/nicklashansen/tdmpc2/tree/main/results', tasks: {} };

for (const task of DMC_TASKS) {
  const curves = {};
  for (const m of METHODS) {
    const c = loadCurve(m, task.id, false);
    if (c) curves[m] = c;
  }
  // Random policy, measured with the JS port itself.
  const xml = fs.readFileSync(here(`../public/models/dmc/${task.domain}.xml`), 'utf8');
  const p = Physics.fromXml(mj, xml);
  const returns = [];
  const idleReturns = [];
  for (let ep = 0; ep < 5; ep++) {
    // "do nothing" (zero action) baseline
    const rngI = new Rng(2000 + ep);
    p.resetData();
    task.init(p, rngI);
    p.forward();
    let idle = 0;
    for (let t = 0; t < task.horizon; t++) {
      for (let i = 0; i < p.model.nu; i++) p.data.ctrl[i] = 0;
      p.stepLegacy(task.nSubSteps);
      idle += task.reward(p);
    }
    idleReturns.push(idle);
    const rng = new Rng(1000 + ep);
    p.resetData();
    task.init(p, rng);
    p.forward();
    let ret = 0;
    for (let t = 0; t < task.horizon; t++) {
      for (let i = 0; i < p.model.nu; i++) p.data.ctrl[i] = rng.uniform(-1, 1);
      p.stepLegacy(task.nSubSteps);
      ret += task.reward(p);
    }
    returns.push(ret);
  }
  p.dispose();
  const random = Math.round((returns.reduce((a, b) => a + b, 0) / returns.length) * 10) / 10;
  const idle = Math.round((idleReturns.reduce((a, b) => a + b, 0) / idleReturns.length) * 10) / 10;
  const idleMax = Math.round(Math.max(...idleReturns) * 10) / 10;
  out.tasks[task.id] = { suite: 'dmc', random, idle, idleMax, curves };
  console.log(`${task.id.padEnd(20)} random=${random.toFixed(1).padStart(6)} idle=${idle.toFixed(1).padStart(6)} idleMax=${idleMax.toFixed(1).padStart(6)}`);
}

const expert = JSON.parse(fs.readFileSync(here('../src/data/expert_stats.json'), 'utf8'));
for (const task of MW_TASKS) {
  const file = 'mw-' + task.id.replace(/-v3$/, '');
  const curves = {};
  for (const m of METHODS) {
    const c = loadCurve(m, file, true);
    if (c) curves[m] = c;
  }
  const e = expert[task.id];
  out.tasks[task.id] = {
    suite: 'metaworld',
    random: e.random_success_rate,
    expert: {
      successRate: e.expert_success_rate,
      medianSteps: e.expert_median_steps,
      bestSteps: e.expert_best_steps,
    },
    curves,
  };
  console.log(`${task.id.padEnd(26)} expert median=${e.expert_median_steps} methods=${Object.keys(curves).join(',')}`);
}

fs.writeFileSync(here('../src/data/baselines.json'), JSON.stringify(out));
console.log('wrote src/data/baselines.json', (fs.statSync(here('../src/data/baselines.json')).size / 1024).toFixed(0), 'KB');
