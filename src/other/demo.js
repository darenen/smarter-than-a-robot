// A game from this folder playing itself behind the home screen's card: the
// same rules and picture as when you play it, with its `pilot` at the keys.

import { Rng } from '../core/rng.js';
import { loadArt } from './host.js';

/**
 * Start it in `stage`. `area()`: the free part of the window {x, w}; `retro()`:
 * big pixels or not. Resolves with a function that takes it down again.
 */
export async function startDemo(task, stage, area, retro) {
  const { default: def } = await task.load();
  const art = def.art ? await loadArt(def.art) : null;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d');
  canvas.className = 'demo';
  stage.append(canvas);
  let run, pilot, raf = 0, due = 0, rest = 0, last = performance.now(), shown = '';
  const begin = () => { run = def.create(new Rng((Math.random() * 2 ** 31) >>> 0)); pilot = def.pilot(); };
  begin();
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (run.done && (rest += dt) > 1.2) { rest = 0; begin(); }
    for (due += run.done ? 0 : dt * def.fps * (def.speed ?? 1); due >= 1 && !run.done; due--) run.step(pilot(run));
    // as big as fits in the free part of the window, in the middle of it
    const a = area(), w = Math.floor(Math.min(a.w, innerHeight * def.aspect) * 0.92), h = Math.floor(w / def.aspect);
    const px = retro() ? 1 / Math.max(1, Math.round(Math.min(w, h) / 400)) : Math.min(2, devicePixelRatio || 1);
    const size = `${a.x} ${a.w} ${innerHeight} ${px}`;
    if (size !== shown) {
      shown = size;
      Object.assign(canvas.style, { left: `${a.x + (a.w - w) / 2}px`, top: `${(innerHeight - h) / 2}px`, width: `${w}px`, height: `${h}px` });
      canvas.width = Math.round(w * px);
      canvas.height = Math.round(h * px);
      canvas.classList.toggle('pixels', px < 1);
    }
    g.setTransform(px, 0, 0, px, 0, 0);
    g.globalAlpha = 1;
    def.draw(g, run, { w, h, low: 0, f: Math.min(1, run.done ? 1 : due), art });
  };
  raf = requestAnimationFrame(loop);
  return () => { cancelAnimationFrame(raf); canvas.remove(); };
}
