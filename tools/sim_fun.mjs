// How a home-screen game feels to a beginner, as the game plays it: endless,
// best 1,000 steps in a row, respawn after falls on easy and medium. Players:
// doing nothing, a grid of simple two-leg rhythms (tools/sim_easy.mjs), and
// random key mashing. Prints score spread and falls per minute.
//   node tools/sim_fun.mjs walker-walk [--level easy] [--secs 60] [--bal 1] [--steady kp] [--lift torque]
//   node tools/sim_fun.mjs walker-walk --search 12 --seed 1   (tune easy balance)
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const level = opt('level', 'easy');
const secs = Number(opt('secs', 60));
const bal = Number(opt('bal', 1));
const steady = opt('steady', null);
const lift = Number(opt('lift', -1));
const id = args[0] ?? 'walker-walk';
const task = DMC_TASKS.find((t) => t.id === id);
if (steady !== null) task.easy = { ...task.easy, steady: { kp: Number(steady), kd: Number(steady) / 10 } };
if (lift >= 0) task.easy = { ...task.easy, steady: { ...task.easy.steady, lift } };
if (bal !== 1 && task.balance) {
  task.balance = { ...task.balance, gains: Object.fromEntries(Object.entries(task.balance.gains).map(([j, g]) => [j, g.map((x) => x * bal)])) };
}
const mj = await loadMujoco();
const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
const env = new DmcEnv(p, task);
env.setLevel(level);
env.setEndless(true, Math.round(secs / env.controlDt));
const n = env.nInputs;

let s = 99;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);

