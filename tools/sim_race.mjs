// Race, played by scripted people and by the robots on its board.
//   node tools/sim_race.mjs            how far everyone gets in 20 seconds
//   node tools/sim_race.mjs --gait     write src/play/race.gait.js from the best runner
//   node tools/sim_race.mjs --tune [seconds]   search for how the legs should follow it (T in race.logic.js)
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { MlpPolicy } from '../src/game/policy.js';
import { Walker, walkersXml, STEP } from '../src/play/walkers.js';

const root = new URL('../', import.meta.url);
const mj = await loadMujoco();
const xml = fs.readFileSync(new URL('public/models/dmc/walker.xml', root), 'utf8');
export const load = (task, step) => new MlpPolicy(JSON.parse(fs.readFileSync(new URL(`public/policies/${task}.json`, root))).checkpoints.find((c) => c.step === step));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

if (process.argv.includes('--gait')) {
  // the best runner's stride: joint angles and motor signals, cut where the right hip swings forward
  const BINS = 32, p = Physics.fromXml(mj, walkersXml(xml, { lanes: [0], colors: ['1 1 1 1'] })), w = new Walker(p, 0);
  w.policy = load('walker-run', 1000000);
  w.stand(0);
  p.forward();
  const rows = [];
  for (let t = 0; t < 800; t++) {
    w.think();
    for (let k = 0; k < 10; k++) { p.stepLegacy(1); if (t >= 200) rows.push([...p.data.qpos.slice(w.q + 3, w.q + 9), ...p.data.ctrl.slice(w.u, w.u + 6)]); }
  }
  const hip = rows.map((r) => r[0]), mid = (Math.max(...hip) + Math.min(...hip)) / 2, cuts = [];
  for (let i = 1; i < rows.length; i++) if (hip[i - 1] < mid && hip[i] >= mid && (!cuts.length || i - cuts.at(-1) > 120)) cuts.push(i);
  const strides = cuts.slice(1).map((c, i) => [cuts[i], c - cuts[i]]).filter(([, n]) => n < 300);
  const table = Array.from({ length: BINS }, (_, b) => rows[0].map((_, k) => +mean(strides.map(([at, n]) => rows[at + Math.floor((b / BINS) * n)][k])).toFixed(3)));
  fs.writeFileSync(new URL('src/play/race.gait.js', root), `// One full stride of the best runner trained for this site (walker-run, SAC after 1M steps),
// averaged over ${strides.length} strides of ${(mean(strides.map((s) => s[1])) * 0.0025).toFixed(2)} s. Written by \`node tools/sim_race.mjs --gait\`; don't edit by hand.
// Each row: right hip, knee, ankle, left hip, knee, ankle (radians), then their six motor signals (-1..1).
export const GAIT = [
${table.map((r) => `  [${r.join(', ')}],`).join('\n')}
];
`);
  console.log(`race.gait.js: ${strides.length} strides`);
  process.exit();
}

const L = await import('../src/play/race.logic.js'); // it needs race.gait.js, which --gait writes
const main = import.meta.url === pathToFileURL(process.argv[1]).href;
const p = Physics.fromXml(mj, walkersXml(xml, { lanes: L.LANES, colors: ['1 1 1 1'] }));
export const run = (who, seed, tune) => {
  const rng = new Rng(seed), g = new L.RaceGame(p, L.RIVALS.map((r) => load(r.task, r.step)), rng, tune), player = who(rng);
  while (!g.over) { player(g); g.step(); }
  return g;
};

if (main && (process.argv.includes('--players') || process.argv.length === 2)) {
  const n = 6, people = { 'Random taps': L.randomRobot };
  for (const b of [0.15, 0.2, 0.24, 0.28, 0.33, 0.4, 0.5]) for (const s of [0.05, 0.25]) people[`taps every ${b} s, ${s * 100}% off`] = (rng) => L.tapper(rng, b, s);
  const rivals = [[], [], []];
  for (const [name, who] of Object.entries(people)) {
    const runs = Array.from({ length: n }, (_, s) => run(who, s + 1));
    runs.forEach((g) => g.rivals.forEach((w, i) => rivals[i].push(w.x)));
    console.log(name.padEnd(34), mean(runs.map((g) => g.score)).toFixed(1), 'm   place', mean(runs.map((g) => g.place)).toFixed(1));
  }
  L.RIVALS.forEach((r, i) => console.log(`in the race: ${r.name}`.padEnd(34), mean(rivals[i]).toFixed(1), 'm'));
}
if (main && (process.argv.includes('--robots') || process.argv.length === 2)) {
  // every trained walker alone on the track, same start
  const one = Physics.fromXml(mj, walkersXml(xml, { lanes: [0], colors: ['1 1 1 1'] })), w = new Walker(one, 0);
  const index = JSON.parse(fs.readFileSync(new URL('public/policies/index.json', root)));
  for (const task of ['walker-walk', 'walker-run']) for (const { step } of index[task]) {
    w.policy = load(task, step);
    const xs = [];
    for (let s = 1; s <= 10; s++) {
      const rng = new Rng(s);
      one.resetData();
      w.stand(0);
      for (const k of [3, 5, 6, 8]) one.data.qpos[w.q + k] += rng.uniform(-0.05, 0.05);
      one.forward();
      for (let t = 0; t < L.TIME / STEP; t++) { w.think(); one.stepLegacy(10); }
      xs.push(Math.max(0, w.x));
    }
    console.log(`${task} ${step / 1000}K`.padEnd(34), mean(xs).toFixed(1), 'm');
  }
}
if (main && process.argv.includes('--tune')) {
  const rng = new Rng(+(process.argv[process.argv.indexOf('--tune') + 2] ?? 1)), until = Date.now() + 1000 * (+process.argv[process.argv.indexOf('--tune') + 1] || 40);
  const span = { kp: 0.5, kd: 0.03, ff: 0.2, steady: 80, lean: 0.06, lead: 0.03, damp: 0.04, push: 0 };
  const rate = (c) => { const at = (b) => run((r) => L.tapper(r, b, 0.2), 3, c).score; const [a, b, d, e, f] = [0.2, 0.25, 0.28, 0.33, 0.42].map(at); return b + 2 * d + e + Math.min(a, f, 0.75 * d); };
  let best = { c: L.T, s: rate(L.T) };
  console.log('now', best.s.toFixed(0));
  while (Date.now() < until) {
    const c = Object.fromEntries(Object.entries(best.c).map(([k, v]) => [k, v + span[k] * rng.uniform(-1, 1)]));
    const s = rate(c);
    if (s > best.s) best = { c, s };
  }
  console.log(best.s.toFixed(0), JSON.stringify(best.c, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
}
