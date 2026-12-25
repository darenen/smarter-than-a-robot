// Plays the games in this folder: loading, HUD, live robot board, countdown,
// pause, restart, touch controls and clean-up, on a plain 2D canvas over the
// 3D stage. A game file's default export is:
//   fps, speed        steps a second, and how much slower you play it (1 if left out)
//   aspect            width / height of its picture, or null to fill the window
//   art               its sheet in public/other/ (tools/pack_art.py), if it has one
//   create(rng)       a new run: {step(action), t, limit, score, done, events}
//   act(controls, t, run)  the player's controls (-1..1 each) as one action
//   draw(g, run, view)   view: {w, h, f: how far between two steps, low, art, help: a person is playing}
//   status(run), ending(run)   a short line under the score, and at the end (green if run.won, .landed or .lap)
//   untimed, clock(run)        no time bar, or how much of it is left (steps left if neither)
//   randomize(run, rng)        what the benchmark itself can change in training (Train mode)
//   pilot()           a player for the home screen's background, for games on it: (run) -> action
// `events` are names of sounds in ui/sfx.js, for what happened in the last step.

import { boardRows } from '../game/games.js';
import { Rng } from '../core/rng.js';
import { remember } from '../core/remember.js';
import { augment } from '../game/augment.js';
import { mountTouchControls, prefersTouch } from '../ui/touch.js';

const BASE = import.meta.env?.BASE_URL ?? './';
const sheets = new Map();
/** A sheet of pictures: {draw(g, name, x, y, w, h)}. */
export const loadArt = (name) => remember(sheets, name, async () => {
  const img = new Image();
  img.src = `${BASE}other/${name}.png`;
  const [r] = await Promise.all([fetch(`${BASE}other/${name}.json`), img.decode()]);
  if (!r.ok) throw new Error(`other/${name}.json: ${r.status}`);
  const at = await r.json();
  return { draw(g, pic, x, y, w, h) { g.drawImage(img, ...at[pic], x, y, w, h); } };
});

/**
 * Play one run. Resolves with {suite: 'other', score, seed, steps}, or null if you
 * quit; never, if you leave the page. `d` is what main.js lends us (see ioPlay).
 */