// two-input rhythms (easy legs), or per-joint pairs on medium/hard: alternate
// the first half of the inputs with the second half
const rhythm = ({ T, d, sh, b }) => (t) => {
  const ph = (t % (2 * T)) / T;
  const leg = ph < 1 ? 0 : 1;
  const u = new Array(n).fill(0);
  const half = n / 2;
  for (let i = 0; i < n; i++) {
    const mine = n === 2 ? i === leg : Math.floor(i / half) === leg;
    if (mine && ph % 1 < d) u[i] = sh * (n === 2 || i % half === 0 ? 1 : -1);
    if (!mine && b) u[i] = -sh * (n === 2 || i % half === 0 ? 1 : -1);
  }
  return u;
};
const Ts = task.domain === 'cheetah' ? [0.1, 0.15, 0.2, 0.25, 0.3, 0.4] : [0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
const players = [['idle', () => () => new Array(n).fill(0)]];
for (const T of Ts) for (const d of [0.6, 1]) for (const sh of [0.35, 1]) for (const b of [0, 1]) players.push(['rhythm', () => rhythm({ T, d, sh, b })]);
for (let k = 0; k < 8; k++) {
  players.push(['mash', () => {
    let next = 0;
    let u = new Array(n).fill(0);
    return (t) => {
      if (t >= next) { next = t + 0.2 + 0.4 * rnd(); u = u.map(() => [-1, 0, 1][Math.floor(rnd() * 3)]); }
      return u;
    };
  }]);
}

function evaluate() {
  const by = {};
  s = 99;
  for (const [kind, make] of players) {
    env.reset(7 + Object.values(by).flat().length);
    const pl = make();
    while (!env.done) env.step(pl(env.t * env.controlDt));
    (by[kind] ??= []).push({ score: env.best, falls: env.falls ?? 0 });
  }
  const out = {};
  for (const [kind, rs] of Object.entries(by)) {
    const xs = rs.map((r) => r.score).sort((a, b) => a - b);
    out[kind] = { n: xs.length, min: xs[0], median: q(xs, 0.5), top: q(xs, 0.75), max: xs.at(-1), fpm: rs.reduce((a, r) => a + r.falls, 0) / rs.length / (secs / 60) };
  }
  return out;
}
const q = (xs, f) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
const r0 = (x) => Math.round(x).toString().padStart(4);
const show = (out) => Object.entries(out).map(([kind, o]) => `  ${kind.padEnd(7)} n=${String(o.n).padStart(2)}  min ${r0(o.min)}  median ${r0(o.median)}  top quarter ${r0(o.top)}  max ${r0(o.max)}  falls/min ${o.fpm.toFixed(1)}`).join('\n');

// --search N: random easy settings, ranked by how well the beginner rhythms
// do. Walker: balance gains for hips and knees (torso pitch, pitch rate, -,
// forward speed). Cheetah: the two leg keys' joint angles and a back-thigh
// balance gain. Both: training-wheel torque. --near JSON searches around one.
const search = Number(opt('search', 0));
const nearArg = opt('near', null);
const near = nearArg && JSON.parse(nearArg);
if (search) {
  let z = Number(opt('seed', 1)) * 7919;
  const u = (a, b) => a + (b - a) * ((z = (z * 1103515245 + 12345) % 2147483648) / 2147483648);
  const res = [];
  const jitter = (key, v) => (Array.isArray(v) ? v.map((x) => x + u(-0.25, 0.25)) : key === 'st' ? v * u(0.7, 1.5) : v + u(-0.25, 0.25));
  const cheetah = task.domain === 'cheetah';
  const leg = (c, t, sh, f, [a, b, d]) => ({ pos: { [t]: c[a][0], [sh]: c[b][0], [f]: c[d][0] }, neg: { [t]: c[a][1], [sh]: c[b][1], [f]: c[d][1] } });
  for (let k = 0; k < search; k++) {
    let c = near ? Object.fromEntries(Object.entries(near).map(([key, v]) => [key, jitter(key, v)]))
      : cheetah
        // cheetah leg keys (positive swings a limb back), as in sim_easy.mjs
        ? { bt: [u(-0.52, 0), u(0, 1.05)], bs: [u(-0.87, 0.87), u(-0.87, 0.87)], bf: [u(-1.5, 0.87), u(-1.5, 0.87)],
          ft: [u(-0.99, 0), u(-0.3, 0)], fs: [u(-1.2, 0.87), u(-1.2, 0.87)], ff: [u(-0.49, 0.49), u(-0.49, 0.49)], bp: u(-1.5, 1.5), st: [0, 60, 150][k % 3] }
        : { hp: u(-2, 2), hr: u(-0.6, 0.6), hv: u(-1, 1), kp: u(-1, 1), kv: u(-0.6, 0.6), st: [0, 80, 200][k % 3] };
    if (near && k === 0) c = near;
    if (cheetah) {
      task.balance = { gains: { 0: [c.bp, 0.3 * c.bp] } };
      task.easy = { ...task.easy, controls: task.easy.controls.map((ctl, i) => ({ ...ctl, on: i ? leg(c, 3, 4, 5, ['ft', 'fs', 'ff']) : leg(c, 0, 1, 2, ['bt', 'bs', 'bf']) })) };
    } else {
      task.balance = { gains: { 0: [c.hp, c.hr, 0, c.hv], 3: [c.hp, c.hr, 0, c.hv], 1: [c.kp, 0, 0, c.kv], 4: [c.kp, 0, 0, c.kv] } };
    }
    task.easy = { ...task.easy, steady: c.st ? { kp: c.st, kd: c.st / 10 } : undefined };
    const out = evaluate();
    const fit = out.rhythm.median + 0.5 * out.rhythm.top - 10 * out.rhythm.fpm - (out.idle.fpm > 0 ? 200 : 0);
    res.push({ c, out, fit });
  }
  res.sort((a, b) => b.fit - a.fit);
  for (const r of res.slice(0, 4)) console.log(`fit ${Math.round(r.fit)} ${JSON.stringify(r.c, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v))}\n${show(r.out)}`);
} else {
  console.log(`${id} ${level}${bal !== 1 ? ` bal×${bal}` : ''}${task.easy?.steady ? ` steady ${task.easy.steady.kp}` : ''}: ${secs}s runs`);
  console.log(show(evaluate()));
}
