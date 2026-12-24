// Soccer: the picture and the controls. The rules are in soccer.logic.js.
import * as THREE from 'three';
import './soccer.css';
import { getMujoco } from '../core/mujoco.js';
import { Physics } from '../core/physics.js';
import { SawyerEnv } from '../envs/metaworld/sawyer.js';
import { MW_TASKS } from '../envs/metaworld/tasks.js';
import { Shootout, withKeeper, SHOTS, STEP, SPEED } from './soccer.logic.js';

const MODELS = `${import.meta.env?.BASE_URL ?? './'}models/mw/`;
const SAY = { goal: 'Goal!', saved: 'Saved!', post: 'Off the post!', wide: 'Wide!', soft: 'Too soft!', late: 'Too slow!' };
// Behind the ball and high up: any lower and the arm hides the shot. Phones held
// upright stand further back, with the shot above the buttons.
const WIDE = { pos: [0, 0.58, 1.1], target: [0, 0.735, 0], fov: 30 };
const TALL = { pos: [0, 0.54, 1.12], target: [0, 0.66, 0], fov: 45 };

// soccer-v3 with a keeper added to its model, so it can't be the shell's shared
// env. Compiling it takes about a second, so it is kept for a while after a run:
// playing again is instant, and leaving for good still frees it.
let kept = null, users = 0, freeing = 0; // two users: restarted while it still loaded
async function borrowEnv() {
  clearTimeout(freeing);
  users++;
  const mine = (kept ??= loadEnv());
  try { return await mine; } catch (e) { users--; if (kept === mine) kept = null; throw e; }
}
function returnEnv() {
  clearTimeout(freeing);
  if (--users) return;
  freeing = setTimeout(() => { const k = kept; kept = null; k?.then((env) => env.p.dispose()); }, 60000);
}

async function loadEnv() {
  const get = async (f, as) => { const r = await fetch(MODELS + f); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r[as](); };
  const [mj, manifest, xml] = await Promise.all([getMujoco(), get('manifest.json', 'json'), get('soccer-v3.xml', 'text')]);
  const cfg = manifest['soccer-v3'];
  const files = await Promise.all(cfg.assets.map(async (a) => [a, new Uint8Array(await get(`assets/${a}`, 'arrayBuffer'))]));
  return new SawyerEnv(Physics.fromXml(mj, withKeeper(xml), Object.fromEntries(files)), MW_TASKS.find((t) => t.id === 'soccer-v3'), cfg);
}

/** A flat arrow on the table that fills up with power, and goes red when the arm starts to shake. */
function aimArrow() {
  const FROM = 0.036, SHAFT = 0.085, HEAD = 0.034; // m
  const group = new THREE.Group();
  const flat = (color, opacity, z) => new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 * z });
  const bar = new THREE.PlaneGeometry(0.014, 1).translate(0, 0.5, 0); // grows along +y
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.018, 0, 0, 0.018, 0, 0, 0, HEAD, 0], 3));
  const base = flat(0xffffff, 0.55, 1), fill = flat(0xff9340, 1, 2);
  const mesh = (geo, mat, y, len = 1, order = 3) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.scale.y = len; m.renderOrder = order; group.add(m); return m; };
  mesh(bar, base, FROM, SHAFT);
  mesh(tri, base, FROM + SHAFT);
  const power = mesh(bar, fill, FROM, 0.0001, 4), tip = mesh(tri, fill, FROM + SHAFT, 1, 4);
  return {
    group,
    show(ball, degrees, charge, red) {
      group.position.set(ball[0], ball[1], 0.002);
      group.rotation.z = (-degrees * Math.PI) / 180;
      power.scale.y = Math.max(0.0001, SHAFT * Math.min(1, charge));
      tip.visible = charge >= 1;
      fill.color.setHex(red ? 0xff5468 : 0xff9340);
    },
  };
}

/** Grass on the table, and lines that move with the goal: the goal line and the box in front of it. */
function pitch() {
  const group = new THREE.Group(), lines = new THREE.Group();
  const stripes = new THREE.DataTexture(new Uint8Array([46, 112, 58, 255, 40, 99, 51, 255]), 2, 1);
  stripes.wrapS = THREE.RepeatWrapping;
  stripes.repeat.x = 6;
  stripes.needsUpdate = true;
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.76), new THREE.MeshLambertMaterial({ map: stripes }));
  grass.position.set(0, 0.6, 0.0006);
  grass.receiveShadow = true;
  const white = new THREE.MeshLambertMaterial({ color: 0xd8e8d8 });
  const line = (x, y, w, h) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), white); m.position.set(x, y, 0.0012); m.receiveShadow = true; lines.add(m); };
  line(0, -0.064, 1.36, 0.004);
  line(0, -0.144, 0.324, 0.004);
  for (const x of [-0.16, 0.16]) line(x, -0.104, 0.004, 0.08);
  group.add(grass, lines);
  return { group, lines };
}

