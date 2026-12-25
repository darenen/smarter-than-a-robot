// On-screen controls for phones and tablets. Every button presses a virtual
// key in Input (the same key the keyboard would), and the stick drives the
// same axes as a gamepad's left stick, so touch play is scored exactly like
// keyboard play.
//
// Layout, from a task's control map:
//  - a stick when the task has arrow-key left/right + down/up controls on the
//    lx/ly axes (the Meta-World arm, point mass, ball in cup)
//  - a single left/right control: one big button under each thumb
//  - otherwise a rocker (two buttons) per control, first half on the left
//    thumb, second half on the right (walker: back leg left, front leg right)
//  - a one-way control (the maze's Forward, no key going back) as one big
//    button under the right thumb, the other controls under the left; two of
//    them (StarPilot's guns) stack up
//  - toggles (the gripper) as a latching button
//  - a small bar with pause, camera, side view (Meta-World) and a hold-to-slow
//    "fine" button (Shift); `camera` and `fine` can be turned off (the maze)

const ROW = { Q: 0, W: 0, E: 0, R: 0, T: 0, Y: 0, U: 0, I: 0, O: 0, P: 0, A: 1, S: 1, D: 1, F: 1, G: 1, H: 1, J: 1, K: 1, L: 1 };
const HORIZONTAL = [['ArrowLeft', 'ArrowRight'], ['KeyA', 'KeyD'], ['KeyQ', 'KeyE'], ['KeyJ', 'KeyL']];
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