export async function playOther(task, d) {
  const { $app, input, sfx, esc, board, player, best, fmt } = d;
  const seed = d.seed ?? (Math.random() * 2 ** 31) >>> 0;
  input.enabled = true;
  const loadingHTML = `<div class="loading"><div><div class="spinner"></div><div class="display">Loading ${esc(task.name)}…</div></div></div>`;
  const stillUp = d.setScreen(loadingHTML, { playing: true });
  const never = new Promise(() => {});
  let def, art;
  try {
    ({ default: def } = await task.load());
    if (def.art) art = await loadArt(def.art);
  } catch (e) {
    return stillUp() ? d.loadFailed(task.name, e) : never;
  }
  if (!stillUp()) return never; // you left the page

  input.setControls(task.controls);
  input.setRemap(null);
  const run = def.create(new Rng(seed));
  if (d.train) def.randomize?.(run, new Rng(seed + 1));
  const state = { shown: null, over: false, paused: false, running: false, done: false, passed: board.filter((b) => b.value < 0).length };
  let raf = 0, unTouch = null, unTrain = null, resolve;
  const result = new Promise((r) => (resolve = r));

  d.setScreen(`<canvas class="flat${d.retro ? ' retro' : ''}" id="flat"></canvas><div class="hud flat-hud">
    <div class="hud-top">
      <div class="hud-box hud-title"><span class="name">${esc(task.name)}</span>${d.train ? '<span class="you small" id="aug"></span>' : ''}</div>
      <div class="hud-box hud-time" id="clock"${def.untimed ? ' hidden' : ''}><div class="row" style="justify-content:space-between"><span class="small muted">TIME</span></div><div class="bar"><i id="tbar"></i></div></div>
      <div class="hud-box hud-score flat-score"><div class="line"><span class="you">SCORE</span><span></span><span class="num" id="ynum">${fmt(0)}</span></div><div class="small muted" id="plabel"></div></div>
    </div>
    <div class="hud-box hud-board" id="board"></div>
    <div class="hud-bottom">
      <div class="hud-box hud-keys">${d.keysHTML}</div>
      <div class="hud-box hud-hint"><kbd>Esc</kbd> pause · <kbd>R</kbd> restart${(def.speed ?? 1) === 1 ? '' : `<br/>speed ${def.speed}×`}</div>
    </div>
  </div><div id="overlay"></div>`, { playing: true });
  const $ = (s) => $app.querySelector(s);
  const canvas = $('#flat'), g = canvas.getContext('2d');
  const hud = $('.hud'), overlay = $('#overlay');
  const els = { ynum: $('#ynum'), tbar: $('#tbar'), label: $('#plabel'), board: $('#board') };

  const toast = (text) => {
    overlay.querySelector('.toast')?.remove();
    overlay.insertAdjacentHTML('beforeend', `<div class="toast" role="status">${esc(text)}</div>`);
    const t = overlay.lastElementChild;
    setTimeout(() => t.remove(), 1900);
  };
  const rivals = best !== null ? [...board, { name: 'Your best', value: best, mine: true }].sort((a, b) => b.value - a.value) : board;
  /** The score, the board and a call-out for each robot you pass, when the score you see changes. */
  const showScore = () => {
    const text = fmt(run.score);
    if (text === state.shown) return;
    const first = state.shown === null;
    state.shown = text;
    els.ynum.textContent = text;
    els.board.innerHTML = '<div class="small muted">HIGH SCORES</div>' + boardRows(rivals, run.score, player).map((row) => (row.gap
      ? '<div class="brow gap" aria-hidden="true">⋯</div>'
      : `<div class="brow${row.you ? ' you' : ''}${row.mine ? ' mine' : ''}"><span>${esc(row.name)}</span><b>${fmt(row.value)}</b></div>`)).join('');
    const below = board.filter((b) => b.value < run.score).length;
    if (below > state.passed && !first) toast(below < board.length ? `Passed ${board[board.length - below].name}` : 'Top of the board!');
    state.passed = Math.max(state.passed, below); // a score that dips and climbs back doesn't pass them again
  };

  // Where the picture goes: a square one fills the height with the HUD beside
  // it, others fit under the HUD, clear of the board and the controls.
  let box = { x: 0, y: 0, w: innerWidth, h: innerHeight, low: 0 };
  const fit = () => {
    const W = innerWidth, H = innerHeight, a = def.aspect;
    const side = a ? (W - H * a) / 2 : 0;
    const sides = side >= 190;
    hud.classList.toggle('maze-sides', sides); // the maze's layout for wide screens
    hud.style.setProperty('--side', `${Math.floor(side)}px`);
    const under = $('.hud-top').getBoundingClientRect().bottom + 8;
    els.board.style.top = `${under}px`;
    overlay.style.setProperty('--under-hud', `${sides ? 60 : Math.max(92, under)}px`);
    const rect = (s) => { const r = $(s)?.getBoundingClientRect(); return r?.height ? r : null; };
    const sticks = Math.min(rect('.tcluster.left')?.top ?? H, rect('.tcluster.right')?.top ?? H);
    if (!a) box = { x: 0, y: 0, w: W, h: H, low: W < H && unTouch ? H - Math.min(sticks, rect('#board')?.top ?? H) : 0 }; // keep clear of the board too
    else if (sides) box = { x: side, y: 0, w: H * a, h: H, low: 0 };
    else {
      const b = rect('#board'), beside = b && b.top < H / 2 && b.left > W / 2;
      const right = beside ? b.left - 10 : W;
      const bottom = unTouch ? (W < H ? Math.min(sticks, beside || !b ? H : b.top) - 10 : H - 4) : (rect('.hud-bottom')?.top ?? H) - 10;
      const w = Math.min(right, (bottom - under) * a), h = w / a;
      box = { x: (right - w) / 2, y: under + Math.max(0, W < H ? 0 : (bottom - under - h) / 2), w, h, low: 0 };
    }
    // big pixels: about 400 lines, scaled up; otherwise the screen's own
    const px = d.retro ? 1 / Math.max(1, Math.round(Math.min(box.w, box.h) / 400)) : Math.min(2, devicePixelRatio || 1);
    Object.assign(canvas.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    canvas.width = Math.max(1, Math.round(box.w * px));
    canvas.height = Math.max(1, Math.round(box.h * px));
    box.px = px;
    draw(1);
  };
  const draw = (f) => {
    g.setTransform(box.px, 0, 0, box.px, 0, 0);
    g.imageSmoothingEnabled = true;
    g.globalAlpha = 1;
    def.draw(g, run, { w: box.w, h: box.h, low: box.low, f, art, help: true });
  };
  const status = () => {
    els.label.textContent = def.status?.(run) ?? '';
    if (!def.untimed) els.tbar.style.width = `${100 * (def.clock?.(run) ?? 1 - run.t / run.limit)}%`;
  };

  const addTouch = () => {
    if (unTouch) return;
    hud.classList.add('touch-mode');
    unTouch = mountTouchControls(hud, input, task.controls, { camera: false, fine: false });
    fit();
  };
  const onFirstTouch = (e) => { if (e.pointerType === 'touch') addTouch(); };
  addEventListener('pointerdown', onFirstTouch);
  const resized = new ResizeObserver(fit);
  resized.observe($('.hud-top'));
  addEventListener('resize', fit);
  const unKey = input.onKey((code) => {
    if (state.done) return; // the result is on its way: a late R would throw the score away
    if (code === 'Escape') togglePause();
    else if (code === 'KeyR' && !state.paused) restart();
  });
  const onHide = () => { if (document.hidden && !state.paused && !state.over && !state.done) togglePause(); };
  document.addEventListener('visibilitychange', onHide);

  function close() {
    if (state.over) return false;
    state.over = true;
    cancelAnimationFrame(raf);
    unKey();
    unTouch?.();
    unTrain?.();
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pointerdown', onFirstTouch);
    removeEventListener('resize', fit);
    resized.disconnect();
    d.onCancel(null);
    return true;
  }
  function end(value) { if (close()) resolve(value); }
  function restart() {
    if (close()) playOther(task, { ...d, seed: null, quick: true }).then(resolve);
  }
  function togglePause() {
    if (state.over) return;
    state.paused = !state.paused;
    if (!state.paused) { overlay.innerHTML = ''; document.activeElement?.blur?.(); return; }
    overlay.innerHTML = `<div class="modal"><div class="sheet"><h2>Paused</h2><div class="row">
      <button class="btn" id="resume">Resume</button><button class="btn ghost" id="restart">Restart</button><button class="btn ghost" id="quit">Quit</button></div></div></div>`;
    overlay.querySelector('#resume').onclick = togglePause;
    overlay.querySelector('#restart').onclick = restart;
    overlay.querySelector('#quit').onclick = () => end(null);
    d.asDialog(overlay.querySelector('.modal'));
    overlay.querySelector('#resume').focus();
  }
  // leaving the page (Back) drops the run: no result screen pops up later
  d.onCancel(() => close());

  showScore();
  status();
  if (d.touch() || prefersTouch()) addTouch();
  fit();
  if (d.train) unTrain = augment(canvas, { ...d.train, rng: new Rng(seed + 2), tag: $('#aug'), waiting: () => !state.running || state.paused });

  const rate = def.fps * (def.speed ?? 1);
  let last = performance.now(), due = 0;
  const loop = (now) => {
    if (state.over) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!state.running || state.paused) return;
    due += dt * rate;
    while (due >= 1 && !run.done) {
      due--;
      run.step(def.act(input.action(), run.t, run));
      for (const e of run.events) sfx[e]?.(Math.floor(run.score));
      showScore();
      status();
    }
    if (run.done) {
      due = 1;
      state.running = false;
      state.done = true;
      const good = run.won || run.landed || run.lap;
      overlay.innerHTML = `<div class="banner${good ? '' : ' bad'}" role="status">${esc(def.ending(run))}</div>`;
      if (!good) sfx.drop();
      setTimeout(() => end({ suite: 'other', score: run.score, seed, steps: run.t }), 1100);
    }
    draw(Math.min(1, due));
  };
  raf = requestAnimationFrame(loop);

  let n = d.quick ? 1 : 3;
  const tick = () => {
    if (state.over) return;
    if (state.paused) return void setTimeout(tick, 150);
    if (n === 0) {
      sfx.go();
      overlay.innerHTML = '<div class="countdown"><span>GO!</span></div>';
      setTimeout(() => overlay.querySelector('.countdown')?.remove(), 700);
      state.running = true;
      return;
    }
    overlay.innerHTML = `<div class="countdown"><span>${d.quick ? 'Ready?' : n}</span><p>${esc(task.goal)}</p>${d.quick ? '' : `<p class="how">${esc(d.how ?? task.note)}</p>`}</div>`;
    sfx.tick();
    n--;
    setTimeout(tick, d.quick ? 650 : 900);
  };
  tick();
  return result;
}
