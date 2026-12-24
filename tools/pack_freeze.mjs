// The robot that plays Freeze next to you: packs a network that
// tools/train_freeze.mjs saved (net-100.json) into a small file for the browser,
// its weights rounded to bytes, and checks that it still plays as well.
//   node tools/pack_freeze.mjs <folder with net-100.json>
import fs from 'node:fs';
import { Rng } from '../src/core/rng.js';
import { plan, makeRound, points } from '../src/play/freeze.logic.js';
import { loadScenes, guess } from './train_freeze.mjs';
import { unpack, rival } from '../src/play/freeze.rival.js';
const { net } = JSON.parse(fs.readFileSync(`${process.argv[2]}/net-100.json`));
const q = (v) => { const s = Math.max(...v.map(Math.abs)) / 127; return [Buffer.from(Int8Array.from(v, (x) => Math.round(x / s)).buffer).toString('base64'), +s.toPrecision(6)]; };
const packed = net.map((l) => { const [w, sw] = q(l.w), [c, sc] = q(l.c); return { a: l.a, b: l.b, w, c, sw, sc }; });
fs.writeFileSync('public/policies/freeze-100.json', JSON.stringify(packed));
console.log('bytes', fs.statSync('public/policies/freeze-100.json').size);
const envs = await loadScenes(), small = unpack(packed); let A = 0, B = 0; const N = 300;
for (let r = 0; r < N; r++) for (const { key, seed } of plan(r + 1)) { const round = makeRound(envs[key], key, new Rng(seed)); A += points(round, guess(net, round)); B += points(round, rival(small, round)); }
console.log('mean of 700: full', (A / N).toFixed(1), 'bytes', (B / N).toFixed(1));