export function prefersTouch() {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

const keyOf = (codes) => codes[0];
const row = (code) => (code === 'ArrowUp' ? -1 : code === 'ArrowDown' ? 2 : ROW[code.replace(/^Key/, '')] ?? 1);

/** {a, b, dir}: `a` is the left (or top) button's key, `b` the right (or bottom) one. */
export function rockerKeys(c) {
  const n = keyOf(c.neg), p = keyOf(c.pos);
  if (c.touch === 'v') return { a: p, b: n, dir: 'v' };
  for (const [l, r] of HORIZONTAL) {
    if (n === l && p === r) return { a: n, b: p, dir: 'h' };
    if (n === r && p === l) return { a: p, b: n, dir: 'h' };
  }
  return row(p) <= row(n) ? { a: p, b: n, dir: 'v' } : { a: n, b: p, dir: 'v' };
}

const ICON = { h: ['◀', '▶'], v: ['▲', '▼'] };
const WORD = { h: ['left', 'right'], v: ['up', 'down'] };
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * Spoken names for a control's two buttons, e.g. "Right hip: forward", "Cup left".
 * Labels like "Cup left / right" name the negative key first; otherwise the
 * button's on-screen direction is used.
 */
export function spoken(c, { a, b, dir }) {
  const m = c.label.match(/^(.*?)(\S+) \/ (\S+)$/);
  if (m) {
    const [, pre, negW, posW] = m;
    const say = (code) => (pre ? `${pre}${code === keyOf(c.neg) ? negW : posW}` : cap(code === keyOf(c.neg) ? negW : posW));
    return [say(a), say(b)];
  }
  return [`${c.label} ${WORD[dir][0]}`, `${c.label} ${WORD[dir][1]}`];
}

/**
 * Mount the controls into `host` (the HUD). Returns an unmount function that
 * also releases anything still held.
 */
export function mountTouchControls(host, input, controls, { metaworld = false, camera = true, fine = true } = {}) {
  const el = document.createElement('div');
  el.className = 'touch';
  const held = new Set();

  const oneWay = controls.filter((c) => !c.toggle && !c.neg.length);
  const axes = controls.filter((c) => !c.toggle && c.neg.length);
  const toggles = controls.filter((c) => c.toggle);
  const arrowy = (c) => c.neg.some((k) => ARROWS.includes(k));
  const lx = axes.find((c) => c.pad === 'lx' && arrowy(c));
  const ly = axes.find((c) => c.pad === 'ly' && arrowy(c));
  const stick = lx && ly ? [lx, ly] : null;
  const rest = axes.filter((c) => !stick?.includes(c));

  const btn = (code, text, cls = '', name = text) => `<button class="tbtn ${cls}" data-key="${code}" aria-label="${name}">${text}</button>`;
  const rocker = (c) => {
    const k = rockerKeys(c);
    const [na, nb] = spoken(c, k);
    return `<div class="rocker ${k.dir}" role="group" aria-label="${c.label}"><span class="rlabel" aria-hidden="true">${c.label}</span><div class="rbtns">${btn(k.a, ICON[k.dir][0], '', na)}${btn(k.b, ICON[k.dir][1], '', nb)}</div></div>`;
  };

  let left = '', right = '';
  if (stick) {
    left = `<div class="stick" role="application" aria-label="Movement stick: drag to move ${stick.map((c) => c.label.toLowerCase().replace(/ \/ /g, ' or ')).join(' and ')}"><div class="knob"></div></div>`;
    right = rest.map(rocker).join('');
  } else if (oneWay.length) {
    left = rest.map(rocker).join('');
  } else if (rest.length === 1 && rockerKeys(rest[0]).dir === 'h') {
    const k = rockerKeys(rest[0]);
    const [na, nb] = spoken(rest[0], k);
    left = btn(k.a, '◀', 'big', na);
    right = btn(k.b, '▶', 'big', nb);
  } else {
    const half = Math.ceil(rest.length / 2);
    left = rest.slice(0, half).map(rocker).join('');
    right = rest.slice(half).map(rocker).join('');
  }
  right += oneWay.map((c) => btn(keyOf(c.pos), c.icon ?? '▲', oneWay.length > 1 ? 'big two' : 'big', c.label)).join('');
  right += toggles.map((c) => `<button class="tbtn toggle" data-toggle="${keyOf(c.toggle)}" aria-pressed="false">${c.label.replace(/\s*\(toggle\)/i, '')}</button>`).join('');

  el.innerHTML = `
    <div class="tbar">
      ${btn('Escape', 'II', 'small', 'Pause')}${camera ? btn('KeyC', 'Cam', 'small', 'Change camera') : ''}${metaworld ? btn('KeyV', 'Side', 'small', 'Toggle side view') : ''}${fine ? btn('ShiftLeft', 'Fine', 'small hold', 'Fine control (hold)') : ''}
    </div>
    <div class="tcluster left">${left}</div>
    <div class="tcluster right">${right}</div>`;
  host.appendChild(el);

  const capture = (node, pid) => { try { node.setPointerCapture(pid); } catch { /* pointer already gone */ } };
  // Buttons: press while a finger is down on them.
  const press = (b, code, pid) => {
    capture(b, pid);
    b.classList.add('on');
    held.add(code);
    input.press(code);
  };
  const release = (b, code) => {
    b.classList.remove('on');
    held.delete(code);
    input.release(code);
  };
  el.querySelectorAll('[data-key]').forEach((b) => {
    const code = b.dataset.key;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); press(b, code, e.pointerId); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => release(b, code));
  });
  // Toggles: a tap flips (Input handles the latch), the button shows the state.
  const syncToggles = () => toggles.forEach((c) => {
    const b = el.querySelector(`[data-toggle="${keyOf(c.toggle)}"]`);
    const on = input.toggleState(c) > 0;
    b?.classList.toggle('on', on);
    b?.setAttribute('aria-pressed', String(on));
  });
  el.querySelectorAll('[data-toggle]').forEach((b) => {
    const code = b.dataset.toggle;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); input.press(code); input.release(code); syncToggles(); });
  });
  const unKey = input.onKey(() => setTimeout(syncToggles)); // keyboard Space too
  syncToggles();

  // Stick: drag anywhere inside; distance from the centre is the deflection.
  const st = el.querySelector('.stick');
  if (st) {
    const knob = st.querySelector('.knob');
    let id = null;
    const move = (e) => {
      const r = st.getBoundingClientRect();
      const rad = r.width / 2;
      let dx = (e.clientX - (r.left + rad)) / rad, dy = (e.clientY - (r.top + rad)) / rad;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      input.virtual = { lx: dx, ly: -dy };
      knob.style.transform = `translate(${dx * rad * 0.6}px, ${dy * rad * 0.6}px)`;
    };
    const end = () => { id = null; input.virtual = {}; knob.style.transform = ''; st.classList.remove('on'); };
    st.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; capture(st, id); st.classList.add('on'); move(e); });
    st.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) st.addEventListener(ev, (e) => { if (e.pointerId === id) end(); });
  }
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  return () => {
    for (const code of held) input.release(code);
    input.virtual = {};
    unKey();
    el.remove();
  };
}
