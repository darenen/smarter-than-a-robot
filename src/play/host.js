// The shared shell for the arcade games in src/play: loading, HUD, live robot
// board, countdown, pause, restart, touch controls and clean-up. A game only
// supplies its rules and its picture.
//
// Each game is up to five files:
//   <id>.info.js   what the menu needs: name, goal, controls, robot board (plain data, no imports of three or CSS)
//   <id>.logic.js  the rules, no DOM: runs the same in the browser and in tools/sim_<id>.mjs
//   <id>.js        default export: async start(ctx) -> { frame(dt), dispose?() }
//   <id>.css       only if it needs its own styles (imported by <id>.js)
//   tools/sim_<id>.mjs, tools/test_<id>.mjs   measured players and robots; quick checks
//
// ctx, handed to start():
//   seed, rng               this run's seed and a seeded Rng
//   r3                      the MjRenderer (setCamera, addHelper, camera, scene...)
//   getEnv(taskId)          a cached benchmark env (don't dispose it)
//   createEnv(taskId)       a fresh env of your own (dispose with env.p.dispose())
//   setupScene(env)         draw that env
//   loadPolicy(taskId, step), policies   the robots trained for this site
//   action()                the controls as numbers, one per info.controls entry (keys, pad, touch)
//   onPress(fn)             fn(code) for every fresh key or touch button
//   onTap(fn)               fn({x, y, nx, ny}) for a click or tap on the picture (px, and -1..1 with y up)
//   el                      an empty full-screen layer above the picture for your own HTML
//   score(n)                your score so far: updates the HUD and the board, calls out robots you pass
//   time(fraction, text)    the bar at the top (fraction left), or time(null) to hide it
//   tries(list)             instead of a clock: one box per try, 'hit' | 'miss' | null (still to come)
//   label(text)             a short line under your score
//   toast(text), sfx        a call-out; sounds
//   touch                   on-screen controls are showing
//   finish()                the run is over; ctx.score's last value is the result
// frame(dt) runs once per animation frame while playing (dt in seconds, never
// while paused or counting down); the shell draws the picture afterwards.

import { boardRows } from '../game/games.js';
import { Rng } from '../core/rng.js';
import { mountTouchControls, prefersTouch } from '../ui/touch.js';

// A game you leave while it loads still finishes loading, and sets up its scene
// when it does. Whoever draws next waits for that, or it would paint over them.
let loading = null;
export const sceneFree = () => loading;

/**
 * Play one run. Resolves with {suite:'play', score, seed} or null if you quit;
 * never, if you leave the page. `d`: what main.js lends us (see arcadeRun there).
 */
