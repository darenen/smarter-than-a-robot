// Chase: the picture, sounds and controls. The rules are in chase.logic.js.

import * as THREE from 'three';
import { getMujoco } from '../core/mujoco.js';
import { Physics } from '../core/physics.js';
import { ChaseGame, chaseXml, RULES, MAX_COINS, HALF, R, COIN_R } from './chase.logic.js';
import './chase.css';

const GOLD = 0xffd800, CYAN = 0x00e5ff, WHITE = 0xffffff;
const FOV = 30, LEAN = 0.1; // looking down, leaning back a little so the balls look round

export default async function start(ctx) {
  const { r3, sfx } = ctx;
  const [mj, xml, hunter] = await Promise.all([
    getMujoco(),
    fetch(`${import.meta.env?.BASE_URL ?? './'}models/dmc/point_mass.xml`).then((r) => { if (!r.ok) throw new Error(`point_mass.xml: ${r.status}`); return r.text(); }),
    ctx.loadPolicy('point_mass-easy', 200000),
  ]);
  if (!ctx.el.isConnected) return { frame() {} }; // left or restarted while it loaded: the picture is somebody else's now
  const p = Physics.fromXml(mj, chaseXml(xml));
  const game = new ChaseGame(p, hunter, ctx.rng);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  r3.setModel(p, { modelCameras: false });
  r3.setSquare(false);
  for (const m of r3.geomMeshes) if (/^pointmass/.test(mj.mj_id2name(p.model, mj.mjtObj.mjOBJ_GEOM.value, m.userData.geom))) m.material.specular.set(0x111111); // flat colours, no hot spot
  const meshOf = (i) => r3.geomMeshes.find((m) => m.userData.geom === p.id('geom', i ? `pointmass_${i}` : 'pointmass'));

  let left = 0; // real seconds not simulated yet
  let hold = 0; // the picture stands still for a moment when you're caught
  let field = []; // the robots on the floor, kept in view while it does
  let clock = 0; // for the spinning coins
  let streak = 0, lastCoin = -9, told = 1;

  // ---- things the model doesn't have: coins, eyes, rings, sparks
  const flat = (color, more) => new THREE.MeshBasicMaterial({ color, ...more });
  const shared = {
    coin: new THREE.CylinderGeometry(COIN_R, COIN_R, 0.004, 20),
    hole: new THREE.BoxGeometry(COIN_R * 0.45, 0.0046, COIN_R * 1.1),
    ring: new THREE.RingGeometry(0.85, 1, 32),
    eye: new THREE.CircleGeometry(R * 0.36, 12),
    pupil: new THREE.CircleGeometry(R * 0.19, 10),
    spark: new THREE.BoxGeometry(0.007, 0.007, 0.007),
  };
  shared.coin.rotateX(Math.PI / 2);
  shared.hole.rotateX(Math.PI / 2);
  const gold = flat(GOLD), dark = flat(0xb98a00), white = flat(WHITE), black = flat(0x000000), cyan = flat(CYAN), orange = flat(0xff9340);

  const root = new THREE.Group();
  const coins = Array.from({ length: MAX_COINS }, () => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(shared.coin, gold), new THREE.Mesh(shared.hole, dark));
    g.children[0].castShadow = true;
    root.add(g);
    return g;
  });
  const ringMat = (color) => flat(color, { transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const ringMesh = (color) => { const m = new THREE.Mesh(shared.ring, ringMat(color)); m.visible = false; root.add(m); return m; };
  const shield = ringMesh(WHITE);
  const balls = [game.you, ...game.robots].map((b, i) => {
    const mesh = meshOf(i);
    const eyes = i ? new THREE.Group() : null;
    if (eyes) {
      for (const s of [-1, 1]) {
        const e = new THREE.Mesh(shared.eye, white), d = new THREE.Mesh(shared.pupil, black);
        e.position.set(s * R * 0.42, 0, 0);
        d.position.set(s * R * 0.42, 0, 0.0004);
        d.userData.x = s * R * 0.42;
        eyes.add(e, d);
      }
      root.add(eyes);
    }
    return { b, mesh, eyes, ring: i ? ringMesh(CYAN) : null };
  });
  const pops = Array.from({ length: 6 }, () => ({ m: ringMesh(GOLD), t: 1 }));
  const sparks = Array.from({ length: 24 }, () => { const m = new THREE.Mesh(shared.spark, cyan); m.visible = false; root.add(m); return { m, t: 9, vx: 0, vy: 0 }; });
  let popAt = 0, sparkAt = 0;
  const pop = (x, y, color) => { const o = pops[popAt++ % pops.length]; o.t = 0; o.m.position.set(x, y, 0.004); o.m.material.color.set(color); };
  const burst = (x, y, material, n) => {
    if (calm) return;
    for (let k = 0; k < n; k++) {
      const o = sparks[sparkAt++ % sparks.length], a = (k / n) * 2 * Math.PI;
      Object.assign(o, { t: 0, vx: Math.cos(a) * 0.3, vy: Math.sin(a) * 0.3 });
      o.m.material = material;
      o.m.position.set(x, y, R);
    }
  };

  const at = new THREE.Vector3();
  function draw() {
    fit();
    const f = Math.min(1, left / game.dt); // between the last two physics steps
    const you = { x: game.you.px + (game.you.x - game.you.px) * f, y: game.you.py + (game.you.y - game.you.py) * f };
    for (const { b, mesh, eyes, ring } of balls) {
      const robot = !!eyes;
      const on = b.on || (hold > 0 && field.includes(b));
      const grow = !robot || on ? 1 : b.coming ? 1 - b.coming / RULES.warn : 0;
      mesh.visible = grow > 0;
      at.set(b.px + (b.x - b.px) * f, b.py + (b.y - b.py) * f, R);
      mesh.matrix.makeScale(grow || 1, grow || 1, grow || 1).setPosition(at);
      mesh.matrixWorldNeedsUpdate = true;
      if (!robot) continue;
      eyes.visible = on;
      if (on) {
        // the eyes sit on top and look at you
        const d = Math.hypot(you.x - at.x, you.y - at.y) || 1, ux = (you.x - at.x) / d, uy = (you.y - at.y) / d;
        eyes.position.set(at.x + ux * R * 0.2, at.y + uy * R * 0.2, 2 * R + 0.001);
        for (const i of [1, 3]) eyes.children[i].position.set(eyes.children[i].userData.x + ux * R * 0.16, uy * R * 0.16, 0.0004);
      }
      ring.visible = b.coming > 0;
      if (ring.visible) {
        ring.position.set(b.x, b.y, 0.003);
        ring.scale.setScalar(R * (1.4 + 2.4 * (b.coming / RULES.warn)));
      }
    }
    shield.visible = game.safe > 0 && !hold && !game.over;
    if (shield.visible) {
      shield.position.set(you.x, you.y, 0.003);
      shield.scale.setScalar(R * (1.3 + 1.2 * (game.safe / RULES.safe)));
    }
    coins.forEach((g, i) => {
      const c = game.coins[i];
      g.visible = !!c;
      if (!c) return;
      const up = Math.min(1, (game.t - c.t) / 0.15 + (game.t ? 0 : 1)); // pops up
      g.position.set(c.x, c.y, 0.006);
      g.scale.set(Math.max(0.01, up * (calm ? 1 : 0.72 + 0.28 * Math.cos(clock * 5 + i))), Math.max(0.01, up), 1); // spinning, the old way
    });
    for (const o of pops) {
      o.m.visible = o.t < 1;
      o.m.scale.setScalar(COIN_R * (1 + 2.2 * o.t));
      o.m.material.opacity = 1 - o.t;
    }
    for (const o of sparks) o.m.visible = o.t < 0.45;
  }
  r3.addHelper(root, draw);

  // ---- the camera: the whole arena, as big as fits between the HUD's boxes
  // (checked while drawing, so it is right during the countdown too)
  let fitted = '';
  const cam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
  const box = (s) => { const e = document.querySelector(s); const b = e && getComputedStyle(e).display !== 'none' ? e.getBoundingClientRect() : null; return b?.width ? b : null; };
  function fit() {
    const W = r3.container.clientWidth || 1, H = r3.container.clientHeight || 1;
    const key = `${W} ${H} ${!!box('.stick')}`;
    if (key === fitted) return;
    fitted = key;
    const stick = box('.stick'), board = box('.hud-board');
    const area = { l: 10, r: W - 10, t: (box('.hud-top')?.bottom ?? 60) + 10, b: H - 12 };
    area.b = Math.min(area.b, (box('.hud-bottom')?.top ?? H) - 10);
    if (W < H) {
      // upright: the stick is below; the board is too on a phone, but above on a tablet
      if (stick) area.b = Math.min(area.b, stick.top - 10);
      if (board && board.top > H / 2) area.b = Math.min(area.b, board.bottom - 94); // room for its three rows
      else if (board) area.t = Math.max(area.t, board.bottom + 10);
    } else {
      if (stick) area.l = stick.right + 10;
      if (board) area.r = board.left - 10;
    }
    area.b = Math.max(area.b, area.t + 120); // a window too small for it all: overlap rather than vanish
    area.r = Math.max(area.r, area.l + 120);
    const E = HALF + 0.012;
    let D = 1.2, b = null;
    cam.up.set(0, 0, 1);
    cam.aspect = W / H;
    cam.updateProjectionMatrix();
    for (let k = 0; k < 6; k++) {
      cam.position.set(0, -D * LEAN, D);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      b = { l: 1e9, r: -1e9, t: 1e9, b: -1e9 };
      for (const [x, y] of [[-E, -E], [E, -E], [-E, E], [E, E]]) for (const z of [0, 0.04]) {
        at.set(x, y, z).project(cam);
        const px = (at.x * 0.5 + 0.5) * W, py = (0.5 - at.y * 0.5) * H;
        b = { l: Math.min(b.l, px), r: Math.max(b.r, px), t: Math.min(b.t, py), b: Math.max(b.b, py) };
      }
      const grow = Math.min((area.r - area.l) / (b.r - b.l), (area.b - area.t) / (b.b - b.t));
      if (k < 5) D /= grow;
    }
    // in the middle of the screen if that is clear, else in the middle of the clear part
    const w = b.r - b.l;
    const cx = Math.max(area.l + w / 2, Math.min(area.r - w / 2, W / 2));
    r3.setCamera({ pos: [0, -D * LEAN, D], target: [0, 0, 0], fov: FOV });
    r3.setShift((cx - (b.l + b.r) / 2) / W, ((area.t + area.b) / 2 - (b.t + b.b) / 2) / H);
  }

  const lives = () => {
    ctx.tries(Array.from({ length: RULES.lives }, (_, i) => (i < game.lives ? 'hit' : 'miss')));
    const el = document.querySelector('#tries');
    el?.setAttribute('role', 'img');
    el?.setAttribute('aria-label', `${game.lives} ${game.lives === 1 ? 'life' : 'lives'} left`);
  };

  function happened(e) {
    if (e.type === 'coin') {
      streak = game.t - lastCoin < 1.6 ? streak + 1 : 0; // quick coins climb the scale
      lastCoin = game.t;
      ctx.score(game.score);
      sfx.points(streak);
      pop(e.x, e.y, GOLD);
    } else if (e.type === 'crash') {
      sfx.drop();
      burst(e.x, e.y, cyan, 10);
      pop(e.x, e.y, CYAN);
      if (game.worth !== told) ctx.toast(`Crash! Coins x${game.worth}`);
      told = game.worth;
      ctx.label(`coins x${game.worth}`);
    } else if (e.type === 'caught') {
      hold = 0.6;
      told = 1;
      ctx.label('coins x1');
      lives();
      sfx.lose();
      burst(game.you.x, game.you.y, orange, 10);
      pop(game.you.x, game.you.y, 0xff5468);
      ctx.el.innerHTML = '<div class="hurt"></div>';
      if (e.lives) ctx.toast(e.lives === 1 ? 'Last life!' : 'Caught!');
      else ctx.finish();
    }
  }

  lives();
  ctx.label('coins x1');

  return {
    frame(dt) {
      clock += dt;
      for (const o of pops) o.t = Math.min(1, o.t + dt / 0.4);
      for (const o of sparks) {
        if (o.t > 0.45) continue;
        o.t += dt;
        o.m.position.x += o.vx * dt;
        o.m.position.y += o.vy * dt;
      }
      if (game.over) return;
      if (hold) { hold = Math.max(0, hold - dt); return; }
      // a stick (on the screen or a gamepad's) pushed all the way to a corner is both keys at once
      let [x, y] = ctx.action();
      const m = Math.max(Math.abs(x), Math.abs(y)), len = Math.hypot(x, y);
      if (m > 0) { x *= len / m; y *= len / m; }
      left += dt;
      while (left >= game.dt && !hold && !game.over) {
        left -= game.dt;
        field = game.robots.filter((r) => r.on);
        for (const e of game.step([x, y])) happened(e);
      }
      if (hold) left = 0;
    },
    dispose() {
      r3.helpers = (r3.helpers ?? []).filter((h) => h.object3d !== root);
      r3.scene.remove(root);
      Object.values(shared).forEach((g) => g.dispose());
      root.traverse((o) => o.material?.dispose());
      r3.setShift(0);
      p.dispose();
    },
  };
}
