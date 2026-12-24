// Claw: the picture and the controls. The rules are in claw.logic.js.
import * as THREE from 'three';
import './claw.css';
import { ClawGame, T, TASK, TRY_STEPS, STEPS_PER_S, HOOP_POINT, points } from './claw.logic.js';

// From the side: the arm reaches in from the left and the hoop stands on the
// right, so nothing hides behind anything. Upright phones step back a little.
const WIDE = { pos: [1.12, 0.65, 0.95], target: [0, 0.7, 0.2], fov: 32 };
const TALL = { pos: [1.2, 0.67, 1.05], target: [0, 0.69, 0.13], fov: 46 };
const BALL_TOP = 0.06;
const DOT_RING = 0.065; // drawn a touch inside what the benchmark counts
const YELLOW = 0xffd800;
const BITS = 18;

export default async function start(ctx) {
  const { r3, sfx } = ctx;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const env = await ctx.getEnv(TASK);
  if (!ctx.el.isConnected) return { frame() {} }; // left or restarted while it loaded: arm and picture are somebody else's now
  const game = new ClawGame(env.sawyer, ctx.seed);
  ctx.setupScene(env);
  r3.setInset(null);
  for (const h of r3.helpers) h.object3d.visible = false; // the benchmark's own drop line: ours is thicker

  let tall = null;
  const aimCamera = () => {
    const now = r3.container.clientWidth < r3.container.clientHeight;
    if (now === tall) return;
    tall = now;
    r3.setCamera(tall ? TALL : WIDE);
  };
  aimCamera();

  // One rule for both halves: put the claw's light in the ring, press Space.
  // The ring sits on the ball, then over the hoop; the light is drawn at the
  // ring's height, so what looks lined up is lined up.
  const flat = (geo) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: YELLOW, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    m.renderOrder = 10;
    return m;
  };
  const onBall = flat(new THREE.RingGeometry(T.ring + 0.004, T.ring + 0.01, 32));
  const onHoop = flat(new THREE.RingGeometry(DOT_RING, DOT_RING + 0.007, 48));
  const dot = flat(new THREE.CircleGeometry(0.011, 20));
  const beam = flat(new THREE.BoxGeometry(0.004, 0.004, 1));
  const bits = Array.from({ length: BITS }, () => flat(new THREE.BoxGeometry(0.012, 0.012, 0.012)));
  const marks = new THREE.Group();
  marks.add(onBall, onHoop, dot, beam, ...bits);
  for (const b of bits) { b.visible = false; b.userData.v = [0, 0, 0]; }
  r3.addHelper(marks, () => {
    const { claw, spot, hoop, phase, over } = game;
    const have = phase === 'up' || phase === 'carry';
    const aiming = !over && phase !== 'close' && phase !== 'fall';
    const z = have ? HOOP_POINT : BALL_TOP;
    onBall.visible = aiming && !have;
    onHoop.visible = aiming && have;
    dot.visible = beam.visible = aiming;
    onBall.position.set(spot[0], spot[1], z);
    onHoop.position.set(hoop[0], hoop[1], z);
    dot.position.set(claw[0], claw[1], z);
    beam.position.set(claw[0], claw[1], (claw[2] + z) / 2);
    beam.scale.z = Math.max(0.001, claw[2] - z);
  });

  const burst = () => {
    if (calm) return;
    for (const b of bits) {
      const a = ctx.rng.uniform(0, 2 * Math.PI), s = ctx.rng.uniform(0.15, 0.5);
      b.position.set(game.hoop[0], game.hoop[1], game.hoop[2]);
      b.userData.v = [s * Math.cos(a), s * Math.sin(a), ctx.rng.uniform(0.6, 1.4)];
      b.visible = true;
    }
  };
  const fly = (dt) => {
    for (const b of bits) {
      if (!b.visible) continue;
      const { v } = b.userData;
      v[2] -= 3.5 * dt;
      b.position.set(b.position.x + v[0] * dt, b.position.y + v[1] * dt, b.position.z + v[2] * dt);
      if (b.position.z < 0) b.visible = false;
    }
  };

  /** A line of big text where something in the scene is. */
  const pop = (text, at) => {
    const p = new THREE.Vector3(...at).project(r3.camera);
    ctx.el.innerHTML = `<div class="claw-pop" style="left:${(50 + p.x * 50).toFixed(1)}%;top:${(50 - p.y * 50).toFixed(1)}%">${text}</div>`;
  };
  /** Where the claw shut, seen from the player's side. */
  const aimedOff = () => {
    const { right, forward } = r3.screenAxesXY(), [x, y] = game.off;
    const side = x * right[0] + y * right[1], deep = x * forward[0] + y * forward[1];
    // the fingers are 3 cm deep and open 8 cm wide: a miss is more often one of depth
    if (Math.hypot(side, deep) < T.ring) return 'Slipped!';
    return Math.abs(side) * 0.5 > Math.abs(deep) ? `Too far ${side > 0 ? 'right' : 'left'}` : `Too far ${deep > 0 ? 'back' : 'forward'}`;
  };

  let button = null;
  const nameButton = () => {
    button = button?.isConnected ? button : document.querySelector('.play-claw ~ .hud .tbtn.toggle');
    const word = game.phase === 'up' || game.phase === 'carry' ? 'LET GO' : 'DROP';
    if (button && button.textContent !== word) button.textContent = word;
  };
  nameButton();
  const showTries = () => ctx.tries(game.results.map((x) => (x === null ? null : x > 0 ? 'hit' : 'miss')));
  showTries();
  ctx.time(1, `${points(0)} pts`); // before the shell measures the HUD: on a phone the clock adds a row

  let missed = ''; // why the last grab failed
  const tell = (said) => {
    if (said === 'down') sfx.click();
    else if (said === 'grab') sfx.tick();
    else if (said === 'bump') { ctx.toast('Hit the hoop'); sfx.drop(); }
    else if (said === 'miss') { missed = aimedOff(); ctx.toast(missed); sfx.drop(); }
    else if (said === 'slip') { missed = 'Slipped!'; ctx.toast(missed); sfx.drop(); }
    else if (said === 'wide') { missed = 'Missed the hoop'; ctx.toast(missed); sfx.drop(); }
    else if (said === 'lost') ctx.toast(missed || 'It rolled away');
    else if (said === 'late') { ctx.toast('Too slow!'); sfx.drop(); }
    else if (said === 'in') {
      const got = game.results[game.i], off = Math.hypot(game.ball[0] - game.hoop[0], game.ball[1] - game.hoop[1]);
      game.hopIn();
      sfx.points(Math.round(got / 10));
      burst();
      ctx.score(game.score);
      pop(`${off < 0.03 ? 'Swish!' : off > 0.055 ? 'Just in!' : 'In!'}<b>+${got}</b>`, [game.hoop[0], game.hoop[1] - 0.17, 0.3]);
    }
  };

  ctx.time(1, `${points(0)} pts`);

  let press = false, acc = 0, wait = 0, padWas = true;
  ctx.onPress((code) => { if (code === 'Space') press = true; });
  if (import.meta.env?.DEV) window.__claw = { game, r3 };

  return {
    frame(dt) {
      aimCamera();
      nameButton();
      fly(dt);
      acc += dt * STEPS_PER_S;
      if (game.over) {
        for (; acc >= 1; acc--) game.rest();
        if ((wait -= dt) > 0) return;
        if (game.finished) return ctx.finish();
        game.begin(game.i + 1);
        press = false;
        missed = '';
        ctx.el.innerHTML = calm ? '' : '<div class="claw-cut"></div>';
      }
      // a gamepad's A button (the stick is already in ctx.action)
      const pad = !![...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected)?.buttons[0]?.pressed;
      if (pad && !padWas) press = true;
      padWas = pad;
      const [a, b] = ctx.action();
      const { right, forward } = r3.screenAxesXY();
      const move = [right[0] * a + forward[0] * b, right[1] * a + forward[1] * b];
      for (; acc >= 1 && !game.over; acc--) {
        const said = game.step(move, press);
        press = false;
        if (said) tell(said);
      }
      ctx.time(1 - game.t / TRY_STEPS, `${points(game.t)} pts`);
      if (game.over) { showTries(); wait = game.finished ? 0.9 : 0.8; }
    },
    dispose() {
      env.setPractice(false); // other games use this arm with the benchmark's own limit
      r3.scene.remove(marks);
      r3.helpers = r3.helpers.filter((h) => h.object3d !== marks);
      marks.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    },
  };
}