export async function playCustom(info, d) {
  const { $app, input, sfx, esc, r3, board, player, best } = d;
  const fmt = info.fmt ?? ((v) => String(Math.round(v)));
  const seed = d.seed ?? (Math.random() * 2 ** 31) >>> 0;
  input.enabled = true;
  const loadingHTML = `<div class="loading"><div><div class="spinner"></div><div class="display">Loading ${esc(info.name)}…</div></div></div>`;
  const stillUp = d.setScreen(loadingHTML, { playing: true });
  const controls = info.controls ?? [];
  input.setControls(controls);
  input.setRemap(null);

  const state = { score: 0, over: false, paused: false, running: false, done: false, passed: 0 };
  const presses = [], taps = [];
  let game = null, raf = 0, unTouch = null;
  let resolve;
  const result = new Promise((r) => (resolve = r));

  let start;
  try {
    ({ default: start } = await info.load());
    await sceneFree();
  } catch (e) {
    return stillUp() ? d.loadFailed(info.name, e) : result;
  }
  if (!stillUp()) return result; // you left the page

  d.setScreen(`<div class="play-tap" id="tap"></div><div class="play-layer play-${info.id}" id="layer"></div><div class="hud">
    <div class="hud-top">
      <div class="hud-box hud-title"><span class="name">${esc(info.name)}</span></div>
      <div class="hud-box hud-time" id="clock" hidden><div class="row" style="justify-content:space-between"><span class="small muted">TIME</span><span class="small" id="tlabel"></span></div><div class="bar"><i id="tbar"></i></div></div>
      <div class="hud-box play-tries" id="tries" hidden></div>
      <div class="hud-box hud-score play-score"><div class="line"><span class="you">SCORE</span><span></span><span class="num" id="ynum">${fmt(0)}</span></div><div class="small muted" id="plabel" hidden></div></div>
    </div>
    <div class="hud-box hud-board" id="board"></div>
    <div class="hud-bottom">
      <div class="hud-box hud-keys">${d.keysHTML ?? ''}</div>
      <div class="hud-box hud-hint"><kbd>Esc</kbd> pause · <kbd>R</kbd> restart</div>
    </div>
  </div>${loadingHTML}<div id="overlay"></div>`, { playing: true });
  const $ = (s) => $app.querySelector(s);
  const overlay = $('#overlay'), els = { ynum: $('#ynum'), tbar: $('#tbar'), tlabel: $('#tlabel'), clock: $('#clock'), tries: $('#tries'), label: $('#plabel'), board: $('#board') };

  const toast = (text) => {
    overlay.querySelector('.toast')?.remove();
    overlay.insertAdjacentHTML('beforeend', `<div class="toast" role="status">${esc(text)}</div>`);
    const t = overlay.lastElementChild;
    setTimeout(() => t.remove(), 1900);
  };
  const shown = best > 0 ? [...board, { name: 'Your best', value: best, mine: true }].sort((a, b) => b.value - a.value) : board;
  const drawBoard = () => {
    els.board.innerHTML = '<div class="small muted">HIGH SCORES</div>' + boardRows(shown, state.score, player).map((row) => (row.gap
      ? '<div class="brow gap" aria-hidden="true">⋯</div>'
      : `<div class="brow${row.you ? ' you' : ''}${row.human ? ' human' : ''}${row.mine ? ' mine' : ''}"><span>${esc(row.name)}</span><b>${fmt(row.value)}</b></div>`)).join('');
  };
  // the board and the call-outs go under the HUD's boxes, which wrap on phones
  const placeBoard = () => {
    const under = ($('.hud-top')?.getBoundingClientRect().bottom ?? 110) + 10;
    els.board.style.top = `${under}px`;
    overlay.style.setProperty('--under-hud', `${Math.max(92, under)}px`);
  };

  const ctx = {
    seed, rng: new Rng(seed), r3, sfx, toast,
    el: $('#layer'),
    getEnv: d.getEnv, createEnv: d.createEnv, loadPolicy: d.loadPolicy, policies: d.policies,
    setupScene: (env) => d.setupScene(r3, env),
    action: () => input.action(),
    onPress: (fn) => presses.push(fn),
    onTap: (fn) => { taps.push(fn); $('#tap').classList.add('on'); },
    get touch() { return !!unTouch || d.touch(); },
    score(n) {
      if (n === state.score) return;
      const up = n > state.score;
      state.score = n;
      els.ynum.textContent = fmt(n);
      if (up) {
        els.ynum.classList.remove('pop');
        void els.ynum.offsetWidth; // restart the animation
        els.ynum.classList.add('pop');
      }
      drawBoard();
      const below = board.filter((b) => b.value < n).length;
      if (below > state.passed) toast(below < board.length ? `Passed ${board[board.length - below].name}` : 'Top of the board!');
      state.passed = below;
    },
    time(fraction, text = '') {
      els.clock.hidden = fraction === null;
      if (fraction === null) return;
      els.tbar.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
      els.tlabel.textContent = text;
    },
    tries(list) {
      els.tries.hidden = false;
      els.tries.innerHTML = list.map((t, i) => `<i class="${t ?? ''}" role="img" aria-label="try ${i + 1}: ${t ?? 'to come'}"></i>`).join('');
    },
    label(text) { els.label.hidden = !text; els.label.textContent = text ?? ''; },
    finish() {
      if (state.over || !state.running) return;
      state.running = false;
      state.done = true;
      setTimeout(() => end({ suite: 'play', score: state.score, seed }), 600);
    },
  };

  const addTouch = () => {
    if (unTouch || !controls.length) return;
    $('.hud').classList.add('touch-mode');
    unTouch = mountTouchControls($('.hud'), input, controls, { metaworld: false, camera: false, fine: false });
    placeBoard();
  };
  const onFirstTouch = (e) => { if (e.pointerType === 'touch') addTouch(); };
  addEventListener('pointerdown', onFirstTouch);
  if (d.touch() || prefersTouch()) addTouch();
  const hudSize = new ResizeObserver(placeBoard);
  hudSize.observe($('.hud-top'));
  $('#tap').addEventListener('pointerdown', (e) => {
    if (!state.running || state.paused) return;
    const b = r3.renderer?.domElement?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const x = e.clientX, y = e.clientY;
    for (const fn of taps) fn({ x, y, nx: ((x - b.left) / b.width) * 2 - 1, ny: 1 - ((y - b.top) / b.height) * 2 });
  });
  const unKey = input.onKey((code) => {
    if (state.done) return; // the result is on its way: a late R would throw the score away
    if (code === 'Escape') return togglePause();
    if (code === 'KeyR' && !state.paused && !controls.some((c) => [...(c.neg ?? []), ...(c.pos ?? []), ...(c.toggle ?? [])].includes('KeyR'))) return restart();
    if (state.running && !state.paused) for (const fn of presses) fn(code);
  });
  const onHide = () => { if (document.hidden && !state.paused && !state.over && !state.done) togglePause(); };
  document.addEventListener('visibilitychange', onHide);

  function close() {
    if (state.over) return false;
    state.over = true;
    cancelAnimationFrame(raf);
    unKey();
    unTouch?.();
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pointerdown', onFirstTouch);
    hudSize.disconnect();
    d.onCancel(null);
    try { game?.dispose?.(); } catch (e) { console.warn(e); }
    r3.setInset(null);
    r3.setSquare(false);
    return true;
  }
  function end(value) { if (close()) resolve(value); }
  function restart() {
    if (!close()) return;
    playCustom(info, { ...d, seed: null, quick: true }).then(resolve);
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

  drawBoard();
  const starting = start(ctx).then((g) => {
    if (state.over) g?.dispose?.(); // you quit while it loaded
    else game = g;
  });
  loading = starting.catch(() => {});
  try {
    await Promise.race([starting, result]); // or you quit first
  } catch (e) {
    return close() ? d.loadFailed(info.name, e) : result;
  }
  if (state.over) return result;
  $('.loading').remove();
  placeBoard();

  let last = performance.now();
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (state.running && !state.paused) game.frame(dt);
    if (state.over) return;
    r3.sync();
    r3.render();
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
    overlay.innerHTML = `<div class="countdown"><span>${d.quick ? 'Ready?' : n}</span><p>${esc(info.goal)}</p>${info.note && !d.quick ? `<p class="how">${esc(info.note)}</p>` : ''}</div>`;
    sfx.tick();
    n--;
    setTimeout(tick, d.quick ? 650 : 900);
  };
  tick();
  return result;
}
