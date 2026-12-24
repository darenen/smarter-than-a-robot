// Trains the "World model" robots of Freeze: small networks that watch the path
// of the marked dot and predict where it will be a second later. One network for
// all the scenes (which scene it is, is an input), trained on 100, 1K or 10K
// rounds made by the game's own code (src/play/freeze.logic.js), with seeds the
// measured runs never use.
//   taskpolicy -b node tools/train_freeze.mjs <folder>
// Works for about 50 s at a time, keeps what it has in the folder, and carries on
// when you run it again until it says "done". Then tools/sim_freeze.mjs <folder>
// measures the networks. They are not shipped: only their scores are.
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { SCENES, ROUNDS, plan, prepareEnv, makeRound } from '../src/play/freeze.logic.js';

export const SIZES = { 100: 100, '1K': 1000, '10K': 10000 };
const LAGS = [1, 2, 3, 5, 8, 12, 16, 20, 25, 30, 35]; // frames back from the freeze
const KEYS = Object.keys(SCENES);
export const NIN = 2 * LAGS.length + 2 + KEYS.length;
const HID = 128;

/** Every scene's env, ready for makeRound. */
export async function loadScenes() {
  const mj = await loadMujoco();
  const envs = {};
  for (const key of KEYS) {
    const task = DMC_TASKS.find((t) => t.id === SCENES[key].task);
    const p = Physics.fromXml(mj, fs.readFileSync(new URL(`../public/models/dmc/${task.domain}.xml`, import.meta.url), 'utf8'));
    envs[key] = { p, task };
    prepareEnv(envs[key], key);
  }
  return envs;
}

/** What a network sees: the dot's path so far, relative to where it stopped, and the scene. */
export function features(round, x = new Float64Array(NIN), o = 0) {
  const { reach, box } = SCENES[round.key], { track, freeze } = round, now = track[freeze];
  LAGS.forEach((lag, i) => {
    const p = track[Math.max(0, freeze - lag)];
    x[o + 2 * i] = (p[0] - now[0]) / reach;
    x[o + 2 * i + 1] = (p[1] - now[1]) / reach;
  });
  x[o + 2 * LAGS.length] = (now[0] - box[0]) / box[2];
  x[o + 2 * LAGS.length + 1] = (now[1] - box[1]) / box[3];
  for (let k = 0; k < KEYS.length; k++) x[o + 2 * LAGS.length + 2 + k] = KEYS[k] === round.key ? 1 : 0;
  return x;
}

// ---- a small network: two hidden layers of ReLUs, Adam ------------------------
const layers = [[NIN, HID], [HID, HID], [HID, 2]];
export function newNet(rng) {
  return layers.map(([a, b]) => ({ a, b, w: Float64Array.from({ length: a * b }, () => rng.randn() * Math.sqrt(2 / a)), c: new Float64Array(b) }));
}
function forward(net, acts) {
  net.forEach(({ a, b, w, c }, l) => {
    const x = acts[l], y = acts[l + 1], last = l === net.length - 1;
    for (let j = 0; j < b; j++) {
      let s = c[j];
      for (let i = 0, k = j * a; i < a; i++, k++) s += w[k] * x[i];
      y[j] = last || s > 0 ? s : 0;
    }
  });
}
const blank = () => [new Float64Array(NIN), ...layers.map(([, b]) => new Float64Array(b))];

/** A network's answer to a round, in metres. */
export function guess(net, round) {
  const acts = blank();
  features(round, acts[0]);
  forward(net, acts);
  const { reach } = SCENES[round.key], now = round.track[round.freeze];
  return [now[0] + acts[3][0] * reach, now[1] + acts[3][1] * reach];
}

