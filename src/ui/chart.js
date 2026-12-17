// Small dependency-free SVG chart: robot learning curves with the player's
// score as a horizontal line, the round's opponent as a marker, and an
// optional `mark` ({step, value, label}) for a robot you just watched.

import { METHODS, METHOD_IDS, curve, fmtSteps } from '../game/baselines.js';

export const METHOD_COLORS = { tdmpc2: '#3de0ff', dreamerv3: '#b28dff', sac: '#7ee787', tdmpc: '#8fa3bf' };

// On phones the chart is drawn narrow so its labels aren't shrunk to ~6px.
const narrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 560px)').matches;

export function learningChart(taskId, { suite, human = null, opponent = null, mark = null, width = narrow() ? 300 : 560, height = narrow() ? 210 : 244 } = {}) {
  const methods = METHOD_IDS.filter((m) => curve(taskId, m));
  if (!methods.length) return '<p class="muted small">No published learning curves for this task.</p>';
  const isMw = suite === 'metaworld';
  const yMax = isMw ? 1 : 1000;
  const xMax = Math.max(...methods.map((m) => curve(taskId, m).at(-1)[0]));
  const pad = { l: 44, r: 14, t: 12, b: 44 };
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const X = (s) => pad.l + (s / xMax) * W;
  const Y = (v) => pad.t + H - (Math.min(v, yMax) / yMax) * H;

  const yTicks = isMw ? [0, 0.25, 0.5, 0.75, 1] : [0, 250, 500, 750, 1000];
  const xTicks = [];
  const stepTick = xMax > 2.5e6 ? 1e6 : 5e5;
  for (let s = 0; s <= xMax + 1; s += stepTick) xTicks.push(s);

  let svg = `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Robot learning curves">`;
  for (const v of yTicks) {
    svg += `<line x1="${pad.l}" x2="${pad.l + W}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/>`;
    svg += `<text x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="tick">${isMw ? Math.round(v * 100) + '%' : v}</text>`;
  }
  for (const s of xTicks) svg += `<text x="${X(s)}" y="${pad.t + H + 17}" text-anchor="middle" class="tick">${fmtSteps(s)}</text>`;
  svg += `<text x="${pad.l + W}" y="${height - 4}" text-anchor="end" class="tick axis-label">training steps →</text>`;

  for (const m of methods) {
    const pts = curve(taskId, m).map(([s, v]) => `${X(s).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
    svg += `<polyline points="${pts}" fill="none" stroke="${METHOD_COLORS[m]}" stroke-width="2" stroke-linejoin="round" opacity="0.9"><title>${METHODS[m].name}</title></polyline>`;
  }
  if (human !== null && human !== undefined) {
    svg += `<line x1="${pad.l}" x2="${pad.l + W}" y1="${Y(human)}" y2="${Y(human)}" class="human-line"/>`;
    const ly = Y(human) - 6 < pad.t + 10 ? Y(human) + 15 : Y(human) - 6;
    svg += `<text x="${pad.l + 6}" y="${ly}" class="human-label">YOU ${isMw ? Math.round(human * 100) + '%' : Math.round(human)}</text>`;
  }
  if (opponent) {
    svg += `<circle cx="${X(opponent.step)}" cy="${Y(opponent.value)}" r="6" class="opp-dot"><title>Your opponent</title></circle>`;
  }
  if (mark) {
    const x = X(Math.min(mark.step, xMax)), y = Y(mark.value);
    svg += `<path d="M${x} ${y - 8} L${x + 8} ${y} L${x} ${y + 8} L${x - 8} ${y} Z" class="mark-dot"><title>${mark.label}</title></path>`;
  }
  svg += '</svg>';
  const legend = methods.map((m) => `<span class="legend-item"><i style="background:${METHOD_COLORS[m]}"></i>${METHODS[m].name}</span>`).join('');
  return `<figure class="chart-wrap">${svg}<figcaption class="legend">${legend}${human !== null && human !== undefined ? '<span class="legend-item"><i class="human"></i>You</span>' : ''}${opponent ? '<span class="legend-item"><i class="opp"></i>Opponent</span>' : ''}${mark ? `<span class="legend-item"><i class="mark"></i>${mark.label}</span>` : ''}</figcaption></figure>`;
}

/**
 * Your recent scores on one game as bars, oldest left, this run highlighted,
 * with the next robot to pass ({name, value}) as a dashed line when it's
 * within reach (up to twice your best), otherwise just named underneath.
 * `fmt` formats a score for labels.
 */
export function runsChart(scores, { next = null, fmt = (v) => String(Math.round(v)), width = 280, height = 64 } = {}) {
  if (scores.length < 2) return '';
  const best = Math.max(...scores);
  const lineNext = !!next && next.value <= best * 2;
  const top = Math.max(best, lineNext ? next.value : 0, 1e-9) * 1.08;
  const pad = { l: 2, r: 2, t: 6, b: 4 };
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const slot = W / scores.length, bw = Math.max(2, Math.min(18, slot * 0.7));
  const Y = (v) => pad.t + H - (Math.max(0, v) / top) * H;
  let svg = `<svg class="runs" viewBox="0 0 ${width} ${height}" role="img" aria-label="Your last ${scores.length} scores, oldest first: ${scores.map(fmt).join(', ')}${next ? `. Next robot: ${next.name} at ${fmt(next.value)}` : ''}">`;
  scores.forEach((v, i) => {
    const x = pad.l + slot * i + (slot - bw) / 2, y = Y(v);
    svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1.5, pad.t + H - y).toFixed(1)}" rx="2" class="${i === scores.length - 1 ? 'now' : ''}"/>`;
  });
  if (lineNext) svg += `<line x1="${pad.l}" x2="${pad.l + W}" y1="${Y(next.value).toFixed(1)}" y2="${Y(next.value).toFixed(1)}" class="next"/>`;
  svg += '</svg>';
  const nextTxt = !next ? '' : lineNext ? ` · <span class="bot">- - -</span> ${next.name}` : ` · next: ${next.name} at ${fmt(next.value)}`;
  return `<figure class="runs-wrap">${svg}<figcaption class="small muted">Your last ${scores.length} runs · best ${fmt(best)}${nextTxt}</figcaption></figure>`;
}
