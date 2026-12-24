// Race: the picture, sounds and keys. The rules are in race.logic.js.

import * as THREE from 'three';
import './race.css';
import { STEP } from './walkers.js';
import { loadWalkers, Eyes, sun, removeHelper } from './walkers.view.js';
import { RaceGame, RIVALS, LANES, LANE, TIME, BEAT } from './race.logic.js';

const FOV = 38;
const LEFT = ['ArrowLeft', 'KeyA'], RIGHT = ['ArrowRight', 'KeyD'];
const TRACK = 120; // metres of it on the little map

export default async function start(ctx) {
  const { r3, sfx, el } = ctx;
  const [p, ...minds] = await Promise.all([
    loadWalkers({ lanes: LANES, colors: ['1 0.55 0.2 1', '0 0.6 0.75 1', '0 0.75 0.9 1', '0.3 0.9 1 1'] }),
    ...RIVALS.map((r) => ctx.loadPolicy(r.task, r.step)),
  ]);
  if (!el.isConnected) { p.dispose(); return { frame() {} }; } // left or restarted while it loaded: the picture is somebody else's now
  const game = new RaceGame(p, minds, ctx.rng);
  r3.setModel(p, { modelCameras: false });
  r3.setSquare(false);

  // ---- things the model doesn't have: eyes, a line every 10 metres with its number
  const root = new THREE.Group(), parts = Eyes.parts();
  const eyes = game.walkers.map((w) => new Eyes(p, w.body, parts));
  eyes.forEach((e) => root.add(e.group));
  const width = LANE * LANES.length, mid = LANE * (LANES.length - 1) / 2;
  const line = new THREE.BoxGeometry(0.07, width, 0.004), white = new THREE.MeshBasicMaterial({ color: 0x8892b8 });
  const rail = new THREE.BoxGeometry(TRACK + 30, 0.03, 0.004);
  for (let i = 0; i <= LANES.length; i++) { const m = new THREE.Mesh(rail, white); m.position.set(TRACK / 2, (i - 0.5) * LANE, 0.002); root.add(m); }
  await document.fonts?.load?.('32px "Press Start 2P"').catch(() => {});
  if (!el.isConnected) { p.dispose(); return { frame() {} }; }
  for (let x = 0; x <= TRACK; x += 10) {
    const m = new THREE.Mesh(line, white);
    m.position.set(x, mid, 0.002);
    root.add(m);
    if (!x) continue;
    const c = Object.assign(document.createElement('canvas'), { width: 128, height: 48 }), g = c.getContext('2d');
    g.font = '32px "Press Start 2P", monospace';
    g.textAlign = 'center';
    g.fillStyle = '#ffd800';
    g.fillText(String(x), 64, 40);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
    sign.rotation.x = Math.PI / 2;
    sign.position.set(x, LANES.at(-1) + LANE * 0.8, 0.5);
    root.add(sign);
  }
  const light = sun(r3, 7);

  // ---- the little map and the rhythm meter
  el.innerHTML = `<div class="race-map" aria-hidden="true"><div class="on">${RIVALS.map(() => '<i></i>').join('')}<i class="you"></i></div></div>
    <div class="race-beat"><b></b><div class="rail"><u></u><s style="left:0"></s></div></div>`;
  const dots = [...el.querySelectorAll('.race-map i')], beat = el.querySelector('.race-beat'), word = beat.querySelector('b'), needle = beat.querySelector('s');
  let pace = null; // your taps per second, smoothed
  const showPace = () => {
    const idle = pace === null || game.t - game.legs.last > 0.8;
    // the meter's middle is the runner's own pace; the marked zone is where you're fast
    const f = idle ? 0 : Math.max(0, Math.min(1, 0.5 + (pace * BEAT - 1) * 0.75));
    needle.style.left = `${f * 100}%`;
    const good = f > 0.36 && f < 0.64;
    beat.classList.toggle('good', good);
    const say = idle ? 'Tap left, right' : good ? 'In stride' : f >= 0.64 ? 'Too fast' : 'Faster';
    if (word.textContent !== say) word.textContent = say;
  };

  const cam = { x: null };
  r3.addHelper(root, () => {
    eyes.forEach((e) => e.move());
    // follow you from the side, a little ahead; a narrow screen stands further back
    const W = r3.container.clientWidth || 1, H = r3.container.clientHeight || 1;
    const far = Math.max(10, 6.4 / (2 * Math.tan((FOV * Math.PI) / 360) * (W / H)));
    const x = game.you.x + Math.min(2.4, 1 + (W / H)); // more of what's ahead, where there's room
    cam.x = cam.x === null ? x : cam.x + (x - cam.x) * 0.25;
    r3.setCamera({ pos: [cam.x, -far * 0.93, 0.8 + far * 0.3], target: [cam.x, 1.2, 0.75], fov: FOV });
    light.at(cam.x + 1, 1.5);
    el.style.setProperty('--top', `${document.querySelector('.hud-top')?.getBoundingClientRect().bottom ?? 100}px`);
    [...game.rivals, game.you].forEach((w, i) => { dots[i].style.left = `${Math.max(0, Math.min(1, w.x / TRACK)) * 100}%`; });
  });

  ctx.onPress((code) => {
    const foot = LEFT.includes(code) ? -1 : RIGHT.includes(code) ? 1 : 0;
    if (!foot || !game.tap(foot)) return;
    sfx.click();
    const { gap } = game.legs;
    pace = gap === null ? null : pace === null ? 1 / gap : pace + (1 / gap - pace) * 0.35;
  });
  let left = 0, place = 0;
  ctx.time(1, `${TIME} s left`);
  showPace();

  return {
    frame(dt) {
      if (game.over) return;
      left += dt;
      while (left >= STEP && !game.over) { left -= STEP; game.step(); }
      ctx.score(Math.floor(game.score));
      ctx.time(1 - game.t / TIME, `${Math.max(0, TIME - game.t).toFixed(1)} s left`);
      if (place !== game.place) {
        if (place && game.place < place && game.t > 1.5) sfx.points(6);
        place = game.place;
        ctx.label(`${['1st', '2nd', '3rd', '4th'][place - 1]} of 4`);
      }
      showPace();
      if (game.over) ctx.finish();
    },
    dispose() {
      removeHelper(r3, root);
      light.dispose();
      p.dispose();
    },
  };
}