/** Go on training `job` ({net, m, v, step, steps}) on the first n rows until done or out of time. */
function train(job, X, Y, n, rng, until) {
  const { net, m, v } = job, B = 64, acts = blank(), back = layers.map(([, b]) => new Float64Array(b));
  const grad = net.map((l) => ({ w: new Float64Array(l.w.length), c: new Float64Array(l.b) }));
  while (job.step < job.steps && Date.now() < until) {
    for (const d of grad) { d.w.fill(0); d.c.fill(0); }
    for (let r = 0; r < B; r++) {
      const i = Math.floor(rng.random() * n);
      acts[0].set(X.subarray(i * NIN, (i + 1) * NIN));
      // every scene looks the same in a mirror (gravity only points down)
      const flip = rng.random() < 0.5 ? -1 : 1;
      for (let k = 0; k <= LAGS.length; k++) acts[0][2 * k] *= flip;
      forward(net, acts);
      // points fall off with distance, so that's the loss
      const ex = acts[3][0] - flip * Y[2 * i], ey = acts[3][1] - Y[2 * i + 1], len = Math.sqrt(ex * ex + ey * ey + 0.0025);
      job.loss = (job.loss ?? 1) * 0.9999 + 0.0001 * len;
      back[2][0] = ex / len; back[2][1] = ey / len;
      for (let l = 2; l >= 0; l--) {
        const { a, b, w } = net[l], x = acts[l], d = back[l], below = l ? back[l - 1] : null;
        below?.fill(0);
        for (let j = 0; j < b; j++) {
          const e = d[j];
          if (!e) continue;
          grad[l].c[j] += e;
          for (let q = 0, k = j * a; q < a; q++, k++) { grad[l].w[k] += e * x[q]; if (below) below[q] += e * w[k]; }
        }
        if (below) for (let q = 0; q < a; q++) if (x[q] <= 0) below[q] = 0;
      }
    }
    job.step++;
    const lr = 1.5e-3 * 0.5 * (1 + Math.cos((Math.PI * job.step) / job.steps)) + 1e-5;
    const k1 = 1 - 0.9 ** job.step, k2 = 1 - 0.999 ** job.step;
    net.forEach((l, i) => {
      for (const part of ['w', 'c']) {
        const P = l[part], G = grad[i][part], M = m[i][part], V = v[i][part];
        for (let k = 0; k < P.length; k++) {
          const gk = G[k] / B;
          M[k] = 0.9 * M[k] + 0.1 * gk;
          V[k] = 0.999 * V[k] + 0.001 * gk * gk;
          P[k] -= lr * ((M[k] / k1) / (Math.sqrt(V[k] / k2) + 1e-8) + (part === 'w' ? job.decay * P[k] : 0));
        }
      }
    });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error('say where to keep the work: node tools/train_freeze.mjs <folder>');
  fs.mkdirSync(dir, { recursive: true });
  const until = Date.now() + 50000, most = Math.max(...Object.values(SIZES));

  // rounds, in the same mix as the game
  const file = `${dir}/rounds.f32`, W = NIN + 2;
  const have = () => (fs.existsSync(file) ? Math.floor(fs.statSync(file).size / 4 / W) : 0);
  if (have() < most) {
    const envs = await loadScenes();
    const out = new Float32Array(500 * W);
    while (have() < most && Date.now() < until) {
      const first = have();
      for (let i = 0; i < 500; i++) {
        const { key, seed } = plan(2 ** 31 + Math.floor((first + i) / ROUNDS))[(first + i) % ROUNDS];
        const r = makeRound(envs[key], key, new Rng(seed)), { reach } = SCENES[key];
        const x = features(r), now = r.track[r.freeze], end = r.track.at(-1);
        out.set(x, i * W);
        out[i * W + NIN] = (end[0] - now[0]) / reach;
        out[i * W + NIN + 1] = (end[1] - now[1]) / reach;
      }
      fs.appendFileSync(file, Buffer.from(out.buffer));
    }
    console.log(`${have()} of ${most} rounds`);
    if (have() < most) process.exit(0);
  }
  const raw = new Float32Array(new Uint8Array(fs.readFileSync(file)).buffer), X = new Float32Array(most * NIN), Y = new Float32Array(most * 2);
  for (let i = 0; i < most; i++) { X.set(raw.subarray(i * W, i * W + NIN), i * NIN); Y.set(raw.subarray(i * W + NIN, (i + 1) * W), i * 2); }

  for (const [name, n] of Object.entries(SIZES)) {
    const f = `${dir}/net-${name}.json`;
    const pack = (k, x) => (x instanceof Float64Array ? Array.from(x) : x);
    let job;
    if (fs.existsSync(f)) {
      job = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const part of [job.net, job.m, job.v]) for (const l of part) { l.w = Float64Array.from(l.w); l.c = Float64Array.from(l.c); }
    } else {
      const net = newNet(new Rng(7)), zero = () => net.map((l) => ({ w: new Float64Array(l.w.length), c: new Float64Array(l.b) }));
      job = { net, m: zero(), v: zero(), step: 0, steps: { 100: 1000, '1K': 3000, '10K': 12000 }[name], decay: n < 5000 ? 0.05 : 0.02 };
    }
    if (job.step >= job.steps) continue;
    train(job, X, Y, n, new Rng(job.step + 1), until);
    fs.writeFileSync(f, JSON.stringify(job, pack));
    console.log(`${name}: step ${job.step} of ${job.steps}, mean miss ${job.loss?.toFixed(3)} of reach`);
    if (Date.now() >= until) process.exit(0);
  }
  console.log('done');
}
