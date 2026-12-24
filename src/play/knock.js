// Knockdown: the picture, sounds and aiming. The rules are in knock.logic.js.

import * as THREE from 'three';
import './knock.css';
import { STEP } from './walkers.js';
import { loadWalkers, walkerMeshes, Eyes, sun, removeHelper } from './walkers.view.js';
import { KnockGame, KINDS, LANES, START, LINE, GUN, BALL, BALLS, RELOAD, TIME, pick } from './knock.logic.js';

const FOV = 42;
const COLOR = { walk: 0x00b8d4, run: 0xff3b4e };
const KEYS = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1] };
const FIRE = ['Space', 'Enter'];

export default async function start(ctx) {
  const { r3, sfx, el } = ctx;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const kinds = Object.keys(KINDS);
  const [p, ...lists] = await Promise.all([
    loadWalkers({ lanes: LANES, colors: ['0 0.72 0.83 1'], balls: BALLS, ball: BALL }),
    ...kinds.map((k) => Promise.all(KINDS[k].robots.map(([task, step]) => ctx.loadPolicy(task, step)))),
  ]);
  if (!el.isConnected) { p.dispose(); return { frame() {} }; } // left or restarted while it loaded: the picture is somebody else's now
  const game = new KnockGame(p, Object.fromEntries(kinds.map((k, i) => [k, lists[i]])), ctx.rng);
  r3.setModel(p, { modelCameras: false });
  r3.setSquare(false);
  const bodies = walkerMeshes(r3, p, LANES.length);

  // ---- things the model doesn't have: eyes, lanes, the line, the cannon, sparks
  const root = new THREE.Group(), parts = Eyes.parts();
  const eyes = game.robots.map((w) => new Eyes(p, w.body, parts));
  eyes.forEach((e) => root.add(e.group));
  const flat = (color) => new THREE.MeshBasicMaterial({ color });
  const lane = new THREE.BoxGeometry(LINE - START + 2, 0.04, 0.004), grey = flat(0x39436b);
  for (let i = 0; i <= LANES.length; i++) { const m = new THREE.Mesh(lane, grey); m.position.set((START + LINE) / 2 - 1, (i - LANES.length / 2) * 1.3, 0.002); root.add(m); }
  const goal = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3 * LANES.length, 0.006), flat(0xff5468));
  goal.position.set(LINE, 0, 0.003);
  root.add(goal);
  const gun = new THREE.Group(), barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.9, 14), new THREE.MeshPhongMaterial({ color: 0xffd800 }));
  barrel.rotation.x = Math.PI / 2; // along the group's z, which lookAt points at the target
  barrel.position.z = -0.35;
  gun.position.set(GUN.x + 0.1, 0, GUN.z - 0.12);
  gun.up.set(0, 0, 1);
  gun.lookAt(-6, 0, 1);
  gun.add(barrel);
  root.add(gun);
  const spark = new THREE.BoxGeometry(0.09, 0.09, 0.09), sparkMat = flat(0xffd800);
  const sparks = Array.from({ length: 30 }, () => { const m = new THREE.Mesh(spark, sparkMat); m.visible = false; root.add(m); return { m, t: 9, v: [0, 0, 0] }; });
  let sparkAt = 0;
  const burst = (at, n) => {
    if (calm) return;
    for (let k = 0; k < n; k++) {
      const o = sparks[sparkAt++ % sparks.length], a = (k / n) * 2 * Math.PI;
      Object.assign(o, { t: 0, v: [1, 2.4 * Math.cos(a), 1.6 + 2.4 * Math.sin(a)] });
      o.m.position.set(at.x, at.y, at.z);
    }
  };
  const light = sun(r3, 9);
  light.at(-4, 0);

  let kick = 0, clock = 0;
  const seen = new Map(); // the colour each robot is painted in
  r3.addHelper(root, () => {
    const W = r3.container.clientWidth || 1, H = r3.container.clientHeight || 1;
    // the front of the outer lanes just fits: a narrow screen stands further back
    const half = Math.tan((FOV * Math.PI) / 360) * (W / H), back = Math.max(4.9, 3.3 / half - 0.5);
    r3.setCamera({ pos: [back, 0, 1.2 + back * 0.24], target: [-4.5, 0, 0.6], fov: FOV });
    game.robots.forEach((r, i) => {
      eyes[i].move();
      if (seen.get(r) !== r.kind) { seen.set(r, r.kind); for (const m of bodies[i]) m.material.color.set(COLOR[r.kind]); }
      const show = r.on && (!r.down || game.t - r.down < 0.25 || Math.floor(clock * 12) % 2 === 0); // blinks out, the old way
      for (const m of bodies[i]) m.visible = show;
      eyes[i].group.visible = show;
    });
    barrel.position.z = -0.35 - 0.2 * kick;
    for (const o of sparks) o.m.visible = o.t < 0.45;
  });

  // ---- aiming: a click or tap, or a crosshair moved by the arrow keys or a gamepad
  const ray = new THREE.Raycaster(), at = new THREE.Vector3();
  let want = null, wantT = 0; // a shot asked for while the gun was loading
  const fire = (nx, ny) => {
    ray.setFromCamera({ x: nx, y: ny }, r3.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    const to = pick(game, [o.x, o.y, o.z], [d.x, d.y, d.z]);
    if (!game.shoot(to)) return false;
    gun.lookAt(to.x, to.y, to.z + 0.6);
    kick = 1;
    sfx.drop();
    return true;
  };
  const ask = (nx, ny) => { want = [nx, ny]; wantT = 0; };
  let cross = null, crossT = 0; // [nx, ny] of the crosshair, when playing with keys
  const mark = document.createElement('div');
  mark.className = 'cross';
  const held = new Set();
  ctx.onTap(({ nx, ny }) => { cross = null; mark.remove(); ask(nx, ny); });
  ctx.onPress((code) => {
    if (!KEYS[code] && !FIRE.includes(code)) return;
    held.add(code);
    if (!cross) { cross = [0, 0]; el.append(mark); }
    if (FIRE.includes(code)) ask(...cross);
  });
  const up = (e) => held.delete(e.code), letGo = () => held.clear();
  addEventListener('keyup', up);
  addEventListener('blur', letGo);

  const pop = (r, text, cls = '') => {
    at.set(Math.min(r.x, LINE + 0.5), r.y, 1.7).project(r3.camera);
    const d = document.createElement('div');
    d.className = `pts ${cls}`;
    d.textContent = text;
    d.style.left = `${(at.x * 0.5 + 0.5) * 100}%`;
    d.style.top = `${(0.5 - at.y * 0.5) * 100}%`;
    d.addEventListener('animationend', () => d.remove());
    el.append(d);
  };
  let row = 0, rowT = -9; // quick knockdowns climb the scale
  function happened(e) {
    if (e.type === 'hit') { sfx.click(); burst(e.at, 6); }
    else if (e.type === 'down') {
      row = game.t - rowT < 1.2 ? row + 1 : 0;
      rowT = game.t;
      sfx.points(row + (e.robot.kind === 'run' ? 4 : 0));
      pop(e.robot, `+${e.points}`, e.robot.kind === 'run' ? 'big' : '');
      ctx.score(game.score);
      ctx.label(`${game.downs} down`);
    } else if (e.type === 'past') {
      sfx.lose();
      if (e.points) pop(e.robot, String(e.points), 'lost');
      el.querySelector('.hurt')?.remove();
      if (!calm) el.insertAdjacentHTML('beforeend', '<div class="hurt"></div>');
      ctx.score(game.score);
    }
  }

  let left = 0;
  ctx.label('0 down');
  ctx.time(1, `${TIME} s left`);
  let padFire = false;

  return {
    frame(dt) {
      clock += dt;
      kick = Math.max(0, kick - dt / 0.15);
      for (const o of sparks) {
        if (o.t > 0.45) continue;
        o.t += dt;
        o.v[2] -= 9 * dt;
        o.m.position.x += o.v[0] * dt; o.m.position.y += o.v[1] * dt; o.m.position.z += o.v[2] * dt;
      }
      if (game.over) return;

      const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g?.connected);
      let [x, y] = [0, 1].map((i) => (Math.abs(pad?.axes[i] ?? 0) > 0.2 ? pad.axes[i] * (i ? -1 : 1) : 0));
      for (const c of held) if (KEYS[c]) { x += KEYS[c][0]; y += KEYS[c][1]; }
      if ((x || y || pad?.buttons[0]?.pressed) && !cross) { cross = [0, 0]; el.append(mark); }
      if (cross) {
        crossT = x || y ? crossT + dt : 0;
        const v = (0.9 + 1.5 * Math.min(1, crossT / 0.4)) * dt, aspect = (r3.container.clientHeight || 1) / (r3.container.clientWidth || 1);
        cross = [Math.max(-0.97, Math.min(0.97, cross[0] + x * v * Math.max(0.6, aspect))), Math.max(-0.9, Math.min(0.8, cross[1] + y * v))];
        mark.style.left = `${(cross[0] * 0.5 + 0.5) * 100}%`;
        mark.style.top = `${(0.5 - cross[1] * 0.5) * 100}%`;
        const press = !!pad?.buttons[0]?.pressed;
        if ((press && !padFire) || FIRE.some((c) => held.has(c))) ask(...cross); // hold the key to keep firing
        padFire = press;
      }
      wantT += dt;
      if (want && wantT > RELOAD) want = null;
      if (want && game.t >= game.ready && fire(...want)) want = null;

      left += dt;
      while (left >= STEP && !game.over) { left -= STEP; for (const e of game.step()) happened(e); }
      ctx.time(1 - game.t / TIME, `${Math.max(0, TIME - game.t).toFixed(1)} s left`);
      if (game.over) ctx.finish();
    },
    dispose() {
      removeEventListener('keyup', up);
      removeEventListener('blur', letGo);
      removeHelper(r3, root);
      light.dispose();
      p.dispose();
    },
  };
}
