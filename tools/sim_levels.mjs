// How far can a simple player get at each control level? One "intent" player
// (target joint angles for a gait, a hop or a get-up move) is played through
// each level's keys with 150 ms reaction lag, changing keys at most every
// 50 ms, keys off / held / held with Shift. Its intent parameters are searched
// at random: the best is a patient, practised player, the median a beginner.
// Used to compare the levels and set game-show targets for easy and medium.
// (Hard has its own estimate: tools/sim_human_dmc.mjs.)
//   node tools/sim_levels.mjs [--tries 100] [--levels easy,medium] [task ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i < 0 ? def : args.splice(i, 2)[1];
};
const nTry = Number(opt('--tries', 100));
const levels = opt('--levels', 'medium,easy').split(',');
const ids = args.length ? args : DMC_TASKS.filter((t) => t.assist).map((t) => t.id);
const mj = await loadMujoco();
const LAG = 0.15, DECIDE = 0.05;
const KEYS = [-1, -0.35, 0, 0.35, 1];
const nearestKey = (x) => KEYS.reduce((b, k) => (Math.abs(k - x) < Math.abs(b - x) ? k : b), 0);

for (const id of ids) {
  const task = DMC_TASKS.find((t) => t.id === id);
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
  const env = new DmcEnv(p, task);
  const nu = p.model.nu;
  const js = env.joints();
  const stand = id.endsWith('-stand');
  const hop = id === 'hopper-hop';
  // two legs that take turns (walker: right/left, cheetah: back/front)
  const legs = [[0, 1, 2], [3, 4, 5]];
  const feet = task.domain === 'walker' ? ['right_foot', 'left_foot'] : task.domain === 'cheetah' ? ['bfoot', 'ffoot'] : ['foot'];
  const footIds = feet.map((g) => p.id('geom', g));
  const footDown = (k) => p.data.geom_xpos[footIds[k] * 3 + 2] < 0.12;

  // the key level whose angle is nearest what the player wants
  const keysFor = (desired) => desired.map((d, i) => {
    const j = js[i];
    const x = d >= j.neutral ? (d - j.neutral) / (j.hi - j.neutral || 1) : (d - j.neutral) / (j.neutral - j.lo || 1);
    return nearestKey(Math.max(-1, Math.min(1, x)));
  });

  // swing one leg forward (knee bent for part of the swing), push the other back; swap on a timer or when the foot lands
  const gait = (par) => {
    let leg = 0, since = 0;
    return (dt) => {
      since += dt;
      if (since > par.T || (par.land && since > par.T * 0.5 && footDown(leg))) { leg = 1 - leg; since = 0; }
      const d = new Array(nu).fill(0);
      const [sw, st] = [legs[leg], legs[1 - leg]];
      d[sw[0]] = par.hs; d[sw[1]] = since < par.kf * par.T ? par.ks : 0; d[sw[2]] = par.a;
      d[st[0]] = par.hb; d[st[1]] = par.kst; d[st[2]] = -par.a;
      return d;
    };
  };
  // hopper: crouch, then extend, on a fixed beat, waist held
  const hopper = (par) => {
    let t = 0;
    return (dt) => {
      t += dt;
      const crouch = (t % par.T) / par.T < par.f;
      return [par.w, crouch ? par.hc : par.he, crouch ? par.kc : 0.09, crouch ? par.ac : par.ae];
    };
  };
  // get up: hold one tucked pose for t1 seconds, then let go
  const getup = (par) => {
    let t = 0;
    return (dt) => {
      t += dt;
      const d = new Array(nu).fill(0);
      if (t < par.t1) {
        if (task.domain === 'walker') { d[0] = d[3] = par.h1; d[1] = d[4] = par.k1; d[2] = d[5] = par.a1; } else { d[0] = par.w1; d[1] = par.h1; d[2] = par.k1; d[3] = par.a1; }
      }
      return d;
    };
  };
  let s = 99;
  const r = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const sample = () => {
    if (stand) return task.domain === 'walker' ? { t1: r() * 3, h1: r() * 1.7, k1: -r() * 2.5, a1: (r() - 0.5) * 1.5 } : { t1: r() * 3, w1: r() - 0.5, h1: -r() * 2.5, k1: r() * 2.5, a1: (r() - 0.5) * 1.5 };
    if (hop) return { T: 0.3 + r() * 0.9, f: r(), w: r() - 0.5, hc: -r() * 1.5, he: -r() * 0.5, kc: r() * 2, ac: (r() - 0.5) * 1.5, ae: (r() - 0.5) * 1.5 };
    if (task.domain === 'cheetah') return { T: 0.1 + r() * 0.5, hs: (r() - 0.3) * 1.4, hb: (r() - 0.6) * 1.4, ks: (r() - 0.5) * 1.6, kf: r(), a: (r() - 0.5) * 1.2, kst: (r() - 0.5) * 1.2, land: r() < 0.5 };
    return { T: 0.2 + r() * 0.6, hs: r() * 1.2, hb: -r() * 0.35, ks: -r() * 1.5, kf: r(), a: (r() - 0.5) * 0.8, kst: -r() * 0.5, land: r() < 0.5 };
  };
  const pars = Array.from({ length: nTry }, sample);
  // walking and hopping start from standing (getting up is a separate skill);
  // stand tasks and the cheetah start from the task's random pose
  const fromStanding = !stand && task.domain !== 'cheetah';
  const seeds = stand ? [1, 2, 3, 4, 5] : [1, 2];

  const episode = (intent, seed) => {
    env.reset(seed);
    if (fromStanding) { p.resetData(); p.forward(); }
    const dt = env.controlDt;
    const lagN = Math.round(LAG / dt), decN = Math.max(1, Math.round(DECIDE / dt));
    let keys = new Array(nu).fill(0);
    const queue = [];
    while (!env.done) {
      if (env.t % decN === 0) queue.push(keysFor(intent(dt * decN)));
      if (queue.length > Math.ceil(lagN / decN)) keys = queue.shift();
      env.step(keys);
    }
    return env.ret;
  };

  for (const level of levels) {
    env.setLevel(level);
    const scores = [];
    let best = null;
    for (const par of pars) {
      const make = stand ? getup : hop ? hopper : gait;
      const rs = seeds.map((sd) => episode(make(par), sd)).sort((a, b) => a - b);
      const m = rs[rs.length >> 1]; // median over starts
      scores.push(m);
      if (!best || m > best.m) best = { m, par };
    }
    scores.sort((a, b) => b - a);
    const top = scores.slice(0, Math.max(1, Math.ceil(scores.length / 10)));
    const f = (x) => x.toFixed(0).padStart(4);
    console.log(`${id.padEnd(14)} ${level.padEnd(6)} best ${f(best.m)} | top 10% ${f(top.reduce((a, b) => a + b, 0) / top.length)} | median ${f(scores[scores.length >> 1])} | ${JSON.stringify(Object.fromEntries(Object.entries(best.par).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v])))}`);
  }
  p.dispose();
}
