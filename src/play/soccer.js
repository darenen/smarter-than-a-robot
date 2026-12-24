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
const WIDE = { pos: [0, 0.58, 1.1], target: [0, 0.72, 0], fov: 29 };
const TALL = { pos: [0, 0.54, 1.12], target: [0, 0.66, 0], fov: 45 };

/** soccer-v3 with a keeper added to its model (so not the shared, cached env). */
async function loadEnv() {
  const get = async (f, as) => { const r = await fetch(MODELS + f); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r[as](); };
  const [mj, manifest, xml] = await Promise.all([getMujoco(), get('manifest.json', 'json'), get('soccer-v3.xml', 'text')]);
  const cfg = manifest['soccer-v3'];
  const files = await Promise.all(cfg.assets.map(async (a) => [a, new Uint8Array(await get(`assets/${a}`, 'arrayBuffer'))]));
  return new SawyerEnv(Physics.fromXml(mj, withKeeper(xml), Object.fromEntries(files)), MW_TASKS.find((t) => t.id === 'soccer-v3'), cfg);
}

/** A flat arrow on the table that fills up with power. */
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
    show(ball, degrees, charge) {
      group.position.set(ball[0], ball[1], 0.002);
      group.rotation.z = (-degrees * Math.PI) / 180;
      power.scale.y = Math.max(0.0001, SHAFT * Math.min(1, charge));
      tip.visible = charge >= 1;
    },
  };
}

export default async function start(ctx) {
  const { r3, sfx } = ctx;
  const env = await loadEnv();
  const game = new Shootout(env, ctx.rng);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  r3.setModel(env.p, { modelCameras: false, freeCams: [{ name: 'Behind the ball', ...WIDE }], showSite: () => false });
  r3.setSquare(false);
  r3.setInset(null);

  const arrow = aimArrow();
  r3.addHelper(arrow.group, () => {
    arrow.group.visible = game.phase === 'aim';
    if (arrow.group.visible) arrow.show(game.ball, game.heading, game.charge);
  });
  let tall = null;
  const frameUp = () => {
    const t = r3.camera.aspect < 0.9;
    if (t !== tall) { tall = t; r3.setCamera(t ? TALL : WIDE); }
  };
  frameUp();

  // The button: held down to charge. The shell reports presses, not releases,
  // so watch for those here (the key, or the finger that pressed the button).
  let hold = false, finger = null;
  const stop = new AbortController(), on = { signal: stop.signal, capture: true };
  ctx.onPress((code) => { if (code === 'Space') hold = true; });
  addEventListener('keyup', (e) => { if (e.code === 'Space') hold = false; }, on);
  addEventListener('blur', () => { hold = false; }, on);
  addEventListener('pointerdown', (e) => { if (e.target.closest?.('.tbtn.toggle')) finger = e.pointerId; }, on);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, (e) => { if (e.pointerId === finger) { hold = false; finger = null; } }, on);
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
  ctx.time(1, '');

  let acc = 0, wait = 0, was = 'aim', full = false;
  return {
    frame(dt) {
      frameUp();
      layTouch();
      const turn = Math.sign(ctx.action()[0]) * Math.min(1, Math.abs(ctx.action()[0]));
      acc = Math.min(acc + dt * (game.phase === 'aim' ? SPEED.aim : SPEED.roll), 0.1);
      while (acc >= STEP) {
        acc -= STEP;
        game.step(turn, hold || pad());
      }
      if (game.phase === 'aim') {
        ctx.time(game.clock);
        if (game.charge >= 1 && !full) { full = true; sfx.click(); }
        if (game.shaking) say('Let go!', 'warn');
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
        hold = false;
      }
    },
    dispose() {
      stop.abort();
      env.p.dispose();
    },
  };
}
