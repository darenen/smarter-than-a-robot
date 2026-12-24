// Measures Freeze's robots and some scripted players on the same runs, with the
// game's own rules (src/play/freeze.logic.js). The board in freeze.info.js is
// this script's output.
//   taskpolicy -b node tools/sim_freeze.mjs <folder from tools/train_freeze.mjs> [runs]
import fs from 'node:fs';
import { Rng } from '../src/core/rng.js';
import { SCENES, AHEAD, FPS, ROUNDS, plan, makeRound, advance, mark, points } from '../src/play/freeze.logic.js';
import { SIZES, loadScenes, guess as ask } from './train_freeze.mjs';

const dir = process.argv[2], RUNS = Number(process.argv[3] ?? 200);
const envs = await loadScenes();
const add = (p, q, k = 1) => [p[0] + q[0] * k, p[1] + q[1] * k];

/** Speed at the freeze, in metres per frame, over the last few frames. */
const speed = ({ track, freeze }, back = 0, w = 4) => [0, 1].map((c) => (track[freeze - back][c] - track[freeze - back - w][c]) / w);
/** Taps land in the picture. */
const inView = (key, p) => { const b = SCENES[key].box; return [0, 1].map((c) => Math.max(b[c] - b[c + 2], Math.min(b[c] + b[c + 2], p[c]))); };

/**
 * A person running the scene on in their head: the real physics, but with every
 * speed misjudged by about `err` and the second itself too long or too short by
 * about `late` of it. Where things are is in the picture; how fast they go isn't.
 */
function imagine(round, err, late, rng) {
  const { p } = envs[round.key], s = SCENES[round.key], { state } = round;
  p.resetData();
  p.data.qpos.set(state.qpos);
  const typical = Math.sqrt(state.qvel.reduce((a, v) => a + v * v, 0) / state.qvel.length);
  for (let i = 0; i < state.qvel.length; i++) p.data.qvel[i] = state.qvel[i] * (1 + err * rng.randn()) + 0.2 * err * typical * rng.randn();
  p.forward();
  advance(p, s, Math.round(AHEAD * Math.max(0.2, 1 + late * rng.randn())), () => {});
  return mark(p, s);
}
const near = (key, p, spread, rng) => add(p, [rng.randn(), rng.randn()], spread * SCENES[key].reach);

const PLAYERS = {
  // robots
  'Straight line': (r) => add(r.track[r.freeze], speed(r), AHEAD),
  Curve: (r) => {
    const v = speed(r), w = speed(r, 4), a = add(v, w, -1).map((x) => x / 4); // per frame, 4 frames apart
    return add(add(r.track[r.freeze], add(v, a, 2), AHEAD), a, AHEAD ** 2 / 2);
  },
  'Random robot': (r, rng) => { const b = SCENES[r.key].box; return [b[0] + rng.uniform(-b[2], b[2]), b[1] + rng.uniform(-b[3], b[3])]; },
  // people
  '(does nothing)': () => null,
  '(taps the dot at once)': (r) => r.track[r.freeze],
  '(mashes around the dot)': (r, rng) => near(r.key, r.track[r.freeze], 0.5, rng),
  // both picture the right kind of motion; the beginner gets its speed and the length of a second wrong
  '(beginner)': (r, rng) => near(r.key, imagine(r, 0.35, 0.35, rng), 0.15, rng),
  '(practised)': (r, rng) => near(r.key, imagine(r, 0.15, 0.15, rng), 0.07, rng),
};
for (const name of Object.keys(SIZES)) {
  const f = `${dir}/net-${name}.json`;
  if (!dir || !fs.existsSync(f)) { console.log(`no network ${name}: run tools/train_freeze.mjs first`); continue; }
  const { net } = JSON.parse(fs.readFileSync(f, 'utf8'));
  PLAYERS[`World model · ${name}`] = (r) => ask(net, r);
}

const got = Object.fromEntries(Object.keys(PLAYERS).map((k) => [k, { runs: [], by: {} }]));
let secs = 0;
for (let run = 0; run < RUNS; run++) {
  const rounds = plan(run + 1).map(({ key, seed }) => makeRound(envs[key], key, new Rng(seed)));
  secs += rounds.reduce((a, r) => a + r.freeze / FPS, 0);
  for (const [name, play] of Object.entries(PLAYERS)) {
    const rng = new Rng(1000 + run);
    let sum = 0;
    for (const r of rounds) {
      const p = play(r, rng), s = points(r, p && inView(r.key, p));
      sum += s;
      (got[name].by[r.key] ??= []).push(s);
    }
    got[name].runs.push(sum);
  }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const keys = Object.keys(SCENES);
console.log(`${RUNS} runs, clips stop after ${(secs / RUNS / ROUNDS).toFixed(2)} s on average. Out of ${100 * ROUNDS}; then points per round by scene.`);
console.log(`${''.padEnd(26)}mean    ±  p10  p90 | ${keys.map((k) => k.slice(0, 8).padStart(8)).join(' ')}`);
for (const [name, { runs, by }] of Object.entries(got).sort((a, b) => mean(b[1].runs) - mean(a[1].runs))) {
  const m = mean(runs), se = Math.sqrt(mean(runs.map((x) => (x - m) ** 2)) / runs.length), sorted = [...runs].sort((a, b) => a - b);
  console.log(`${name.padEnd(24)}${m.toFixed(1).padStart(6)} ${se.toFixed(1).padStart(4)} ${String(sorted[Math.floor(RUNS * 0.1)]).padStart(4)} ${String(sorted[Math.floor(RUNS * 0.9)]).padStart(4)} | ${keys.map((k) => (by[k] ? mean(by[k]).toFixed(0) : '-').padStart(8)).join(' ')}`);
}
