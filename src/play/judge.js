// Judge: two robots do the same job side by side; pick the one that trained
// longer. The rules and the pairs are in judge.logic.js; this is the picture.
//
// Both robots are drawn by the site's one renderer: a pair shares its model, so
// the same scene is posed and drawn twice, once into each pane (draw()).

import './judge.css';
import { fmtSteps } from '../game/baselines.js';
import { JudgeRun, LIMIT, evalScore, robot } from './judge.logic.js';

const STILL = 0.7; // seconds a new pair stands still, to read what the job is
const REVEAL = 1.5; // seconds the answer stays up
const LINES = 300; // rows of big pixels in a pane (the site's retro look, see MjRenderer.setRetro)

const SIDE = { ArrowLeft: 0, KeyA: 0, ArrowRight: 1, KeyD: 1 };
const STACKED = { ...SIDE, ArrowUp: 0, KeyW: 0, ArrowDown: 1, KeyS: 1 }; // upright screens: one above the other

export default async function start(ctx) {
  const { r3, sfx } = ctx;
  const run = new JudgeRun(ctx.seed);
  ctx.el.innerHTML = `<div class="j-job"></div><div class="bar j-bar"><i></i></div>
    <div class="j-pair">${'<div class="j-pane"><div class="j-tag"></div><div class="j-won"></div></div>'.repeat(2)}</div>`;
  const job = ctx.el.querySelector('.j-job'), bar = ctx.el.querySelector('.j-bar > i');
  const panes = [...ctx.el.querySelectorAll('.j-pane')], tags = [...ctx.el.querySelectorAll('.j-tag')], won = [...ctx.el.querySelectorAll('.j-won')];

  // ---- the ten pairs: robots are fetched ahead, one round after another ----
  let gone = false;
  const minds = []; // per round: a promise of its two policies (null: the untrained robot)
  const fetchMinds = (r) => Promise.all(r.steps.map((s) => (s ? ctx.loadPolicy(r.task, s) : null)));
  minds[0] = fetchMinds(run.rounds[0]);
  for (let i = 1; i < run.rounds.length; i++) {
    minds[i] = minds[i - 1].then(() => (gone ? null : fetchMinds(run.rounds[i]))).catch(() => {
      // lost the connection: show the pair before again, with the sides swapped
      const r = run.rounds[i - 1];
      run.rounds[i] = { ...r, steps: [...r.steps].reverse(), best: 1 - r.best };
      return minds[i - 1].then((m) => m && [...m].reverse());
    });
    minds[i].catch(() => {}); // show() reports it when that round comes
  }

  let pair = null; // [{env, step}, {env, step}]
  let phase = 'load', t = 0, owed = 0;
  const drop = () => { pair?.forEach(({ env }) => env.p.dispose()); pair = null; };

  /** Put the next pair on screen. */
  async function show() {
    phase = 'load';
    const policies = await minds[run.i], round = run.round; // in this order: a failed download swaps the round
    const envs = policies ? await Promise.all([0, 1].map(() => ctx.createEnv(round.task))) : [];
    gone ||= !ctx.el.isConnected; // left or restarted while it loaded: the picture is somebody else's now
    if (gone || !policies) return void envs.forEach((env) => env.p.dispose());
    drop();
    pair = envs.map((env, k) => ({ env, step: robot(env, policies[k], round.start) }));
    ctx.setupScene(envs[0]); // after the reset: a start can move or resize the target
    job.textContent = round.job;
    job.classList.remove('bad');
    bar.style.width = '100%';
    panes.forEach((p, k) => { p.className = 'j-pane'; won[k].textContent = ''; });
    phase = 'still';
    t = owed = 0;
    nameSides();
  }

  function answer(side) {
    if (phase === 'reveal' && t > 0.5) t = REVEAL; // seen enough: on to the next
    if (phase !== 'watch') return;
    const round = run.round;
    const { right, points, streak } = run.answer(side, t);
    phase = 'reveal';
    t = 0;
    panes.forEach((p, k) => {
      p.classList.add('told', k === round.best ? 'best' : 'less');
      if (k === side) p.classList.add(right ? 'right' : 'wrong');
      const steps = round.steps[k];
      tags[k].innerHTML = `<b>${fmtSteps(steps)} steps</b><span>of training · score ${Math.round(evalScore(ctx.policies, round.task, steps))}/1000</span>`;
    });
    if (right) won[side].textContent = `+${points}`;
    else if (side !== null) won[side].textContent = 'Nope';
    else { job.textContent = 'Too slow'; job.classList.add('bad'); }
    ctx.tries(run.marks);
    ctx.label(next(streak));
    ctx.score(run.score);
    if (right) sfx.points(streak * 2);
    else sfx.drop();
  }
  const next = (streak) => `Next right answer ×${Math.min(streak + 1, 5)}`;

  // ---- choosing: a key, a click or tap on a robot, or a gamepad's stick ----
  const upright = () => matchMedia('(orientation: portrait)').matches;
  const nameSides = () => {
    if (phase !== 'still' && phase !== 'watch') return;
    tags.forEach((tag, k) => { tag.innerHTML = `${ctx.touch ? '' : `<kbd>${(upright() ? '↑↓' : '←→')[k]}</kbd> `}Trained longer?`; });
  };
  ctx.onPress((code) => { const side = (upright() ? STACKED : SIDE)[code]; if (side !== undefined) answer(side); });
  ctx.onTap(({ x, y }) => {
    const side = panes.findIndex((p) => { const b = p.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; });
    if (side >= 0) answer(side);
  });
  let leaning = false;
  const stick = () => {
    const a = ctx.action()[0] ?? 0, on = Math.abs(a) > 0.6;
    if (on && !leaning) answer(a < 0 ? 0 : 1);
    leaning = on;
  };

  // ---- drawing ----
  const hud = document.querySelector('.hud-top');
  let boxes = [];
  const layout = () => {
    ctx.el.style.setProperty('--top', `${Math.round(hud?.getBoundingClientRect().bottom ?? 80)}px`);
    const o = r3.container.getBoundingClientRect();
    nameSides(); // turning the screen changes the keys
    boxes = panes.map((p) => { const b = p.getBoundingClientRect(); return { x: b.left - o.left, y: b.top - o.top, w: Math.max(1, b.width), h: Math.max(1, b.height) }; });
  };
  const watcher = new ResizeObserver(layout);
  for (const el of [hud, r3.container, ...panes]) if (el) watcher.observe(el);
  const draw = () => {
    if (!pair || !boxes.length) return;
    const gl = r3.renderer, W = r3.container.clientWidth, H = r3.container.clientHeight;
    const ratio = r3.retro ? Math.min(1, LINES / Math.min(boxes[0].w, boxes[0].h)) : gl.getPixelRatio();
    if (Math.abs(gl.getPixelRatio() - ratio) > 1e-3) gl.setPixelRatio(ratio);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, W, H);
    gl.setClearColor(0x000000, 1);
    gl.clear();
    gl.setScissorTest(true);
    pair.forEach(({ env }, k) => {
      const { x, y, w, h } = boxes[k];
      r3.physics = env.p;
      r3.camera.aspect = w / h;
      r3.camera.updateProjectionMatrix();
      r3.sync();
      gl.setViewport(x, H - y - h, w, h);
      gl.setScissor(x, H - y - h, w, h);
      gl.render(r3.scene, r3.camera);
    });
    gl.setScissorTest(false);
    gl.setViewport(0, 0, W, H);
  };

  const dispose = () => {
    gone = true;
    watcher.disconnect();
    if (r3.render === draw) { delete r3.render; r3.resize(); } // back to the renderer's own
    drop();
  };
  ctx.tries(run.marks);
  ctx.label(next(0));
  try {
    await show();
  } catch (e) {
    dispose();
    throw e;
  }
  if (gone) return { frame() {}, dispose };
  r3.render = draw;

  return {
    frame(dt) {
      stick(); // even while there's nothing to answer: a stick held from before doesn't count
      if (phase === 'load') return;
      t += dt;
      if (phase === 'still') {
        if (t < STILL) return;
        phase = 'watch';
        t = 0;
        sfx.click();
      }
      for (owed += dt; owed >= pair[0].env.controlDt; owed -= pair[0].env.controlDt) for (const r of pair) r.step();
      if (phase === 'watch') {
        bar.style.width = `${Math.max(0, 1 - t / LIMIT) * 100}%`;
        if (t >= LIMIT) answer(null);
      } else if (phase === 'reveal' && t >= REVEAL) {
        if (!run.over) show().catch((e) => { console.error(e); ctx.finish(); });
        else { phase = 'load'; ctx.finish(); }
      }
    },
    dispose,
  };
}
