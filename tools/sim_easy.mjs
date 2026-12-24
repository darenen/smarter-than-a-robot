// Tunes the easy controls (task.easy): which joint angles each "leg" key asks
// for. A mapping is good when many simple rhythms work, not just one: a
// beginner taps keys at their own pace. Each candidate is played with a grid
// of rhythms (how fast you alternate, how long you hold, Shift or not, whether
// the other leg pushes back) and scored by the mean and by how many rhythms
// beat a bar (walking or running for real).
//   node tools/sim_easy.mjs <walker-walk|walker-run|cheetah-run|hopper-hop> [--tries 40]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const ti = args.indexOf('--tries');
const tries = ti < 0 ? 40 : Number(args.splice(ti, 2)[1]);
const id = args[0] ?? 'walker-walk';
const task = DMC_TASKS.find((t) => t.id === id);
const mj = await loadMujoco();
const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
const env = new DmcEnv(p, task);
const bar = { 'walker-walk': 400, 'walker-run': 250, 'cheetah-run': 200, 'hopper-hop': 30 }[id];

let s = 4242;
const r = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const lerp = (a, b) => a + (b - a) * r();
const ctl = (label, neg, pos, on) => ({ label, neg, pos, on });

// candidate easy specs, per domain
function candidate(first) {
  if (task.domain === 'walker') {
    const c = first ?? { hf: lerp(0.3, 1.5), kf: lerp(-1.5, 0), hb: lerp(-0.35, 0), kb: lerp(-0.6, 0) };
    const leg = (h, k) => ({ pos: { [h]: c.hf, [k]: c.kf }, neg: { [h]: c.hb, [k]: c.kb } });
    return { c, spec: { controls: [ctl('R', ['KeyA'], ['KeyQ'], leg(0, 1)), ctl('L', ['KeyJ'], ['KeyU'], leg(3, 4))] } };
  }
  if (task.domain === 'cheetah') {
    // cheetah joints: positive swings a limb back
    const c = first ?? { bt: [lerp(-0.52, 0), lerp(0, 1.05)], bs: [lerp(-0.87, 0.87), lerp(-0.87, 0.87)], bf: [lerp(-1.5, 0.87), lerp(-1.5, 0.87)],
      ft: [lerp(-0.99, 0), lerp(-0.3, 0)], fs: [lerp(-1.2, 0.87), lerp(-1.2, 0.87)], ff: [lerp(-0.49, 0.49), lerp(-0.49, 0.49)] };
    const leg = (t, sh, f, [a, b, d]) => ({ pos: { [t]: c[a][0], [sh]: c[b][0], [f]: c[d][0] }, neg: { [t]: c[a][1], [sh]: c[b][1], [f]: c[d][1] } });
    return { c, spec: { controls: [ctl('B', ['KeyA'], ['KeyQ'], leg(0, 1, 2, ['bt', 'bs', 'bf'])), ctl('F', ['KeyJ'], ['KeyU'], leg(3, 4, 5, ['ft', 'fs', 'ff']))] } };
  }
  // hopper: one leg (extend / crouch) and a lean
  const c = first ?? { hc: lerp(-1.5, 0), kc: lerp(0, 2), ac: lerp(-0.7, 0.7), he: lerp(-0.4, 0.17), ae: lerp(-0.7, 0.7), lf: lerp(0.1, 0.5) };
  return { c, spec: { controls: [
    ctl('Leg', ['KeyS'], ['KeyW'], { pos: { 1: c.he, 3: c.ae }, neg: { 1: c.hc, 2: c.kc, 3: c.ac } }),
    ctl('Lean', ['KeyA'], ['KeyQ'], { pos: { 0: c.lf }, neg: { 0: -c.lf } }),
  ] } };
}

// rhythm players: alternate the two legs (hopper: crouch then extend)
const grid = [];
const Ts = task.domain === 'cheetah' ? [0.1, 0.15, 0.2, 0.25, 0.3, 0.4] : task.domain === 'hopper' ? [0.3, 0.4, 0.5, 0.6, 0.8, 1.0] : [0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
for (const T of Ts) for (const d of [0.6, 1]) for (const sh of [0.35, 1]) for (const b of [0, 1]) grid.push({ T, d, sh, b });
const player = ({ T, d, sh, b }) => (t) => {
  if (task.domain === 'hopper') {
    const ph = (t % T) / T;
    return [ph < d * 0.5 ? -sh : sh * b, b ? 0.35 : 0];
  }
  const ph = (t % (2 * T)) / T;
  const leg = ph < 1 ? 0 : 1;
  const f = ph % 1;
  const u = [0, 0];
  if (f < d) u[leg] = sh;
  if (b) u[1 - leg] = -sh;
  return u;
};

function evaluate(spec) {
  task.easy = spec;
  env.setLevel('easy');
  const out = grid.map((g) => {
    env.reset(1);
    if (task.domain !== 'cheetah') { p.resetData(); p.forward(); }
    const pl = player(g);
    while (!env.done) env.step(pl(env.t * env.controlDt));
    return env.ret;
  });
  return { mean: out.reduce((a, b) => a + b, 0) / out.length, hits: out.filter((x) => x > bar).length, max: Math.max(...out), out };
}

const res = [];
for (let n = 0; n < tries; n++) {
  const { c, spec } = candidate();
  res.push({ c, ...evaluate(spec) });
}
res.sort((a, b) => b.hits - a.hits || b.mean - a.mean);
const fmt = (o) => JSON.stringify(o, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v));
console.log(`${id}: ${grid.length} rhythms per mapping, bar ${bar}`);
for (const x of res.slice(0, 5)) console.log(`hits ${String(x.hits).padStart(2)}/${grid.length} mean ${x.mean.toFixed(0).padStart(4)} max ${x.max.toFixed(0).padStart(4)} ${fmt(x.c)}`);
p.dispose();
