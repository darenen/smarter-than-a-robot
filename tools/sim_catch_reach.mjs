// Can a person win the short DMC games? Simple players with human reaction
// lag (what they see is `lag` seconds old) and keys that are off, held, or
// held with Shift, each playing the benchmark's 1,000-step episode:
//   cup-catch         keep the cup under the ball; yank it up while it hangs
//   reacher-easy      steer each joint toward the angles that put the tip on the target
//   cartpole-balance  push the cart against the pole's lean (left out of the
//                     home screen: below the random robot at real time)
// Scores are means over seeds; compare with the robots on robotBoard().
//   node tools/sim_catch_reach.mjs [--episodes 8]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const ei = args.indexOf('--episodes');
const episodes = ei < 0 ? 8 : Number(args[ei + 1]);
const mj = await loadMujoco();
const KEYS = [-1, -0.35, 0, 0.35, 1];
const key = (x) => KEYS.reduce((b, k) => (Math.abs(k - x) < Math.abs(b - x) ? k : b), 0);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const envFor = (id) => {
  const task = DMC_TASKS.find((t) => t.id === id);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  return new DmcEnv(p, task);
};

/** Mean return of `player` ({see(p), act(seen)}) with reaction lag in wall-clock seconds at game speed `speed`. */
function play(env, player, lag, speed) {
  let sum = 0;
  for (let ep = 0; ep < episodes; ep++) {
    env.reset(100 + ep);
    const delay = Math.round((lag * speed) / env.controlDt);
    const seen = [];
    while (!env.done) {
      seen.push(player.see(env.p));
      env.step(player.act(seen[Math.max(0, seen.length - 1 - delay)]));
    }
    sum += env.ret;
  }
  return sum / episodes;
}

const players = {
  'cup-catch': (kp) => ({
    see: (p) => { const c = p.xpos('cup'), b = p.xpos('ball'); return { dx: b[0] - c[0], dz: b[2] - c[2] }; },
    act: (o) => [key(kp * o.dx), o.dz < -0.15 ? 1 : o.dz > 0.05 ? 0.35 : -0.35],
    gains: [6, 10],
  }),
  'reacher-easy': (kp, kd, tol) => ({
    see: (p) => {
      const tg = p.geomXpos('target'), base = p.xpos('arm');
      const x = tg[0] - base[0], y = tg[1] - base[1], L = 0.12;
      const d = Math.min(2 * L - 1e-3, Math.hypot(x, y));
      const q2 = Math.acos(Math.max(-1, Math.min(1, (d * d - 2 * L * L) / (2 * L * L))));
      const q1 = Math.atan2(y, x) - Math.atan2(L * Math.sin(q2), L + L * Math.cos(q2));
      return { e1: wrap(q1 - p.qpos('shoulder')), e2: wrap(q2 - p.qpos('wrist')), w1: p.qvel('shoulder'), w2: p.qvel('wrist') };
    },
    act: (o) => [o.e1, o.e2].map((e, i) => key((Math.abs(e) < tol ? 0 : kp * e) - kd * [o.w1, o.w2][i])),
  }),
  'cartpole-balance': (kth, kw, kx, kv) => ({
    see: (p) => ({ th: p.qpos('hinge_1'), w: p.qvel('hinge_1'), x: p.qpos('slider'), v: p.qvel('slider') }),
    act: (o) => [key(kth * o.th + kw * o.w + kx * o.x + kv * o.v)],
  }),
};
const GAINS = {
  'cup-catch': [[6], [10]],
  'reacher-easy': [[1, 0.2, 0.1], [2, 0.3, 0.05], [4, 0.5, 0.05]],
  'cartpole-balance': [[3, 0.6, 0.3, 0.5], [4, 1, 0.2, 0.4], [8, 1.5, 0.3, 0.6]],
};
for (const id of Object.keys(players)) {
  const env = envFor(id);
  for (const speed of [1, 0.5]) {
    for (const lag of [0.15, 0.25]) {
      // the best of a few gain settings: a practised player
      const best = Math.max(...GAINS[id].map((g) => play(env, players[id](...g), lag, speed)));
      console.log(`${id.padEnd(17)} speed ${speed}×  lag ${lag * 1000} ms  best mean ${Math.round(best)}`);
    }
  }
}
