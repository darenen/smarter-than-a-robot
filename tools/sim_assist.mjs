// Checks for assisted control (DmcEnv.setAssist):
//   * idle: no input at all, from the task's random start (median / max over
//     --seeds starts). Game-show targets for assisted play must beat the max,
//     or doing nothing could win.
//   * settled: fastest joint motion in the second half of idle episodes,
//     once the body has come to rest. Near 0 means the controller is stable.
//   * hold: start from the model's standing pose and press nothing: what a
//     body that is already up scores.
//   * endless idle: the best 1000-step stretch of a 20,000-step idle run, raw
//     and assisted. Targets for no-time-limit play must beat these too.
//   node tools/sim_assist.mjs [--seeds 30] [task ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const si = args.indexOf('--seeds');
const nSeeds = si < 0 ? 30 : Number(args.splice(si, 2)[1]);
const ids = args.length ? args : ['walker-stand', 'walker-walk', 'walker-run', 'hopper-stand', 'hopper-hop', 'cheetah-run', 'acrobot-swingup'];
const mj = await loadMujoco();

for (const id of ids) {
  const task = DMC_TASKS.find((t) => t.id === id);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  env.setAssist(true);
  if (!env.assist) console.log(`${id}: no assisted mode (idle/hold below are raw)`);
  const zero = new Array(env.nInputs).fill(0);
  const qs = () => env.joints().map((j) => p.data.qpos[j.q]);
  let settled = 0;
  const idle = [];
  for (let seed = 1; seed <= nSeeds; seed++) {
    env.reset(seed);
    while (!env.done) {
      const before = qs();
      env.step(zero);
      if (env.t > env.horizon / 2) settled = Math.max(settled, ...qs().map((q, i) => Math.abs(q - before[i]) / env.controlDt));
    }
    idle.push(env.ret);
  }
  idle.sort((a, b) => a - b);
  // already standing: model default pose, joints at neutral
  env.reset(1);
  p.resetData();
  p.forward();
  while (!env.done) env.step(zero);
  const hold = env.ret;
  // endless play (no time limit): best WINDOW-step stretch of a long idle run,
  // raw and assisted, since a long wait gives a lucky stretch more chances
  const endless = (assist) => Math.max(...[1, 2, 3].map((seed) => {
    env.setAssist(assist);
    env.setEndless(true, 20000);
    env.reset(seed);
    while (!env.done) env.step(zero);
    const best = env.score;
    env.setEndless(false);
    return best;
  }));
  const eRaw = endless(false);
  const eAssist = endless(true) * (env.canAssist ? 1 : NaN);
  env.setAssist(true);
  console.log(`${id.padEnd(16)} endless idle best stretch: raw ${eRaw.toFixed(0)}, assisted ${eAssist.toFixed(0)}`);
  console.log(`${id.padEnd(16)} idle median ${idle[idle.length >> 1].toFixed(0).padStart(4)} max ${idle.at(-1).toFixed(0).padStart(4)} | settled ${settled.toFixed(2)} rad/s | hold from standing ${hold.toFixed(0)}`);
  p.dispose();
}
