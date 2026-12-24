// The robot that plays Freeze next to you: World model · 100, the small network
// from tools/train_freeze.mjs that learned from 100 moves, its weights rounded
// to bytes. It sees the dot's path and which body it is on, no more.
import { SCENES } from './freeze.logic.js';

const LAGS = [1, 2, 3, 5, 8, 12, 16, 20, 25, 30, 35]; // as in training
const KEYS = Object.keys(SCENES);

const bytes = (b64) => Int8Array.from(atob(b64), (c) => c.charCodeAt(0) << 24 >> 24);
/** [{a, b, w, c, sw, sc}] from the packed file. */
export const unpack = (layers) => layers.map((l) => ({ ...l, w: bytes(l.w), c: bytes(l.c) }));

/** Where the robot thinks the point will be: [x, y]. */
export function rival(net, round) {
  const { reach, box } = SCENES[round.key], { track, freeze } = round, now = track[freeze];
  let x = LAGS.flatMap((lag) => { const p = track[Math.max(0, freeze - lag)]; return [(p[0] - now[0]) / reach, (p[1] - now[1]) / reach]; });
  x.push((now[0] - box[0]) / box[2], (now[1] - box[1]) / box[3], ...KEYS.map((k) => (k === round.key ? 1 : 0)));
  net.forEach(({ a, b, w, c, sw, sc }, l) => {
    const y = new Float64Array(b);
    for (let j = 0; j < b; j++) {
      let s = c[j] * sc;
      for (let i = 0; i < a; i++) s += w[j * a + i] * sw * x[i];
      y[j] = l === net.length - 1 || s > 0 ? s : 0;
    }
    x = y;
  });
  return [now[0] + x[0] * reach, now[1] + x[1] * reach];
}