export default async function start(ctx) {
  const { r3, sfx } = ctx;
  const env = await borrowEnv();
  if (!ctx.el.isConnected) { returnEnv(); return { frame() {} }; } // left or restarted while it loaded: arm and picture are somebody else's now
  const game = new Shootout(env, ctx.rng);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  r3.setModel(env.p, { modelCameras: false, freeCams: [{ name: 'Behind the ball', ...WIDE }], showSite: () => false });
  r3.setSquare(false);
  r3.setInset(null);

  const field = pitch();
  r3.addHelper(field.group, () => field.lines.position.set(game.goal[0], game.goal[1], 0));
  const arrow = aimArrow();
  r3.addHelper(arrow.group, () => {
    arrow.group.visible = game.phase === 'aim';
    if (arrow.group.visible) arrow.show(game.ball, game.heading, game.charge, game.shaking);
  });
  let size = '';
  const frameUp = () => {
    const W = r3.container.clientWidth, H = r3.container.clientHeight;
    if (size === `${W} ${H}`) return;
    size = `${W} ${H}`;
    const { pos, target, fov } = r3.setCamera(W / H < 0.9 ? TALL : WIDE);
    // narrow windows: slide the picture left until the board (262 px at the right;
    // phones held upright have it below) is clear of the goal, which reaches 0.2 m off centre
    const half = (0.2 * H) / (2 * Math.hypot(pos[1] - target[1], pos[2]) * Math.tan((fov * Math.PI) / 360));
    const over = W > 560 ? Math.min(272 + half - W / 2, W / 2 - half - 10) : 0;
    r3.setShift(-Math.max(0, over) / W);
  };
  frameUp();

  // The button: held down to charge. The shell reports presses, not releases, so
  // watch the key, or the finger on the button, here. Pressed early (during the
  // countdown or after a shot) it still counts. Let go while the game is paused
  // or the window is out of focus, nobody meant to shoot: the arm just relaxes.
  let hold = false, finger = null, relax = false;
  const letGo = () => { hold = false; relax ||= !!document.querySelector('#overlay .modal'); };
  const stop = new AbortController(), on = { signal: stop.signal, capture: true };
  addEventListener('keydown', (e) => { if (e.code === 'Space') hold = true; }, on);
  addEventListener('keyup', (e) => { if (e.code === 'Space') letGo(); }, on);
  addEventListener('blur', (e) => { if (e.target === window) { hold = false; relax = true; } }, on); // not a button losing focus
  addEventListener('pointerdown', (e) => { if (e.target.closest?.('.tbtn.toggle')) { hold = true; finger = e.pointerId; } }, on);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, (e) => { if (e.pointerId === finger) { letGo(); finger = null; } }, on);
  const pad = () => [...(navigator.getGamepads?.() ?? [])].some((p) => p?.connected && (p.buttons[0]?.pressed || p.buttons[7]?.pressed));
  // both arrows under the left thumb, Shoot alone under the right
  const layTouch = () => {
    const right = document.querySelector('.tcluster.right > .tbtn.big');
    if (right) document.querySelector('.tcluster.left').append(right);
  };

  const list = () => ctx.tries(Array.from({ length: SHOTS }, (_, i) => (game.shots[i] ? (game.shots[i].result === 'goal' ? 'hit' : 'miss') : null)));
  const say = (text, cls, points = '') => {
    ctx.el.innerHTML = `<div class="soccer-say ${cls}" role="status">${text}${points ? `<b>+${points}</b>` : ''}</div>`;
  };
  list();
  ctx.time(1);
  layTouch();

  let acc = 0, wait = 0, was = 'aim', full = false;
  return {
    frame(dt) {
      frameUp();
      layTouch();
      const [turn] = ctx.action();
      if (relax) { relax = false; game.relax(); }
      acc = Math.min(acc + dt * (game.phase === 'aim' ? SPEED.aim : SPEED.roll), 0.1);
      while (acc >= STEP) {
        acc -= STEP;
        game.step(turn, hold || pad());
      }
      if (game.phase === 'aim') {
        ctx.time(game.clock);
        if (game.charge >= 1 && !full) { full = true; sfx.click(); }
      }
      if (game.phase !== was) {
        was = game.phase;
        if (was === 'strike') { sfx.drop(); ctx.el.innerHTML = ''; }
        if (was === 'done') {
          const goal = game.result === 'goal';
          list();
          say(SAY[game.result], goal ? 'good' : 'bad', goal ? game.points : '');
          if (goal) { sfx.solved(); if (!calm) ctx.el.insertAdjacentHTML('beforeend', '<div class="soccer-flash"></div>'); } else sfx.lose();
          ctx.score(game.score);
          wait = 1.5;
        }
      }
      if (game.phase === 'done') {
        wait -= dt;
        if (wait > 0) return;
        if (game.over) return void ctx.finish();
        game.next();
        ctx.el.innerHTML = '';
        was = 'aim'; full = false; acc = 0;
      }
    },
    dispose() {
      stop.abort();
      r3.setShift(0);
      returnEnv();
    },
  };
}
