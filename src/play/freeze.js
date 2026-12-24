// Freeze: watch, time stops, tap where the orange dot will be one second later.
// The rules and the clips are in freeze.logic.js; this file plays the clips back
// and draws the marks on a flat canvas over the picture (every scene is flat and
// seen square on, so metres map straight to pixels).
import './freeze.css';
import { Rng } from '../core/rng.js';
import { unpack, rival } from './freeze.rival.js';
import { SCENES, ROUNDS, FPS, ANSWER, plan, prepareEnv, makeRound, mark, points } from './freeze.logic.js';

const LOOK = 0.6; // seconds the first frame stands still, so you can find the dot
const SHOW = 1.3; // seconds the answer stays up
const FOV = 40;
const ORANGE = '#ff9340', CYAN = '#00e5ff';
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export default async function start(ctx) {
  const { r3, sfx, el } = ctx;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const picture = r3.renderer.domElement;
  const hud = el.parentElement;
  const todo = plan(ctx.seed);
  el.innerHTML = '<canvas></canvas><button class="halt" aria-label="Pause" hidden>II</button>';
  const canvas = el.querySelector('canvas'), g = canvas.getContext('2d');
  const add = (cls, html) => { el.insertAdjacentHTML('beforeend', `<div class="${cls}">${html}</div>`); return el.lastElementChild; };

  let dead = false;
  let n = -1, now = null, next = null; // round number, the round on screen and the one ready to follow: {env, round}
  let phase = 'look', t = 0; // seconds into this phase
  let guess = null, total = 0, view = null, beep = 0;
  let aim = null, aimT = 0; // the crosshair for keys and gamepads, in metres
  let robot = null, theirs = null; // the robot playing along, and its guess (none if its file didn't load)
  fetch(`${import.meta.env?.BASE_URL ?? './'}policies/freeze-100.json`).then((r) => r.json()).then((l) => { robot = unpack(l); }).catch(() => {});
  const held = new Set();

  // ---- rounds -----------------------------------------------------------------
  // The next clip is made while you think about this one: nothing moves then.
  async function prepare(k, key = todo[k].key) {
    const env = await ctx.createEnv(SCENES[key].task);
    if (dead) return void env.p.dispose();
    prepareEnv(env, key);
    const { tint } = SCENES[key];
    if (tint) env.p.model.geom_rgba.set([1, 0.576, 0.25, 1], 4 * env.p.id('geom', tint));
    return { env, round: makeRound(env, key, new Rng(todo[k].seed)) };
  }
  function getNext() {
    if (n + 1 >= ROUNDS) return;
    // couldn't load it: another clip of this one
    prepare(n + 1).catch((e) => { console.warn(e); return prepare(n + 1, now.round.key); })
      .then((r) => { if (dead) r?.env.p.dispose(); else next = r; })
      .catch((e) => { console.warn(e); if (!dead) ctx.finish(); });
  }
  function show() {
    const old = now;
    now = next;
    next = null;
    n++;
    guess = aim = null;
    ctx.setupScene(now.env);
    old?.env.p.dispose();
    pose(0);
    layout();
    ctx.label(`Round ${n + 1} of ${ROUNDS}`);
    enter('look');
  }
  function enter(p) {
    phase = p;
    t = 0;
    // stopped time has no colour, except for what matters
    picture.style.filter = p === 'think' ? 'grayscale(1) brightness(0.75)' : '';
  }
  /** Put the body at clip frame k (in between frames too). */
  function pose(k) {
    const { env: { p }, round: { frames } } = now;
    const i = Math.min(frames.length - 1, Math.floor(k)), f = k - i;
    const a = frames[i], b = frames[Math.min(frames.length - 1, i + 1)];
    for (let j = 0; j < a.length; j++) p.data.qpos[j] = a[j] + (b[j] - a[j]) * f;
    p.forward();
    now.k = k;
  }

  // ---- the view: square on to the scene's plane, clear of the HUD ---------------
  function layout() {
    const s = SCENES[now.round.key], [cx, cy, hw, hh] = s.box;
    const W = r3.container.clientWidth, H = r3.container.clientHeight;
    const top = (hud.querySelector('.hud-top')?.getBoundingClientRect().bottom ?? 80) + 10;
    const board = hud.querySelector('.hud-board')?.getBoundingClientRect();
    const low = board?.height && board.top > H / 2; // phones: the board is under the picture
    const foot = low ? H - board.top + 10 : !ctx.touch && W < 920 ? 76 : 20, bottom = foot + (n === 0 ? 62 : 0); // the first round has a line of text there
    let right = 0;
    const scale = () => Math.min((W - right) / (2 * hw), (H - top - bottom) / (2 * hh));
    if (!low && board?.width && W / 2 + hw * scale() > board.left) right = W - board.left + 10;
    const k = scale(); // pixels per metre
    const x = cx + right / 2 / k, y = cy + (top - bottom) / 2 / k; // what the middle of the screen looks at
    const far = H / k / 2 / Math.tan((FOV * Math.PI) / 360);
    if (s.plane === 'xz') r3.setCamera({ pos: [x, -far, y], target: [x, 0, y], fov: FOV });
    else {
      r3.setCamera({ pos: [x, y, far], target: [x, y + 1e-3, 0], fov: FOV });
      r3.camera.up.set(0, 1, 0); // straight down needs its own idea of up
      r3.camera.lookAt(x, y, 0);
    }
    view = { W, H, k, x, y, top, foot };
    const ratio = r3.renderer.getPixelRatio();
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    canvas.classList.toggle('retro', !!r3.retro);
    draw();
  }
  const toPx = ([x, y]) => [view.W / 2 + (x - view.x) * view.k, view.H / 2 - (y - view.y) * view.k];
  const toPlane = (px, py) => [view.x + (px - view.W / 2) / view.k, view.y - (py - view.H / 2) / view.k];

  // ---- marks: whole pixels of the picture, no smooth edges -----------------------
  function draw() {
    const { round } = now, u = canvas.width / view.W, at = Math.floor(now.k);
    const size = (px) => Math.max(1, Math.round(px * u));
    const px = (p) => toPx(p).map((v) => Math.round(v * u));
    const disc = (p, r, color) => {
      const [x, y] = px(p);
      g.fillStyle = color;
      for (let j = -r; j <= r; j++) { const w = Math.round(Math.sqrt(r * r - j * j)); g.fillRect(x - w, y + j, 2 * w + 1, 1); }
    };
    const line = (a, b, width, color, dash = 0) => {
      const [x0, y0] = px(a), [x1, y1] = px(b), steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      g.fillStyle = color;
      for (let i = 0; i <= steps; i++) if (!dash || i % (2 * dash) < dash) g.fillRect(Math.round(x0 + ((x1 - x0) * i) / steps - width / 2), Math.round(y0 + ((y1 - y0) * i) / steps - width / 2), width, width);
    };
    const cross = (p) => {
      const [x, y] = px(p), r = size(13), w = size(3);
      for (const [c, e] of [['#000', size(2)], ['#fff', 0]]) {
        g.fillStyle = c;
        g.fillRect(x - r - e, y - Math.floor(w / 2) - e, 2 * r + 1 + 2 * e, w + 2 * e);
        g.fillRect(x - Math.floor(w / 2) - e, y - r - e, w + 2 * e, 2 * r + 1 + 2 * e);
      }
    };
    const diamond = (p) => {
      const [x, y] = px(p), r = size(9);
      for (const [c, q] of [['#000', r + size(3)], [CYAN, r]]) {
        g.fillStyle = c;
        for (let j = -q; j <= q; j++) g.fillRect(x - q + Math.abs(j), y + j, 2 * (q - Math.abs(j)) + 1, 1);
      }
    };
    g.clearRect(0, 0, canvas.width, canvas.height);
    // where it has been: dots that fade with age
    const seen = Math.min(at, round.freeze);
    for (let i = seen - 3; i >= Math.max(0, seen - 30); i -= 3) {
      g.globalAlpha = 1 - (seen - i) / 34;
      disc(round.track[i], size(3), ORANGE);
    }
    g.globalAlpha = 1;
    // where it went
    for (let i = round.freeze; i < at; i++) line(round.track[i], round.track[i + 1], size(4), ORANGE);
    const here = mark(now.env.p, SCENES[round.key]);
    if (phase === 'show' && guess) line(guess, here, size(3), '#fff', size(6));
    if (guess) cross(guess);
    if (phase === 'show' && theirs) diamond(theirs);
    const beat = phase === 'think' && !calm ? 2 * Math.abs(Math.sin(t * 5)) : 0;
    const ring = phase === 'look' && !calm ? Math.max(0, 1 - t / 0.4) * 60 : 0; // closes in on the dot
    if (ring > 0) { const [x, y] = px(here), r = size(12 + ring); g.strokeStyle = ORANGE; g.lineWidth = size(3); g.strokeRect(x - r, y - r, 2 * r, 2 * r); }
    disc(here, size(11 + beat), '#000');
    disc(here, size(8 + beat), ORANGE);
    if (aim && phase === 'think') cross(aim);
  }

  // ---- answers --------------------------------------------------------------------
  function freeze() {
    pose(now.round.freeze);
    enter('think');
    beep = 0;
    sfx.drop();
    if (!calm) { const f = add('flash', ''); f.addEventListener('animationend', () => f.remove()); }
    if (n === 0) {
      const ask = add('ask', `Where will it be in 1 second?${ctx.touch ? '' : '<small>Click, or arrow keys and Enter</small>'}`);
      ask.style.bottom = `${view.foot}px`;
    }
    if (keys) aim = [...now.round.track[now.round.freeze]];
    getNext();
  }
  function answer(p) {
    if (phase !== 'think') return;
    guess = p;
    aim = null;
    if (p) sfx.click();
    el.querySelector('.ask')?.remove();
    enter('run');
  }
  function reveal() {
    pose(now.round.frames.length - 1);
    enter('show');
    const got = points(now.round, guess);
    theirs = robot && rival(robot, now.round);
    const bot = theirs ? `<small class="bot">Robot +${points(now.round, theirs)}</small>` : '';
    const word = !guess ? 'Too slow' : got >= 95 ? 'Spot on!' : '';
    const pop = add('pts', `+${got}${word && `<small>${word}</small>`}${bot}`);
    // beside the dot, on the side that hides neither the guesses nor the HUD
    const [x, y] = toPx(now.round.track.at(-1)), w = pop.offsetWidth / 2, h = pop.offsetHeight / 2;
    const marks = [guess, theirs].filter(Boolean).map((p) => toPx(p));
    const spots = [[0, -1], [0, 1], [-1, 0], [1, 0]].map(([a, b]) => {
      const X = Math.max(w + 4, Math.min(view.W - w - 4, x + a * (w + 22))), Y = Math.max(view.top + h, Math.min(view.H - h - 4, y + b * (h + 22)));
      return { X, Y, hides: [[x, y], ...marks].filter(([p, q]) => Math.abs(p - X) < w + 14 && Math.abs(q - Y) < h + 14).length };
    });
    const spot = spots.reduce((a, b) => (b.hides < a.hides ? b : a));
    pop.style.left = `${spot.X}px`;
    pop.style.top = `${spot.Y}px`;
    if (got >= 95) sfx.solved();
    else if (got) sfx.points(Math.round(got / 8));
    else sfx.drop();
    total += got;
    ctx.score(total);
  }

  let keys = false; // playing with the arrow keys
  let pressed = false; // the gamepad's A button
  ctx.onTap(({ nx, ny }) => {
    keys = false;
    if (phase === 'show' && t > 0.6) t = SHOW; // no need to wait
    // sooner than anyone can see that it stopped: that tap was for the moving picture
    if (phase === 'think' && t > 0.12) answer(toPlane(((nx + 1) / 2) * view.W, ((1 - ny) / 2) * view.H));
  });
  ctx.onPress((code) => {
    const go = code === 'Enter' || code === 'Space';
    if (!KEYS[code] && !go) return;
    if (KEYS[code]) held.add(code);
    if (phase === 'think' && go && aim) return answer(aim);
    if (!aim && phase === 'think') aim = [...now.round.track[now.round.freeze]];
    keys = true;
    aimT = 0;
  });
  next = await prepare(0);
  if (!el.isConnected) { next.env.p.dispose(); return { frame() {} }; } // left or restarted while it loaded: the picture is somebody else's now

  const up = (e) => held.delete(e.code);
  const letGo = () => held.clear();
  addEventListener('keyup', up);
  addEventListener('blur', letGo);
  const resized = () => { if (!dead) layout(); };
  addEventListener('resize', resized);
  // The shell has a pause button only for games with on-screen controls: press Esc for them.
  const halt = el.querySelector('.halt');
  halt.hidden = !ctx.touch;
  halt.onclick = () => { for (const type of ['keydown', 'keyup']) dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape' })); };

  ctx.time(1); // before the shell measures the HUD
  show();
  const raf = requestAnimationFrame(resized); // again once the shell has filled in the HUD

  return {
    frame(dt) {
      t += dt;
      halt.hidden = !ctx.touch;
      const { round } = now, left = ANSWER - t;
      if (phase === 'look' && t >= LOOK) enter('watch');
      else if (phase === 'watch') {
        if (t * FPS >= round.freeze) freeze();
        else pose(t * FPS);
      } else if (phase === 'think') {
        const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected);
        const [sx, sy] = [0, 1].map((i) => (Math.abs(pad?.axes[i] ?? 0) > 0.2 ? pad.axes[i] : 0));
        if (sx || sy) aim ??= [...round.track[round.freeze]];
        else if (!held.size) aimT = 0;
        if (aim && (held.size || sx || sy)) {
          aimT += dt;
          const v = ((140 + 600 * Math.min(1, aimT / 0.6)) * dt) / view.k;
          for (const c of held) { aim[0] += KEYS[c][0] * v; aim[1] -= KEYS[c][1] * v; }
          aim[0] += sx * v;
          aim[1] -= sy * v;
          const [lo, hi] = [toPlane(10, view.H - 10), toPlane(view.W - 10, view.top)]; // stay in the picture
          aim = aim.map((a, i) => Math.max(lo[i], Math.min(hi[i], a)));
        }
        if (left <= 2 - beep && left > 0) { beep++; sfx.tick(); }
        const press = !!pad?.buttons[0]?.pressed;
        if (press && !pressed && aim) answer(aim);
        pressed = press;
        if (left <= 0) answer(null);
      } else if (phase === 'run') {
        const k = round.freeze + t * FPS;
        if (k >= round.frames.length - 1) reveal();
        else pose(k);
      } else if (phase === 'show' && t >= SHOW) {
        if (n === ROUNDS - 1) ctx.finish();
        else if (next) { el.querySelector('.pts')?.remove(); show(); }
      }
      if (phase === 'think') ctx.time(left / ANSWER, `${Math.max(0, left).toFixed(1)} s left`);
      else ctx.time(1);
      draw();
    },
    dispose() {
      dead = true;
      cancelAnimationFrame(raf);
      removeEventListener('keyup', up);
      removeEventListener('blur', letGo);
      removeEventListener('resize', resized);
      picture.style.filter = '';
      now?.env.p.dispose();
      next?.env.p.dispose();
      now = next = null;
    },
  };
}
