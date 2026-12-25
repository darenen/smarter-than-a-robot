// The "Other" games against the originals they were ported from.
//
// tools/testvectors/other.json: runs recorded from slimevolley.py and from
// Gymnasium 1.4.0 (Box2D 2.3.10), as the random numbers they drew, the actions
// and what happened. Slime Volleyball has to match exactly; Lunar Lander and
// Car Racing run on another build of the physics engine, so closely.
// The Procgen ports draw other random numbers than the C++ games, so they are
// compared on average, under fixed ways of playing: the numbers below are
// 3000 games each of procgen 0.10.7 in hard mode.

import fs from 'node:fs';
import { Rng } from '../src/core/rng.js';
import { OTHER_TASKS, nextOther } from '../src/other/tasks.js';
import { SlimeVolley, Baseline } from '../src/other/slime.js';
import { LunarLander, heuristic } from '../src/other/lander.js';
import { CarRacing } from '../src/other/car.js';
import { BigFish, FISH } from '../src/other/bigfish.js';
import { StarPilot, FLYER, FINISH } from '../src/other/starpilot.js';
import { Chaser, MAZE_WALL, ENEMY, SIZE } from '../src/other/chaser.js';
import { moveOf, neighbours } from '../src/other/procgen.js';

let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra === '' ? '' : `  (${extra})`}`);
};
const rec = JSON.parse(fs.readFileSync(new URL('./testvectors/other.json', import.meta.url)));
/** Hands out recorded random numbers, then halves. */
const tape = (u) => { let i = 0; const next = () => u[i++] ?? 0.5; return { random: next, uniform: (a, b) => a + (b - a) * next() }; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// --- the list
for (const t of OTHER_TASKS) {
  const def = (await t.load()).default;
  const run = def.create(new Rng(1));
  check(`${t.name} starts at 0 and has a board, best first`, run.score === 0 && !run.done && t.board.length >= 3 && t.board.every((b, i, a) => !i || a[i - 1].value > b.value));
  const same = [1, 2].map(() => { const r = def.create(new Rng(9)); for (let i = 0; i < 200 && !r.done; i++) r.step(def.act(t.controls.map((_, k) => ((i >> (3 + k)) % 3) - 1), r.t, r)); return `${r.score} ${r.t}`; });
  check(`${t.name}: same seed and keys, same run`, same[0] === same[1], same[0]);
  check(`${t.name} says something at the end`, def.ending(run).length > 0 && typeof def.status(run) === 'string');
}
check('Next goes round all six', new Set(OTHER_TASKS.map(nextOther)).size === 6);

// --- help for people: what it does, and that it only ever sends the game's own actions
{
  let right = 0, marks = 0;
  for (let e = 0; e < 10; e++) {
    const v = new SlimeVolley(new Rng(e));
    let mark = null;
    while (!v.done && v.t < 1500) {
      const y = v.ball.y, falling = v.ball.vy < 0;
      if (falling && y >= 4.3) mark = v.landing();
      v.step([0, 1, 0]); // out of the way, by the wall
      if (falling && y >= 4.3 && v.ball.y < 4.3 && v.ball.x > 0 && mark !== null && !v.events.length) { marks++; if (Math.abs(v.ball.x - mark) < 0.01) right++; }
    }
  }
  check('Slime: the mark is where the ball comes down', marks > 20 && right === marks, `${right} of ${marks}`);
  const { default: car } = await OTHER_TASKS.find((t) => t.id === 'car-racing').load();
  let fine = true, fastest = 0;
  for (const keys of [[0, 1], [1, 1], [-1, 1], [1, -1], [0, 0]]) {
    const run = car.create(new Rng(3));
    for (let i = 0; i < 400 && !run.done; i++) {
      const [steer, gas, brake] = car.act(keys, run.t, run);
      if (!(Math.abs(steer) <= 1 && gas >= 0 && gas <= 1 && brake >= 0 && brake <= 1 && (gas === 0 || brake === 0))) fine = false;
      run.step([steer, gas, brake]);
      if (keys[0] === 0) fastest = Math.max(fastest, run.speed);
    }
  }
  check('Car Racing: the keys only send actions the game has', fine);
  check('Car Racing: holding the gas gets you moving, but not to full speed', fastest > 45 && fastest < 65, fastest); // it can do over 100
}

// --- Slime Volleyball
{
  const g = rec.slime, s = new SlimeVolley(tape(g.uniforms));
  let gap = 0;
  for (const a of g.actions) {
    s.step([a & 1, (a >> 1) & 1, (a >> 2) & 1]);
    if (s.t % 100 === 25) [s.ball.x, s.ball.y, s.left.x, s.right.y, s.right.x].forEach((v, k) => { gap = Math.max(gap, Math.abs(v - g.trace[(s.t - 25) / 100][k])); });
  }
  check('Slime Volleyball follows the recorded game', gap < 1e-5 && s.done && s.score === g.score, `gap ${gap.toExponential(1)}, ${s.score}`);
  const rand = [], twin = [], r = new Rng(4);
  for (let e = 0; e < 60; e++) {
    let v = new SlimeVolley(new Rng(e + 1));
    while (!v.done) v.step([0, 0, 0].map(() => (r.random() < 0.5 ? 1 : 0)));
    rand.push(v.score);
    v = new SlimeVolley(new Rng(e + 1));
    const net = new Baseline();
    while (!v.done) v.step(net.act(v.right.obs));
    twin.push(v.score);
  }
  check('Slime Volleyball: random play loses as published (-4.866)', near(mean(rand), -4.866, 0.2), mean(rand).toFixed(2));
  check('Slime Volleyball: the opponent draws with itself', near(mean(twin), 0, 0.6), mean(twin).toFixed(2));
}

// --- Lunar Lander
{
  for (const g of rec.lander) {
    const s = new LunarLander(tape(g.uniforms));
    let gap = 0;
    // until it touches something, when the engines' small differences start to grow
    for (let i = 0; i < g.actions.length && !s.down[0] && !s.down[1] && !s.crashed; i++) {
      s.step(+g.actions[i]);
      if (i % 20 === 0 && !s.down[0] && !s.down[1]) s.state.slice(0, 6).forEach((v, k) => { gap = Math.max(gap, Math.abs(v - g.trace[i / 20][k])); });
    }
    check('Lunar Lander follows a recorded flight', gap < 0.01, `gap ${gap.toFixed(4)}`);
  }
  const score = [], r = new Rng(3), rand = [];
  let landed = 0;
  for (let e = 0; e < 150; e++) {
    let s = new LunarLander(new Rng(e + 1));
    while (!s.done) s.step(heuristic(s.state));
    score.push(s.score);
    landed += s.landed;
    s = new LunarLander(new Rng(e + 1));
    while (!s.done) s.step(Math.floor(r.random() * 4));
    rand.push(s.score);
  }
  check("Lunar Lander: Gymnasium's own pilot scores the same (240.6 there)", near(mean(score), 240.6, 30), mean(score).toFixed(1));
  check('Lunar Lander: and lands as often (92% there)', near(landed / 150, 0.92, 0.08), landed / 150);
  check('Lunar Lander: random engines crash the same (-181.3 there)', near(mean(rand), -181.3, 30), mean(rand).toFixed(1));
}

// --- Car Racing
{
  const g = rec.car, s = new CarRacing(tape(g.uniforms));
  check('Car Racing builds the recorded track', s.track.length === g.tiles, s.track.length);
  let gap = 0;
  g.actions.forEach((a, i) => {
    s.step(a);
    if (i % 100 === 0) { const p = s.hull.getPosition(), q = g.trace[i / 100]; gap = Math.max(gap, Math.hypot(p.x - q[0], p.y - q[1])); }
  });
  check('Car Racing follows the recorded drive', gap < 0.05, `gap ${gap.toFixed(3)}`);
  check('Car Racing scores it the same', s.done && s.visited === g.visited && near(s.score, g.score, 0.1), `${s.score.toFixed(1)}, ${g.score}`);
  const still = new CarRacing(new Rng(2));
  const start = still.visited;
  while (!still.done) still.step([0, 0, 0]);
  check('Car Racing: standing still only costs time', near(still.score, (1000 * start) / still.track.length - 100, 0.01), still.score.toFixed(1));
}

// --- Procgen: averages of the real games, [score, steps]
{
  const POLICY = {
    moves: (r) => Math.floor(r.random() * 9), // a random move every step
    stay: () => 4,
    weave: (_, t) => (t % 2 === 0 ? 9 : Math.floor(t / 16) % 2 === 0 ? 5 : 3), // fire and move in turns
  };
  const N = 3000;
  for (const [Game, name, policy, score, steps, tolS, tolT] of [
    [BigFish, 'BigFish', 'moves', 0.192, 104.6, 0.06, 7],
    [BigFish, 'BigFish', 'stay', 0.185, 127.2, 0.06, 9],
    [StarPilot, 'StarPilot', 'moves', 0, 72.9, 0.001, 4],
    [StarPilot, 'StarPilot', 'weave', 1.58, 84.3, 0.25, 5],
    [Chaser, 'Chaser', 'moves', 0.541, 108.8, 0.03, 6],
  ]) {
    const r = new Rng(77), a = [], b = [];
    for (let e = 0; e < N; e++) {
      const s = new Game(new Rng(e * 7919 + 13));
      while (!s.done) s.step(POLICY[policy](r, s.t));
      a.push(s.score);
      b.push(s.t);
    }
    check(`${name} (${policy}) averages what the original does`, near(mean(a), score, tolS) && near(mean(b), steps, tolT), `${mean(a).toFixed(3)} and ${mean(b).toFixed(1)} steps; ${score} and ${steps} there`);
  }
  check('moves: a stick or two keys give nine', moveOf(0, 0) === 4 && moveOf(1, 0) === 7 && moveOf(-1, 0) === 1 && moveOf(0, 1) === 5 && moveOf(0, -1) === 3 && moveOf(0.7, 0.7) === 8 && moveOf(1, 0.2) === 7);

  // the rules, one at a time
  const fish = new BigFish(new Rng(1)), put = (r) => { fish.entities = [fish.agent]; fish.add(fish.agent.x, fish.agent.y, 0, 0, r, FISH); };
  for (let i = 0; i < 30; i++) { put(0.3); fish.step(4); }
  check('BigFish: 30 fish and the bonus make 40, and you end up 2 wide', fish.done && fish.won && fish.score === 40 && near(fish.agent.rx, 2, 1e-9), fish.score);
  const eaten = new BigFish(new Rng(1));
  eaten.add(eaten.agent.x, eaten.agent.y, 0, 0, 0.51, FISH);
  eaten.step(4);
  check('BigFish: anything bigger eats you', eaten.done && !eaten.won && eaten.score === 0);

  const pilot = new StarPilot(new Rng(1));
  pilot.waiting = [];
  Object.assign(pilot.agent, { x: 2, y: 8 });
  const foe = pilot.add(9, 8, 0, 0, 0.5, FLYER);
  foe.health = 2;
  for (let i = 0; i < 20; i++) pilot.step(i < 2 ? 9 : 4);
  check('StarPilot: two hits down a flyer for a point', pilot.score === 1 && !pilot.done, pilot.score);
  while (!pilot.done && pilot.t < 700) pilot.step(4);
  check('StarPilot: the finish line comes to you, for 10', pilot.won && pilot.score === 11 && pilot.entities.some((e) => e.type === FINISH), `step ${pilot.t}`);

  let dead = 0, dots = 0;
  for (let e = 0; e < 200; e++) {
    const c = new Chaser(new Rng(e + 1));
    const open = (i) => c.grid[i] !== MAZE_WALL;
    for (let i = 0; i < SIZE * SIZE; i++) if (open(i) && neighbours(i, SIZE).filter(open).length < 2) dead++;
    // walk everywhere from the start: every dot can be reached
    const seen = new Set([Math.floor(c.agent.y) * SIZE + Math.floor(c.agent.x)]);
    for (const i of seen) for (const n of neighbours(i, SIZE)) if (open(n)) seen.add(n);
    if (seen.size !== c.open.length || c.orbs !== c.open.length - 3) dots++;
  }
  check('Chaser: no maze has a dead end', dead === 0, dead);
  check('Chaser: every dot can be reached, and there are three crystals', dots === 0, dots);
  const hunt = new Chaser(new Rng(5));
  hunt.ateAt = 0;
  hunt.add(hunt.agent.x, hunt.agent.y, 0, 0, 0.5, ENEMY);
  hunt.step(4);
  check('Chaser: after a crystal you eat the bugs', !hunt.done && !hunt.entities.some((e) => e.type === ENEMY));
  const caught = new Chaser(new Rng(5));
  caught.add(caught.agent.x, caught.agent.y, 0, 0, 0.5, ENEMY);
  caught.step(4);
  check('Chaser: otherwise they catch you', caught.done && !caught.won);
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
