// Train mode's card between two episodes: your own learning curve, drawn the
// way papers draw a robot's, with the best robot's score to climb to.

import { topRobot } from '../game/rating.js';

const W = 460, H = 150, PAD = { l: 10, r: 10, t: 22, b: 12 };

/** Your scores in the order you got them, against the best robot on the board (dashed). */
export function trainingCurve(scores, board, fmt) {
  const top = topRobot(board), low = board.at(-1).value;
  const lo = Math.min(low, ...scores), hi = Math.max(top.value, ...scores);
  const x = (i) => (scores.length < 2 ? PAD.l + 6 : PAD.l + 6 + (i / (scores.length - 1)) * (W - PAD.l - PAD.r - 12));
  const y = (v) => H - PAD.b - ((v - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  const at = scores.map((v, i) => [x(i).toFixed(1), y(v).toFixed(1)]);
  const last = at.at(-1), goal = y(top.value).toFixed(1);
  return `<svg class="tr-curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your scores so far: ${scores.map(fmt).join(', ')}. Best robot: ${fmt(top.value)}.">
    <line x1="${PAD.l}" x2="${W - PAD.r}" y1="${goal}" y2="${goal}" class="tr-goal"/>
    <polyline points="${at.map((p) => p.join(',')).join(' ')}" class="tr-line"/>
    ${at.map(([px, py]) => `<rect x="${px - 3}" y="${py - 3}" width="6" height="6" class="tr-dot"/>`).join('')}
    <rect x="${last[0] - 5}" y="${last[1] - 5}" width="10" height="10" class="tr-dot now"/>
    <text x="${W - PAD.r}" y="${goal - 7}" text-anchor="end">${top.name} ${fmt(top.value)}</text>
  </svg>`;
}

/** "1,000 steps so far. TD-MPC2 got 500K.": what a robot on this board trained for, where the board says. */
export function practiceLine(steps, board) {
  const robot = board.filter((b) => !b.human).map((b) => /^(.+) · (\d+[KM])$/.exec(b.name)).find((m) => m && !m[1].startsWith('SAC here'));
  return `${steps.toLocaleString('en-US')} steps of practice so far.${robot ? ` ${robot[1]} got ${robot[2]}.` : ''}`;
}
