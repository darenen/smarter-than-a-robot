// DMC counterpart of sim_human.mjs: plays each show round's task with the
// trained SAC robot, but through a keyboard (each motor is a key pair that is
// up, held, or held with Shift) and with human reaction lag. If even this
// tireless player can't reach a round's target, the round is suspect.
// With --level easy|medium the same keys go through that control level
// (DmcEnv.setLevel): a person pressing what the robot would press.
//   node tools/sim_human_dmc.mjs [--delay 150] [--episodes 5] [--level hard] [task ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';
import { OBS } from '../src/envs/dmc/obs.js';
import { MlpPolicy } from '../src/game/policy.js';

globalThis.atob ??= (s) => Buffer.from(s, 'base64').toString('binary');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = Number(args[i + 1]);
  args.splice(i, 2);
  return v;
};
const li = args.indexOf('--level');
const level = li < 0 ? 'hard' : args.splice(li, 2)[1];
const delayMs = opt('--delay', 150);
const episodes = opt('--episodes', 5);
const only = args;

const mj = await loadMujoco();
const index = JSON.parse(fs.readFileSync(new URL('../public/policies/index.json', import.meta.url)));
const quant = (x) => (Math.abs(x) < 0.15 ? 0 : Math.abs(x) < 0.6 ? 0.35 * Math.sign(x) : Math.sign(x));

// Simple strategies a person would try first, for tasks whose robot is
// unreliable (pendulum's SAC either swings up or never does).
const HEURISTICS = {
  // push the way it is swinging until it only just makes it over the top,
  // then coast, so it crawls slowly through the upright zone each lap
  'pendulum-swingup': (p) => {
    const w = p.qvel('hinge'), up = p.xmat('pole', 'zz');
    const e = 0.5 * w * w + (9.81 / 0.5) * (up - 1); // 0 = just reaches the top
    return [e < 0.6 ? Math.sign(w) : 0];
  },
};

function run(env, seed, { quantize, delaySteps, careful, heuristic }) {
  env.reset(seed);
  const fn = OBS[env.task.id];
  const queue = [];
  while (!env.done) {
    let a = heuristic ? heuristic(env.p) : env.policy.act(fn(env.p));
    if (quantize) a = a.map(quant);
    if (careful) a = a.map((x) => 0.35 * Math.sign(x) * (Math.abs(x) > 0.15)); // always Shift
    queue.push(a);
    env.step(queue.length > delaySteps ? queue.shift() : a.map(() => 0));
  }
  return env.ret;
}

for (const id of Object.keys(index)) {
  if (only.length && !only.includes(id)) continue;
  const task = DMC_TASKS.find((t) => t.id === id);
  if (task.mapAction) continue; // inputs are synergies, not one key pair per motor
  const data = JSON.parse(fs.readFileSync(new URL(`../public/policies/${id}.json`, import.meta.url)));
  const ck = data.checkpoints.at(-1);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  env.policy = new MlpPolicy(ck);
  env.setLevel(level);
  if (level !== 'hard' && !env.assist) continue; // no easy/medium for this body
  const cols = [['robot', { delaySteps: 0 }], ['keys', { quantize: true, delaySteps: 0 }]];
  for (const sp of [1, 0.5]) {
    const delaySteps = Math.round((delayMs / 1000) * sp / env.controlDt);
    cols.push([`keys+lag@${sp}x`, { quantize: true, delaySteps }]);
    cols.push([`careful@${sp}x`, { quantize: true, delaySteps, careful: true }]);
    if (HEURISTICS[id]) cols.push([`heuristic+lag@${sp}x`, { delaySteps, heuristic: HEURISTICS[id] }]);
  }
  const out = cols.map(([name, v]) => {
    const rets = Array.from({ length: episodes }, (_, e) => run(env, 500 + e, v)).sort((a, b) => a - b);
    return `${name} ${rets[rets.length >> 1].toFixed(0)} (best ${rets.at(-1).toFixed(0)})`;
  });
  console.log(`${id.padEnd(18)} ${level === 'hard' ? '' : level + ' '}${ck.step / 1000}K  ${out.join(' | ')}`);
  p.dispose();
}
