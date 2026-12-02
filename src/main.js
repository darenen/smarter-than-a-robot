import './style.css';
import { TASKS, taskById, createEnv, setupScene } from './envs/registry.js';
import { MW_CONTROLS } from './envs/metaworld/controls.js';
import { MjRenderer } from './render/renderer.js';
import { Input } from './input/input.js';
import { EpisodeRunner } from './game/runner.js';
import * as B from './game/baselines.js';
import * as S from './game/storage.js';
import * as SHOW from './game/show.js';
import { learningChart } from './ui/chart.js';
import { sfx } from './ui/sfx.js';
import { policyIndex, loadPolicy } from './game/policy.js';
import { mountTouchControls, prefersTouch, rockerKeys, spoken } from './ui/touch.js';
import * as KEYS from './game/keys.js';
import * as DAILY from './game/daily.js';
import { tipFor } from './game/tips.js';
import { SUITES, suiteById, groupTasks } from './game/arcade.js';
import { WINDOW } from './envs/dmc/DmcEnv.js';

let POLICIES = {};

/** The trained-here checkpoint with the highest score (for Peek). */
const bestCkpt = (taskId) => POLICIES[taskId]?.reduce((a, b) => (b.eval_return > a.eval_return ? b : a)) ?? null;

const $app = document.getElementById('app');
const $stage = document.getElementById('stage');
const input = new Input();
let renderer = null;
let runner = null;
// Show on-screen controls on touch-first devices, or once someone touches the screen.
let touchSeen = prefersTouch();
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') touchSeen = true; }, { capture: true, passive: true });
const envCache = new Map();

// ---------------------------------------------------------------------------
// helpers
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const controlsOf = (task) => (task.suite === 'metaworld' ? MW_CONTROLS : task.controls);
const suiteName = (s) => (s === 'dmc' ? 'DeepMind Control' : 'Meta-World');
const defaultSpeed = (task) => (task.suite === 'metaworld' ? 0.5 : 1);

// Control levels for the legged bodies (DmcEnv.setLevel). Easy and medium
// results are kept apart from hard ones: their own personal bests and replays.
const assistable = (task) => task.assist === true;
const LEVELS = ['easy', 'medium', 'hard'];
const LEVEL_NAME = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const levelOf = (task, level) => (assistable(task) && (level === 'easy' || level === 'medium') ? level : 'hard');
const resultKey = (task, level) => (levelOf(task, level) === 'hard' ? task.id : `${task.id}+${level}`);
const savedLevel = () => (LEVELS.includes(S.getSetting('level')) ? S.getSetting('level') : 'medium');
const CTRL_NOTE = {
  easy: 'Easy: hold a key and its joint swings that way; let go and it springs back straight. The body also helps keep itself upright, so you can think about stepping.',
  medium: 'Medium: hold a key and its joint swings that way (Shift: only a little); let go and it springs back straight. Balancing is up to you.',
  hard: 'Hard: each key pushes a motor directly, the same controls the robots learn with. Let go and the joint goes limp.',
};
const ctrlModeHTML = (level) => `<div class="field"><label>Difficulty</label><div class="seg" id="ctrlmode">${LEVELS.map((l) => `<button data-level="${l}" class="${l === level ? 'on' : ''}" aria-pressed="${l === level}">${LEVEL_NAME[l]}</button>`).join('')}</div></div>
  <p class="small muted" id="ctrlnote">${CTRL_NOTE[level]}</p>`;
/** Wire the Easy / Medium / Hard switch; remembers the choice. */
function wireCtrlMode(onChange) {
  $app.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => {
    const level = b.dataset.level;
    S.setSetting('level', level);
    $app.querySelectorAll('[data-level]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    $app.querySelector('#ctrlnote').textContent = CTRL_NOTE[level];
    onChange?.(level);
  }));
}
const tipHTML = (id) => (tipFor(id) ? `<p class="tip"><b>Tip</b> ${esc(tipFor(id))}</p>` : '');
const pips = (n) => `<span class="pips" aria-label="difficulty ${n} of 5">${'●'.repeat(n)}<span class="off">${'●'.repeat(5 - n)}</span></span>`;
const newSeed = () => (Math.random() * 2 ** 31) >>> 0;

const KEY_LABELS = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', ShiftLeft: 'Shift' };
const keyLabel = (code) => KEY_LABELS[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '');
const keycaps = (codes, map = null) => codes.map((c) => {
  const k = map ? KEYS.shownKey(map, c) : c;
  return k ? `<kbd>${esc(keyLabel(k))}</kbd>` : '<kbd class="unbound" title="No key: it was given to another action">—</kbd>';
}).join('');

/** Spoken name of each of a control's default keys, e.g. {KeyQ: 'Right hip: forward'}. */
function keyNames(c) {
  if (c.toggle) return { [c.toggle[0]]: c.label.replace(/\s*\(toggle\)/i, '') };
  const k = rockerKeys(c);
  const [na, nb] = spoken(c, k);
  return { [k.a]: na, [k.b]: nb };
}

function controlsTable(task, { edit = false } = {}) {
  const map = KEYS.getKeyMap(task);
  const cap = (c, code) => {
    if (!edit) return keycaps([code], map);
    const k = KEYS.shownKey(map, code);
    return `<button class="kbtn" data-def="${code}" aria-label="Change key for ${esc(keyNames(c)[code] ?? c.label)}, now ${k ? esc(keyLabel(k)) : 'none'}">${k ? esc(keyLabel(k)) : '—'}</button>`;
  };
  const rows = controlsOf(task).map((c) =>
    c.toggle
      ? `<div class="control-row"><span>${esc(c.label)}</span><span class="keys">${cap(c, c.toggle[0])}</span></div>`
      : `<div class="control-row"><span>${esc(c.label)}</span><span class="keys">${cap(c, c.neg[0])} / ${cap(c, c.pos[0])}</span></div>`,
  );
  const extra = edit
    ? `<p class="small muted" id="kmsg" aria-live="polite">Pick a key, then press the one you want. Esc cancels. These keys apply to ${task.suite === 'metaworld' ? 'every Meta-World task' : `every ${esc(task.domain.replace('_', ' '))} task`}.</p>`
    : task.suite === 'metaworld'
      ? '<p class="small muted">Movement is relative to the camera. Hold <kbd>Shift</kbd> for fine moves. <kbd>C</kbd> switches camera. Gamepad: left stick moves, triggers go up/down, A grips.</p>'
      : `<p class="small muted">Hold <kbd>Shift</kbd> for 35% power${assistable(task) ? ' (on Easy and Medium: a smaller swing)' : ''}. <kbd>C</kbd> switches camera. Gamepads work too.</p>`;
  return `<div class="controls-list">${rows.join('')}</div>${extra}`;
}

/** The Controls panel, with a "Change keys" mode (handled below). */
function controlsPanel(task) {
  return `<div class="panel" data-controls="${task.id}"><div class="row" style="justify-content:space-between"><h3>Controls</h3><button class="btn ghost small" data-rebind aria-expanded="false">Change keys</button></div><div class="ctable">${controlsTable(task)}</div></div>`;
}

function renderControlsPanel(panel, edit) {
  const task = taskById(panel.dataset.controls);
  const changed = Object.keys(KEYS.getKeyMap(task)).length > 0;
  panel.querySelector('.ctable').innerHTML = controlsTable(task, { edit })
    + (edit ? `<div class="row" style="margin-top:8px"><button class="btn small" data-rebind-done>Done</button>${changed ? '<button class="btn ghost small" data-rebind-reset>Reset to defaults</button>' : ''}</div>` : '');
  const t = panel.querySelector('[data-rebind]');
  t.hidden = edit;
  t.setAttribute('aria-expanded', String(edit));
}

// Change keys: click a key, then press the new one.
let stopListening = null; // cancels a key button that is waiting for a key press
$app.addEventListener('click', (e) => {
  stopListening?.();
  const panel = e.target.closest('[data-controls]');
  if (!panel) return;
  const task = taskById(panel.dataset.controls);
  if (e.target.closest('[data-rebind]')) {
    renderControlsPanel(panel, true);
    panel.querySelector('.kbtn')?.focus();
  } else if (e.target.closest('[data-rebind-done]')) {
    renderControlsPanel(panel, false);
    panel.querySelector('[data-rebind]').focus();
  } else if (e.target.closest('[data-rebind-reset]')) {
    KEYS.resetKeys(task);
    renderControlsPanel(panel, true);
    panel.querySelector('#kmsg').textContent = 'Back to the default keys.';
    panel.querySelector('.kbtn')?.focus();
  } else if (e.target.closest('.kbtn')) {
    const b = e.target.closest('.kbtn');
    const def = b.dataset.def;
    const was = b.textContent;
    b.classList.add('listening');
    b.textContent = 'press a key';
    const onKey = (ev) => {
      removeEventListener('keydown', onKey, true);
      removeEventListener('pointerdown', onPointer, true);
      stopListening = null;
      if (!b.isConnected) return; // the screen changed: leave the key alone
      ev.preventDefault();
      ev.stopPropagation();
      // ...and its keyup, or Space/Enter would "click" the refocused key button
      const eatUp = (u) => { if (u.code === ev.code) { u.preventDefault(); u.stopPropagation(); removeEventListener('keyup', eatUp, true); } };
      addEventListener('keyup', eatUp, true);
      const focusDef = () => panel.querySelector(`.kbtn[data-def="${def}"]`)?.focus();
      if (ev.code === 'Escape') { renderControlsPanel(panel, true); return focusDef(); }
      if (ev.code in KEYS.RESERVED) {
        renderControlsPanel(panel, true);
        panel.querySelector('#kmsg').textContent = `${keyLabel(ev.code)} can't be used: ${KEYS.RESERVED[ev.code] || 'it is a modifier key'}.`;
        return focusDef();
      }
      KEYS.setBinding(task, def, ev.code);
      renderControlsPanel(panel, true);
      const lost = controlsOf(task).flatMap((c) => (c.toggle ? [c.toggle[0]] : [c.neg[0], c.pos[0]])).filter((d) => !KEYS.shownKey(KEYS.getKeyMap(task), d));
      panel.querySelector('#kmsg').textContent = lost.length
        ? `${keyLabel(ev.code)} was another action's key, so that action has no key now (—). Give it one.`
        : `Saved: ${keyLabel(ev.code)}.`;
      focusDef();
    };
    addEventListener('keydown', onKey, true);
    // a click anywhere else (also outside #app) cancels
    const onPointer = (pe) => { if (pe.target !== b) stopListening?.(); };
    addEventListener('pointerdown', onPointer, true);
    stopListening = () => {
      removeEventListener('keydown', onKey, true);
      removeEventListener('pointerdown', onPointer, true);
      stopListening = null;
      b.classList.remove('listening');
      b.textContent = was;
    };
  }
});

function ensureRenderer() {
  if (!renderer) renderer = new MjRenderer($stage);
  return renderer;
}

async function getEnv(taskId) {
  if (envCache.has(taskId)) {
    // LRU: move to the back so it's evicted last
    const p = envCache.get(taskId);
    envCache.delete(taskId);
    envCache.set(taskId, p);
  } else {
    envCache.set(taskId, createEnv(taskId));
    if (envCache.size > 4) {
      const [oldId, oldP] = envCache.entries().next().value;
      envCache.delete(oldId);
      oldP.then((e) => e.p.dispose()).catch(() => {});
    }
  }
  return envCache.get(taskId);
}

function stopRunner() {
  runner?.stop();
  runner = null;
}

function setScreen(html, { playing = false } = {}) {
  $app.classList.toggle('playing', playing);
  input.capture = playing;
  $app.innerHTML = html;
  $app.scrollTop = 0;
  // Keyboard and screen-reader users land on the new content instead of <body>.
  const modal = $app.querySelector('.modal');
  if (modal) {
    asDialog(modal);
    modal.querySelector('button, a[href], select, input')?.focus();
  } else if (!playing) {
    const h = $app.querySelector('h1, h2');
    if (h) {
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    }
  }
}

/** Mark a .modal as a dialog named by its heading. */
function asDialog(modal) {
  const h = modal.querySelector('h2, .verdict');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  if (h) {
    h.id ||= `dlg-${Math.random().toString(36).slice(2, 8)}`;
    modal.setAttribute('aria-labelledby', h.id);
  }
}

// Tab stays inside an open dialog.
addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const modals = $app.querySelectorAll('.modal');
  const modal = modals[modals.length - 1];
  if (!modal) return;
  const items = [...modal.querySelectorAll('button, a[href], select, input, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  if (i === -1 || (e.shiftKey && i === 0) || (!e.shiftKey && i === items.length - 1)) {
    e.preventDefault();
    items[e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1)].focus();
  }
});

function topbar(active) {
  const link = (href, label, key) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`;
  return `<header class="topbar wrap">
    <a class="brand" href="#/">Smarter than a <span>Robot</span>?</a>
    <nav class="nav">${link('#/show', 'Game Show', 'show')}${link('#/daily', 'Daily', 'daily')}${link('#/arcade', 'Arcade', 'arcade')}${link('#/about', '<span class="lg">How it works</span><span class="sm">About</span>', 'about')}<a href="#" data-mute aria-label="Toggle sound">${sfx.muted ? 'Sound off' : 'Sound on'}</a></nav>
  </header>`;
}

$app.addEventListener('click', (e) => {
  const m = e.target.closest('[data-mute]');
  if (!m) return;
  e.preventDefault();
  m.textContent = sfx.toggle() ? 'Sound off' : 'Sound on';
});

const isTouchOnly = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

// ---------------------------------------------------------------------------
// Attract mode: a scripted Meta-World robot works in the background of menus.
let attractOn = false;
async function startAttract() {
  if (attractOn) return;
  // The background demo downloads a Meta-World scene; skip it on slow or metered connections.
  const net = navigator.connection;
  if (net?.saveData || /2g|3g/.test(net?.effectiveType ?? '')) return;
  // ...and when the player has asked for less motion.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  attractOn = true;
  const ids = ['pick-place-v3', 'basketball-v3', 'door-open-v3', 'push-v3', 'drawer-open-v3', 'faucet-open-v3'];
  try {
    const id = ids[Math.floor(Math.random() * ids.length)];
    const env = await getEnv(id);
    if (!attractOn) return;
    env.reset(newSeed());
    setupScene(ensureRenderer(), env);
    renderer.setInset(null);
    renderer.setCamera('Side');
    stopRunner();
    runner = new EpisodeRunner({
      env, renderer, input, speed: 0.5, autopilot: true,
      onEnd: () => setTimeout(() => { if (attractOn && runner) { env.reset(newSeed()); runner.play(); } }, 900),
    });
    runner.play();
  } catch (e) {
    console.warn('attract mode failed', e);
  }
}
function stopAttract() {
  attractOn = false;
  stopRunner();
}

// ---------------------------------------------------------------------------
// Router
const routes = {
  '': titleScreen,
  arcade: arcadeScreen,
  task: taskScreen,
  show: showIntro,
  daily: dailyScreen,
  about: aboutScreen,
};
let cancelEpisode = null; // set while an episode is on screen
function route() {
  stopListening?.();
  // Navigating away (e.g. the Back button) abandons the episode: no result
  // screen pops up later, and its key/touch handlers are removed.
  cancelEpisode?.();
  const [, name = '', arg] = location.hash.split('/');
  input.enabled = true;
  (routes[name] ?? titleScreen)(arg && decodeURIComponent(arg));
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------------------
// Title
function titleScreen() {
  const st = S.showStats();
  const nBest = TASKS.filter((t) => S.getBest(t.id)).length;
  setScreen(`<section class="screen clear title-screen">
    <div>
      <div class="marquee">
        <div class="eyebrow">LIVE FROM A MUJOCO SIMULATOR NEAR YOU</div>
        <h1 class="title-main">Are you smarter<br/>than a <span class="robot-word">robot?</span></h1>
        <p class="tagline">No trivia. The questions are real robot-learning benchmarks: DeepMind Control and Meta-World, running in your browser on the real physics engine. Take the controls and see if you can beat the RL agents from the papers.</p>
        <div class="row title-actions">
          <a class="btn big" href="#/show">Play the game show</a>
          <a class="btn ghost big" href="#/arcade">Arcade: pick any benchmark</a>
        </div>
        <div class="row title-actions"><a class="daily-link" href="#/daily">${dailyTeaser()}</a></div>
      </div>
      <div class="stats-strip">
        <span><b>${TASKS.length}</b> benchmarks</span>
        <span><b>4</b> robot opponents</span>
        <span><b>${nBest}</b> played by you</span>
        <span>best show winnings <b>${SHOW.money(st.bestWinnings)}</b></span>
        <a href="#/about">How it works</a>
      </div>
    </div>
  </section>`);
  startAttract();
}

// ---------------------------------------------------------------------------
// Arcade: one tab per benchmark suite, tasks grouped inside each tab.
function arcadeCard(t) {
  const lv = ['hard', 'medium', 'easy'].find((l) => S.getBest(resultKey(t, l)));
  const mine = lv ? S.getBest(resultKey(t, lv)) : null;
  const best = B.best(t.id);
  const ex = B.expert(t.id);
  let bot = '';
  if (t.suite === 'dmc') bot = best ? `Best robot <span class="bot">${Math.round(best.value)}</span>` : `Random <span class="bot">${Math.round(B.randomScore(t.id))}</span>`;
  else bot = ex ? `Expert <span class="bot">${ex.medianSteps} steps</span>` : '';
  let you = '<span class="muted">not played</span>';
  if (mine) you = t.suite === 'dmc' ? `You <span class="you">${Math.round(mine.score)}</span>${lv && lv !== 'hard' ? ` <span class="muted">(${lv})</span>` : ''}` : mine.success ? `You <span class="you">${mine.successStep} steps</span>` : '<span class="muted">not solved yet</span>';
  return `<a class="card${mine ? ' played' : ''}" href="#/task/${encodeURIComponent(t.id)}">
    <div class="meta">${pips(t.difficulty)}${mine ? '<span class="tick" aria-label="played">✓</span>' : ''}</div>
    <h3>${esc(t.name)}</h3>
    <div class="blurb">${esc(t.blurb)}</div>
    <div class="meta"><span>${you}</span><span>${bot}</span></div>
  </a>`;
}

function arcadePanel(suiteId) {
  const suite = suiteById(suiteId);
  return `<p class="suite-about">${esc(suite.about)}</p>
    ${groupTasks(suiteId, TASKS).map((g, i) => `<section class="task-group" aria-labelledby="grp-${i}">
      <h3 id="grp-${i}">${esc(g.name)} <span class="count">${g.tasks.length}</span></h3>
      <div class="grid">${g.tasks.map(arcadeCard).join('')}</div>
    </section>`).join('')}`;
}

function arcadeScreen(arg) {
  startAttract();
  let tab = suiteById(arg) ? arg : S.getSetting('arcadeTab', 'dmc');
  if (!suiteById(tab)) tab = 'dmc';
  const played = (id) => TASKS.filter((t) => t.suite === id && S.getBest(t.id)).length;
  const total = (id) => TASKS.filter((t) => t.suite === id).length;
  const tabBtn = (s) => `<button role="tab" id="tab-${s.id}" class="suite-tab ${s.id}" data-tab="${s.id}" aria-controls="arcade-panel">
      <span class="st-name">${esc(s.name)}</span>
      <span class="st-sub">${esc(s.sub)}</span>
      <span class="st-prog"><span class="bar"><i style="width:${(100 * played(s.id)) / total(s.id)}%"></i></span>${played(s.id)} of ${total(s.id)} played</span>
    </button>`;
  setScreen(`${topbar('arcade')}<section class="screen"><div class="wrap">
    <h2>Arcade</h2>
    <p class="muted">Pick a benchmark, then any task in it. Play as often as you like.</p>
    <div class="suite-tabs" role="tablist" aria-label="Benchmarks">${SUITES.map(tabBtn).join('')}</div>
    <div id="arcade-panel" role="tabpanel"></div>
  </div></section>`);
  const tabs = [...$app.querySelectorAll('[role=tab]')];
  const panel = $app.querySelector('#arcade-panel');
  const select = (id, focus = false) => {
    tab = id;
    S.setSetting('arcadeTab', id);
    for (const b of tabs) {
      const on = b.dataset.tab === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    panel.setAttribute('aria-labelledby', `tab-${id}`);
    panel.innerHTML = arcadePanel(id);
    // Scrolled down past the (sticky) tabs: start the new list at its top.
    const bar = $app.querySelector('.suite-tabs');
    const top = $app.scrollTop + panel.getBoundingClientRect().top - $app.getBoundingClientRect().top - bar.offsetHeight;
    if ($app.scrollTop > top) $app.scrollTop = top;
    // Keep the tab in the address so Back from a task returns to it.
    if (location.hash !== `#/arcade/${id}`) history.replaceState(null, '', `#/arcade/${id}`);
  };
  select(tab);
  for (const b of tabs) {
    b.addEventListener('click', () => select(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(b);
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(tabs[(j + tabs.length) % tabs.length].dataset.tab, true);
    });
  }
}

/** Go to the arcade on a suite's tab. */
function goArcade(suite) {
  const h = `#/arcade/${suite}`;
  if (location.hash === h) arcadeScreen(suite);
  else location.hash = h;
}

// ---------------------------------------------------------------------------
// Task page
function taskScreen(id) {
  const task = taskById(id);
  if (!task) return arcadeScreen();
  startAttract();
  const methods = B.METHOD_IDS.filter((m) => B.curve(id, m));
  let method = S.getSetting('method', 'tdmpc2');
  if (!methods.includes(method)) method = methods[0];
  let step = Math.min(S.getSetting('step', 100000), method ? B.maxStep(id, method) : 0);
  let speed = S.getSetting(`speed:${task.suite}`, defaultSpeed(task));
  let level = levelOf(task, savedLevel());
  const mine = S.getBest(resultKey(task, level));
  const ex = B.expert(id);
  const bestLine = (b) => (b ? `Your best${assistable(task) ? ` on ${level}` : ''}: <span class="you">${task.suite === 'dmc' ? Math.round(b.score) : b.success ? `solved in ${b.successStep} steps` : 'not solved yet'}</span> (${b.attempts} ${b.attempts === 1 ? 'try' : 'tries'})` : '');

  const robotLine = () => {
    if (!method) return `<p>No published RL curves for this task. Random policy scores <span class="bot">${Math.round(B.randomScore(id))}</span>.</p>`;
    const v = B.scoreAt(id, method, step);
    return task.suite === 'dmc'
      ? `<div class="big-number robot-score">${Math.round(v)}</div><div class="muted small">${B.METHODS[method].name} after ${B.fmtSteps(step)} steps</div>`
      : `<div class="big-number robot-score">${Math.round(v * 100)}%</div><div class="muted small">success rate, ${B.METHODS[method].name} after ${B.fmtSteps(step)} steps</div>`;
  };

  setScreen(`${topbar('arcade')}<section class="screen"><div class="wrap">
    <p><a class="back" href="#/arcade/${task.suite}">← ${suiteName(task.suite)} benchmarks</a></p>
    <div class="task-layout">
      <div>
        <div class="row"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${pips(task.difficulty)}<code class="muted small">${esc(id)}</code></div>
        <h2 style="margin:10px 0 8px">${esc(task.name)}</h2>
        <p class="muted">${esc(task.blurb)}</p>
        ${tipHTML(id)}
        <div class="panel"><h3>How you're scored</h3>${task.suite === 'dmc'
          ? `<p>No time limit. Every control step pays a reward between 0 and 1 from the original dm_control reward function, and your score is your best ${WINDOW.toLocaleString('en-US')} steps in a row (${episodeSeconds(task)} s of simulated time), out of 1000: the same length as the robots' episodes, so it's the number RL papers report. Beat the robot and the run ends; or press <kbd>Esc</kbd> and End whenever you like.</p>`
          : `<p>You have 500 steps (6.25 s of simulated time) to satisfy Meta-World's success check. The scripted expert policy needs a median of <b>${ex?.medianSteps ?? '?'}</b> steps. A random policy solves it ${Math.round((B.randomScore(id) ?? 0) * 100)}% of the time.</p>`}
          <p id="mybest">${bestLine(mine)}</p>
        </div>
        ${controlsPanel(task)}
      </div>
      <div>
        <div class="panel">
          <h3>Your robot opponent</h3>
          ${methods.length ? `<div class="field"><label for="m">Algorithm</label><select id="m">${methods.map((m) => `<option value="${m}" ${m === method ? 'selected' : ''}>${B.METHODS[m].name} (${B.METHODS[m].year})</option>`).join('')}</select></div>
          <div class="field"><label for="s">Training steps: <span id="slab">${B.fmtSteps(step)}</span></label><input id="s" type="range" min="0" max="${B.maxStep(id, method)}" step="50000" value="${step}"></div>` : ''}
          <div id="robot">${robotLine()}</div>
          <div id="chart">${learningChart(id, { suite: task.suite, opponent: method ? { step, value: B.scoreAt(id, method, step) } : null })}</div>
        </div>
        <div class="panel">
          <div class="field"><label>Speed</label><div class="seg" id="speed">${[0.25, 0.5, 1].map((s) => `<button data-speed="${s}" class="${s === speed ? 'on' : ''}">${s === 1 ? 'Real time' : s + '×'}</button>`).join('')}</div></div>
          <p class="small muted">Speed only changes how fast time passes for you. The benchmark is identical either way, and scores are counted in control steps.</p>
          ${assistable(task) ? ctrlModeHTML(level) : ''}
          ${task.suite === 'metaworld' ? `<div class="field"><label>Mode</label><div class="seg" id="mode"><button data-mode="timed" class="on" aria-pressed="true">Timed</button><button data-mode="practice" aria-pressed="false">Practice</button></div></div>
          <p class="small muted" id="modenote">${MODE_NOTE.timed}</p>` : ''}
          ${isTouchOnly() ? '<p class="notice">You will need a keyboard or a gamepad to play.</p>' : ''}
          <div class="row"><button class="btn big" id="play">Play</button>${task.suite === 'metaworld' ? '<button class="btn robot" id="watch">Watch the robot</button>' : ''}<button class="btn ghost" id="replay" ${S.getRun(resultKey(task, level)) ? '' : 'hidden'}>Watch your best run</button></div>
        </div>
        ${task.suite === 'dmc' && POLICIES[id] ? `<div class="panel"><h3>Watch a robot learn</h3>
          <p class="small muted">SAC agents trained for this site on the same benchmark (stable-baselines3, CPU). Pick how much practice it gets, then watch it play live in your browser.</p>
          ${Math.max(...POLICIES[id].map((c) => c.eval_return)) < 50 ? `<p class="small"><b>Spoiler:</b> this robot never figured it out (best score ${Math.round(Math.max(...POLICIES[id].map((c) => c.eval_return)))} after ${B.fmtSteps(POLICIES[id].at(-1).step)} steps). Watch what failure looks like, then show it how it's done.</p>` : ''}
          <div class="field"><label for="ck">Checkpoint</label><select id="ck">${POLICIES[id].map((c) => `<option value="${c.step}">${B.fmtSteps(c.step)} steps (scored ${Math.round(c.eval_return)})</option>`).join('')}</select></div>
          <button class="btn robot" id="watchdmc">Watch it play</button></div>` : ''}
      </div>
    </div>
  </div></section>`);

  const refresh = () => {
    $app.querySelector('#robot').innerHTML = robotLine();
    $app.querySelector('#chart').innerHTML = learningChart(id, { suite: task.suite, opponent: method ? { step, value: B.scoreAt(id, method, step) } : null });
    const lab = $app.querySelector('#slab');
    if (lab) lab.textContent = B.fmtSteps(step);
  };
  $app.querySelector('#m')?.addEventListener('change', (e) => {
    method = e.target.value;
    S.setSetting('method', method);
    const s = $app.querySelector('#s');
    s.max = B.maxStep(id, method);
    step = Math.min(step, +s.max);
    s.value = step;
    refresh();
  });
  $app.querySelector('#s')?.addEventListener('input', (e) => { step = +e.target.value; S.setSetting('step', step); refresh(); });
  $app.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => {
    speed = +b.dataset.speed;
    S.setSetting(`speed:${task.suite}`, speed);
    $app.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  const opponent = () => (method ? { method, step, value: B.scoreAt(id, method, step) } : null);
  let practice = false;
  $app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    practice = b.dataset.mode === 'practice';
    $app.querySelectorAll('[data-mode]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    $app.querySelector('#modenote').textContent = MODE_NOTE[b.dataset.mode];
    $app.querySelector('#play').textContent = practice ? 'Start practice' : 'Play';
  }));
  wireCtrlMode((l) => {
    level = levelOf(task, l);
    $app.querySelector('#mybest').innerHTML = bestLine(S.getBest(resultKey(task, level)));
    $app.querySelector('#replay').hidden = !S.getRun(resultKey(task, level));
  });
  $app.querySelector('#play').addEventListener('click', () => (practice ? arcadePractice(task, speed, opponent()) : arcadePlay(task, speed, opponent(), level)));
  $app.querySelector('#watchdmc')?.addEventListener('click', async () => {
    const st = +$app.querySelector('#ck').value;
    const env = await getEnv(id);
    env.policy = await loadPolicy(id, st);
    const r = await playEpisode({ task, speed: 1, autopilot: true, title: `${task.name} · SAC @ ${B.fmtSteps(st)}` });
    if (r) showResult({ task, r: { ...r, autopilot: true }, opponent: null, mark: { step: st, value: r.score, label: `This robot (SAC trained here, ${B.fmtSteps(st)})` }, buttons: [{ label: 'Back to benchmark', primary: true, on: () => taskScreen(id) }, { label: 'Play it yourself', on: () => arcadePlay(task, speed, opponent(), level) }] });
    else taskScreen(id);
  });
  $app.querySelector('#replay')?.addEventListener('click', async () => {
    const run = S.getRun(resultKey(task, level));
    if (!run) return;
    const r = await playEpisode({ task, speed: run.speed ?? defaultSpeed(task), replay: { actions: run.actions, n: run.n, endless: run.endless, level: run.level }, seed: run.seed, title: `${task.name} · your best run` });
    const same = !r || (task.suite === 'dmc' ? Math.abs(r.score - run.score) < 1e-6 : r.success === run.success && r.successStep === run.successStep);
    if (same) return taskScreen(id);
    setScreen(`<div class="modal"><div class="sheet"><h2>The replay came out different</h2>
      <p class="muted">Recorded: ${task.suite === 'dmc' ? Math.round(run.score) : run.success ? `solved in ${run.successStep} steps` : 'not solved'}. Replayed: ${task.suite === 'dmc' ? Math.round(r.score) : r.success ? `solved in ${r.successStep} steps` : 'not solved'}. The physics engine or the site changed since you recorded it, so the same inputs no longer give the same result.</p>
      <button class="btn" id="ok">Back to benchmark</button></div></div>`);
    $app.querySelector('#ok').addEventListener('click', () => taskScreen(id));
  });
  $app.querySelector('#watch')?.addEventListener('click', async () => {
    await playEpisode({ task, speed, autopilot: true, title: `${task.name} · robot demo`, opponent: null });
    taskScreen(id);
  });
}

function episodeSeconds(task) {
  const dt = { cartpole: 0.01, pendulum: 0.02, point_mass: 0.02, reacher: 0.02, ball_in_cup: 0.02, finger: 0.02, acrobot: 0.01, cheetah: 0.01, walker: 0.025, hopper: 0.02, humanoid: 0.025 }[task.domain] ?? 0.02;
  return Math.round(dt * task.horizon);
}

async function arcadePlay(task, speed, opponent, level = 'hard') {
  stopAttract();
  level = levelOf(task, level);
  // DMC: no time limit (best 1000 steps in a row); Meta-World keeps its 500-step benchmark
  const r = await playEpisode({ task, speed, opponent, title: task.name, allowRestart: true, endless: task.suite === 'dmc', level });
  if (!r) return taskScreen(task.id);
  const pb = S.recordResult(resultKey(task, level), r);
  showResult({
    task, r, opponent, pb,
    buttons: [
      { label: 'Play again', primary: true, on: () => arcadePlay(task, speed, opponent, level) },
      { label: 'Back to benchmark', on: () => taskScreen(task.id) },
      { label: 'All benchmarks', on: () => goArcade(task.suite) },
    ],
  });
}

const MODE_NOTE = {
  timed: 'The real benchmark: 500 steps, and your best run is saved.',
  practice: 'No step limit and a live distance-to-goal readout. Practice runs don\'t count toward your best and aren\'t saved as replays.',
};

/** Meta-World practice: no step limit, nothing recorded. */
async function arcadePractice(task, speed, opponent) {
  stopAttract();
  const r = await playEpisode({ task, speed, title: `${task.name} · practice`, allowRestart: true, practice: true });
  if (!r) return taskScreen(task.id);
  showResult({
    task, r, opponent: null, verdict: { win: null },
    header: '<p class="notice small">Practice run: it doesn\'t count toward your best and isn\'t saved as a replay.</p>',
    buttons: [
      { label: 'Practice again', primary: true, on: () => arcadePractice(task, speed, opponent) },
      { label: 'Play for real', on: () => arcadePlay(task, speed, opponent) },
      { label: 'Back to benchmark', on: () => taskScreen(task.id) },
    ],
  });
}

/** A Meta-World task's distance-to-goal, for the practice HUD. */
const fmtDist = (d, unit) => (unit === 'rad' ? `${((Math.max(0, d) * 180) / Math.PI).toFixed(1)}°` : `${(Math.max(0, d) * 100).toFixed(1)} cm`);

// ---------------------------------------------------------------------------
// Playing an episode
/**
 * Loads the task, shows the HUD, counts down, runs one episode.
 * Resolves with {suite, score, success, successStep, steps, seed} or null if quit.
 */
async function playEpisode({ task, speed, autopilot = false, opponent = null, title, allowRestart = false, target = null, seed: fixedSeed = null, replay = null, practice = false, endless = false, level = 'hard' }) {
  // `replay` = {actions: Float32Array, n, endless, level}: play back recorded inputs (your best run)
  // `practice` (Meta-World): no step limit, distance readout, nothing recorded
  // `endless` (DMC): no time limit; the score is your best WINDOW steps in a
  //   row, and the run ends once that beats the target (or when you end it)
  // `level` (DMC legged bodies): 'easy' | 'medium' | 'hard', see DmcEnv.setLevel
  if (replay) {
    autopilot = true;
    endless = !!replay.endless;
    level = replay.level ?? 'hard';
  }
  stopAttract();
  input.enabled = true;
  setScreen(`<div class="loading"><div><div class="spinner"></div><div class="display">Loading ${esc(task.name)}…</div></div></div>`, { playing: true });
  const startedAt = location.hash;
  let env;
  try {
    env = await getEnv(task.id);
    if (location.hash !== startedAt) return new Promise(() => {}); // navigated away while loading
  } catch (e) {
    console.error(e);
    setScreen(`<div class="modal"><div class="sheet"><h2>Couldn't load that benchmark</h2><p class="muted">${esc(e.message)}</p><button class="btn" onclick="history.back()">Back</button></div></div>`, { playing: true });
    return null;
  }
  const seed = fixedSeed ?? newSeed();
  const goalValue = target ?? opponent?.value ?? null;
  endless = endless && env.suite === 'dmc';
  env.setPractice?.(practice);
  env.setLevel?.(level);
  env.setEndless?.(endless, replay ? replay.actions.length / replay.n : Infinity);
  if (env.suite === 'dmc') env.goal = endless && !replay ? goalValue : null;
  env.reset(seed);
  const r3 = ensureRenderer();
  setupScene(r3, env);
  input.setControls(env.task.controls);
  const keyMap = KEYS.getKeyMap(task);
  input.setRemap(keyMap);

  const isMw = env.suite === 'metaworld';
  const noLimit = practice || endless;
  const keys = controlsOf(task).map((c) => c.toggle
    ? `<span class="k">${keycaps(c.toggle, keyMap)} ${esc(c.label)}</span>`
    : `<span class="k">${keycaps([c.neg[0]], keyMap)}${keycaps([c.pos[0]], keyMap)} ${esc(c.label)}</span>`).join('');

  setScreen(`<div class="hud">
    <div class="hud-top">
      <div class="hud-box hud-title"><span class="badge ${task.suite}">${suiteName(task.suite)}</span><span class="name">${esc(title)}</span>${practice ? '<span class="you small">NOT RECORDED</span>' : replay ? '<span class="you small">REPLAY OF YOUR BEST RUN</span>' : autopilot ? '<span class="bot small">ROBOT DRIVING</span>' : ''}${env.assist ? `<span class="you small">${env.level.toUpperCase()} CONTROLS</span>` : ''}</div>
      <div class="hud-box hud-time"><div class="row" style="justify-content:space-between"><span class="small muted">${noLimit ? 'NO TIME LIMIT' : 'TIME'}</span><span class="small" id="tlabel"></span></div>${noLimit ? '' : '<div class="bar"><i id="tbar"></i></div>'}</div>
      <div class="hud-box hud-score">${isMw
        ? `<div class="line"><span>GOAL</span><div class="bar goal"><i id="gbar"></i></div><span class="num" id="gnum">0%</span></div>
           <div class="line"><span>STEPS</span><div class="bar you"><i id="sbar"></i>${B.expert(task.id) ? `<span class="mark" style="left:${(B.expert(task.id).medianSteps / env.horizon) * 100}%" title="Robot expert median"></span>` : ''}</div><span class="num" id="snum">0</span></div>
           ${practice ? `<div class="line"><span>TO GOAL</span><span class="dist" id="dnum"></span><span></span></div>` : ''}
           <div class="line"><span>GRIP</span><span class="grip" id="grip">OPEN</span><span></span></div>`
        : endless
          ? `<div class="line"><span class="you">BEST</span><div class="bar you"><i id="ybar"></i>${goalValue !== null ? `<span class="mark" style="left:${goalValue / 10}%" title="The robot's score"></span>` : ''}</div><span class="num" id="ynum">0</span></div>
           <div class="line"><span>NOW</span><div class="bar"><i id="wbar"></i></div><span class="num" id="wnum">0</span></div>
           <div class="small muted">${goalValue !== null ? `Beat <b class="bot">${Math.round(goalValue)}</b> over any ${WINDOW.toLocaleString('en-US')} steps in a row` : `Score: your best ${WINDOW.toLocaleString('en-US')} steps in a row`}</div>`
          : `<div class="line">${autopilot && !replay ? '<span class="bot">ROBOT</span>' : '<span class="you">YOU</span>'}<div class="bar ${autopilot && !replay ? 'bot' : 'you'}"><i id="ybar"></i>${goalValue !== null ? `<span class="mark" style="left:${goalValue / 10}%"></span>` : ''}</div><span class="num" id="ynum">0</span></div>
           ${goalValue !== null ? `<div class="line"><span class="bot">ROBOT</span><div class="bar bot"><i id="rbar"></i></div><span class="num" id="rnum">0</span></div><div class="small muted">Robot bar = its pace toward ${Math.round(goalValue)}</div>` : ''}`}
      </div>
    </div>
    <div class="hud-bottom">
      <div class="hud-box hud-keys">${replay ? '<span class="k">Replaying your recorded inputs: same seed, same physics, same result.</span>' : autopilot ? `<span class="k">Sit back. ${isMw ? 'This is Meta-World\'s scripted expert.' : 'A SAC agent trained for this site is driving.'}</span>` : keys}</div>
      <div class="row" style="align-items:flex-end">${isMw ? '' : '<div class="reward-meter" title="reward this step"><i id="rmeter"></i></div>'}
        <div class="hud-box hud-hint"><kbd>Esc</kbd> ${endless && !autopilot ? 'pause or end' : 'pause'} · <kbd>C</kbd> camera${isMw ? ' · <kbd>V</kbd> side view' : ''}<br/>speed ${speed === 1 ? 'real time' : speed + '×'}</div></div>
    </div>
  </div><div id="overlay"></div>`, { playing: true });

  const $ = (sel) => $app.querySelector(sel);
  // Keep the Meta-World side-view inset in the free space between the HUD
  // boxes: top-right normally, left of the screen with touch controls.
  const placeInset = () => {
    if (!isMw) return;
    const top = ($('.hud-top')?.getBoundingClientRect().bottom ?? 140) + 10;
    const lower = $('.tcluster.left') ?? $('.hud-keys');
    const bottom = lower ? innerHeight - lower.getBoundingClientRect().top + 10 : 16;
    r3.insetLayout = { side: unTouch ? 'left' : 'right', top, bottom };
  };
  addEventListener('resize', placeInset);
  let unTouch = null;
  const addTouch = () => {
    if (unTouch || autopilot) return;
    $('.hud').classList.add('touch-mode');
    unTouch = mountTouchControls($('.hud'), input, env.task.controls, { metaworld: isMw });
    placeInset();
  };
  if (touchSeen || prefersTouch()) addTouch();
  placeInset();
  const onFirstTouch = (e) => { if (e.pointerType === 'touch') addTouch(); };
  window.addEventListener('pointerdown', onFirstTouch);
  const els = { tbar: $('#tbar'), tlabel: $('#tlabel'), ybar: $('#ybar'), ynum: $('#ynum'), wbar: $('#wbar'), wnum: $('#wnum'), rbar: $('#rbar'), rnum: $('#rnum'), gbar: $('#gbar'), gnum: $('#gnum'), sbar: $('#sbar'), snum: $('#snum'), dnum: $('#dnum'), grip: $('#grip'), rmeter: $('#rmeter') };
  const overlay = $('#overlay');
  let lastT = -1;
  let bannerShown = false;
  const updateHud = (e) => {
    if (e.t === lastT) return;
    lastT = e.t;
    const frac = Math.min(1, e.t / e.horizon);
    if (noLimit) els.tlabel.textContent = `${(e.t * e.controlDt / speed).toFixed(1)} s`;
    else {
      els.tbar.style.width = `${frac * 100}%`;
      els.tlabel.textContent = `${((e.horizon - e.t) * e.controlDt / speed).toFixed(1)} s left`;
    }
    if (els.dnum) {
      const thr = e.task.threshold ?? 0;
      els.dnum.innerHTML = `${fmtDist(e.dist, e.task.unit)} <span class="muted">need ${thr > 0 ? '≤ ' + fmtDist(thr, e.task.unit) : '0'}</span>`;
      els.dnum.classList.toggle('ok', e.dist <= thr);
    }
    if (isMw) {
      els.gbar.style.width = `${e.progress * 100}%`;
      els.gnum.textContent = `${Math.round(e.progress * 100)}%`;
      els.sbar.style.width = `${frac * 100}%`;
      els.snum.textContent = e.t;
      const closed = (runner?.lastAction?.[3] ?? -1) > 0;
      els.grip.textContent = closed ? 'CLOSED' : 'OPEN';
      els.grip.classList.toggle('closed', closed);
      if (e.success && !bannerShown) {
        bannerShown = true;
        if (!autopilot) sfx.solved();
        overlay.insertAdjacentHTML('beforeend', `<div class="banner">SOLVED IN ${e.successStep} STEPS!</div>`);
      }
    } else if (endless) {
      els.ybar.style.width = `${e.best / 10}%`;
      els.ynum.textContent = Math.round(e.best);
      els.wbar.style.width = `${e.windowRet / 10}%`;
      els.wnum.textContent = Math.round(e.windowRet);
      if (els.rmeter) els.rmeter.style.height = `${e.lastReward * 100}%`;
    } else {
      els.ybar.style.width = `${e.ret / 10}%`;
      els.ynum.textContent = Math.round(e.ret);
      if (els.rbar) {
        els.rbar.style.width = `${(goalValue * frac) / 10}%`;
        els.rnum.textContent = Math.round(goalValue * frac);
      }
      if (els.rmeter) els.rmeter.style.height = `${e.lastReward * 100}%`;
    }
  };

  return new Promise((resolve) => {
    let paused = false;
    let finished = false;
    const unKey = input.onKey((code) => {
      if (code === 'KeyC') r3.cycleCamera();
      if (code === 'KeyV' && isMw) r3.setInset(r3.inset ? null : setupInsetDef());
      if (code === 'Escape' && runner && !finished) togglePause();
    });
    const setupInsetDef = () => ({ name: 'Side', pos: [1.05, 0.68, 0.38], target: [0, 0.68, 0.12], fov: 42 });
    const onHide = () => { if (document.hidden && runner?.running && !paused && !finished) togglePause(); };
    document.addEventListener('visibilitychange', onHide);
    const cleanup = () => {
      cancelEpisode = null;
      unKey();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pointerdown', onFirstTouch);
      removeEventListener('resize', placeInset);
      unTouch?.();
      r3.insetLayout = null;
      env.setPractice?.(false);
      env.setLevel?.('hard');
      env.setEndless?.(false);
      if (env.suite === 'dmc') env.goal = null;
      input.setRemap(null);
    };
    const done = (val) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(val);
    };
    cancelEpisode = () => {
      if (finished) return;
      finished = true;
      stopRunner();
      cleanup();
    };
    let focusBeforePause = null;
    const togglePause = () => {
      paused = !paused;
      runner.pause(paused);
      if (paused) {
        focusBeforePause = document.activeElement;
        const canEnd = endless && !autopilot;
        overlay.innerHTML = `<div class="modal"><div class="sheet"><h2>Paused</h2><p class="muted">${canEnd ? `The benchmark is frozen. <b>End</b> scores your best ${WINDOW.toLocaleString('en-US')} steps so far (${Math.round(env.best)}).` : 'The benchmark is frozen mid-episode.'}</p><div class="row">
          <button class="btn" id="resume">Resume</button>${canEnd ? '<button class="btn ghost" id="end">End</button>' : ''}${allowRestart ? '<button class="btn ghost" id="restart">Restart</button>' : ''}<button class="btn ghost" id="quit">Quit</button></div></div></div>`;
        overlay.querySelector('#resume').onclick = togglePause;
        overlay.querySelector('#end')?.addEventListener('click', () => { overlay.innerHTML = ''; paused = false; env.finish(); runner.finish(); });
        overlay.querySelector('#restart')?.addEventListener('click', () => { stopRunner(); cleanup(); finished = true; playEpisode({ task, speed, autopilot, opponent, title, allowRestart, target, seed: fixedSeed, replay, practice, endless, level }).then(resolve); });
        overlay.querySelector('#quit').onclick = () => { stopRunner(); done(null); };
        asDialog(overlay.querySelector('.modal'));
        overlay.querySelector('#resume').focus();
      } else {
        overlay.innerHTML = '';
        // back to where you were (a touch button), or nowhere so keys drive the robot
        if (focusBeforePause?.isConnected && focusBeforePause !== document.body) focusBeforePause.focus();
        else document.activeElement?.blur?.();
      }
    };

    stopRunner();
    const run = (runner = new EpisodeRunner({
      env, renderer: r3, input, speed, autopilot,
      record: !autopilot && !practice,
      // past the end of the tape (the replay diverged): no input
      replay: replay && ((t) => (t < replay.actions.length / replay.n ? Array.from(replay.actions.subarray(t * replay.n, (t + 1) * replay.n)) : new Array(replay.n).fill(0))),
      onFrame: updateHud,
      onEnd: (e) => {
        const beat = endless && e.goal !== null && e.best > e.goal;
        if (beat) {
          sfx.solved();
          overlay.insertAdjacentHTML('beforeend', '<div class="banner">YOU BEAT THE ROBOT!</div>');
        }
        setTimeout(() => {
          stopRunner();
          done({ suite: e.suite, score: e.score, ret: e.ret, success: !!e.success, successStep: e.successStep ?? null, steps: e.t, seed, speed, autopilot, endless, level: e.level ?? 'hard', tape: run.tape, nInputs: env.nInputs });
        }, (isMw && e.success) || beat ? 1300 : 500);
      },
    }));
    runner.show();
    // countdown
    let n = 3;
    const tick = () => {
      if (finished) return;
      if (n === 0) {
        sfx.go();
        overlay.innerHTML = '<div class="countdown"><span>GO!</span></div>';
        setTimeout(() => { if (overlay.querySelector('.countdown')) overlay.innerHTML = ''; }, 700);
        runner.play();
        return;
      }
      overlay.innerHTML = `<div class="countdown"><span>${n}</span></div>`;
      sfx.tick();
      n--;
      setTimeout(tick, 800);
    };
    tick();
  });
}

// ---------------------------------------------------------------------------
// Results
function verdictFor(task, r, opponent, target) {
  if (task.suite === 'dmc') {
    const goal = target ?? opponent?.value;
    if (goal === undefined || goal === null) return { win: null };
    return { win: r.score > goal, goal };
  }
  return { win: r.success };
}

function equivHTML(task, r) {
  if (task.suite === 'dmc') {
    const eq = B.equivalents(task.id, r.score);
    if (!eq.length) return '';
    const rand = B.randomScore(task.id);
    const lines = eq.map(({ method, steps, final }) => {
      const name = `<b>${B.METHODS[method].name}</b>`;
      if (steps === null) return `<div>${name} never reached ${Math.round(r.score)} (it tops out at ${Math.round(final)}). <span class="you">You beat it outright.</span></div>`;
      if (steps === 0) return `<div>${name} matched you before training even started.</div>`;
      return `<div>${name} needed <span class="bot">${B.fmtSteps(steps)}</span> practice steps to score this.</div>`;
    });
    return `<div class="equivs">${r.score < rand ? `<div class="muted">A random policy averages ${Math.round(rand)} here. Keep at it!</div>` : ''}${lines.join('')}</div>`;
  }
  const ex = B.expert(task.id);
  const lines = [];
  if (r.success && ex) {
    lines.push(r.successStep <= ex.medianSteps
      ? `<div><span class="you">Faster than the scripted expert!</span> It needs ${ex.medianSteps} steps (median).</div>`
      : `<div>The scripted expert needs ${ex.medianSteps} steps (median). You took ${r.successStep}.</div>`);
  }
  for (const m of B.METHOD_IDS) {
    if (!B.curve(task.id, m)) continue;
    const s = B.stepsToReach(task.id, m, 0.5);
    lines.push(`<div><b>${B.METHODS[m].name}</b> ${s === null ? 'never got to a 50% success rate' : `needed <span class="bot">${B.fmtSteps(s)}</span> steps to solve this half the time`}.</div>`);
  }
  return `<div class="equivs">${lines.join('')}</div>`;
}

function showResult({ task, r, opponent, pb, buttons, verdict: forced, target, header = '', mark = null }) {
  input.enabled = true;
  const v = forced ?? verdictFor(task, r, opponent, target);
  const isMw = task.suite === 'metaworld';
  const yours = isMw ? (r.success ? `Solved in ${r.successStep}` : 'Not solved') : Math.round(r.score);
  let botTxt = '';
  if (opponent) botTxt = isMw ? `${Math.round(opponent.value * 100)}% success` : Math.round(opponent.value);
  const title = r.autopilot
    ? `<div class="verdict" style="color:var(--robot)">${isMw ? (r.success ? `Robot solved it in ${r.successStep} steps` : 'Even the robot missed this one') : `The robot scored ${Math.round(r.score)}`}</div>`
    : v.win === null ? `<div class="verdict">${isMw ? (r.success ? 'Solved!' : 'Time!') : `You scored ${Math.round(r.score)}`}</div>`
    : `<div class="verdict ${v.win ? 'win' : 'lose'}">${v.win ? 'You beat the robot!' : 'The robot wins this one'}</div>`;
  const humanLine = isMw ? (r.success ? 1 : 0) : r.score;
  if (!r.autopilot && v.win === true) sfx.win();
  else if (!r.autopilot && v.win === false) sfx.lose();
  setScreen(`<div class="modal"><div class="sheet">
    ${header}
    <div class="row" style="justify-content:space-between"><span class="row" style="gap:6px"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${r.level && r.level !== 'hard' ? `<span class="badge assisted">${LEVEL_NAME[r.level]} controls</span>` : ''}</span>${pb && !r.autopilot ? '<span class="badge" style="background:var(--gold);color:#1b1300">New personal best</span>' : ''}</div>
    ${title}
    ${r.autopilot ? '' : `<div class="versus">
      <div class="side"><div class="who you">You</div><div class="big-number you">${yours}</div>${isMw ? `<div class="small muted">${r.steps} steps used</div>` : `<div class="small muted">${r.endless ? `best ${WINDOW.toLocaleString('en-US')} steps in a row` : 'out of 1000'}</div>`}</div>
      <div class="vs">VS</div>
      <div class="side"><div class="who bot">${opponent ? `${B.METHODS[opponent.method].name} @ ${B.fmtSteps(opponent.step)}` : 'Robot'}</div><div class="big-number bot">${botTxt || '—'}</div>${v.goal !== undefined && !isMw ? `<div class="small muted">target ${Math.round(v.goal)}</div>` : ''}</div>
    </div>`}
    ${r.autopilot ? '' : equivHTML(task, r)}
    ${learningChart(task.id, { suite: task.suite, human: r.autopilot ? null : humanLine, opponent: opponent ? { step: opponent.step, value: opponent.value } : null, mark })}
    <div class="row" style="margin-top:16px">${buttons.map((b, i) => `<button class="btn ${b.primary ? '' : 'ghost'}" data-b="${i}">${esc(b.label)}</button>`).join('')}</div>
  </div></div>`, { playing: false });
  $app.querySelectorAll('[data-b]').forEach((el) => el.addEventListener('click', () => buttons[+el.dataset.b].on()));
  $app.querySelector('[data-b]')?.focus();
}

// ---------------------------------------------------------------------------
// Daily challenge
function dailyOpponent(task) {
  // DMC: the published SAC agent at 100K steps (or the first method with a
  // curve). Meta-World: SAC at 1M steps, plus the scripted expert's pace.
  const step = task.suite === 'dmc' ? 100000 : 1000000;
  const method = ['sac', 'tdmpc2', 'dreamerv3', 'tdmpc'].find((m) => B.curve(task.id, m));
  if (!method) {
    // no published curve (point mass): our own SAC, last checkpoint up to 200K
    const ck = (POLICIES[task.id] ?? []).filter((c) => c.step <= 200000).at(-1);
    return ck ? { method: 'sac-here', step: ck.step, value: ck.eval_return, name: `${B.METHODS['sac-here'].name} @ ${B.fmtSteps(ck.step)}` } : null;
  }
  return { method, step, value: B.scoreAt(task.id, method, step), name: `${B.METHODS[method].name} @ ${B.fmtSteps(step)}`, expertSteps: B.expert(task.id)?.medianSteps };
}

function dailyTeaser() {
  const d = DAILY.daily();
  const t = taskById(d.taskId);
  const rec = S.getDaily(d.key);
  const streak = S.dailyStreak(d.key, DAILY.prevKey);
  const note = [rec ? `${rec.tries} ${rec.tries === 1 ? 'try' : 'tries'}` : 'same start for everyone', streak > 1 ? `${streak}-day streak` : ''].filter(Boolean).join(' · ');
  return `<span class="eyebrow">DAILY CHALLENGE #${d.n}</span> <b>${esc(t?.name ?? '')}</b><span class="dl-note">${note}</span>`;
}

const untilTomorrow = () => {
  const m = Math.ceil(DAILY.msUntilTomorrow() / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

function dailyShare(d, task) {
  const rec = S.getDaily(d.key);
  if (!rec) return '';
  const opp = dailyOpponent(task);
  return DAILY.shareText({
    n: d.n, taskName: task.name, suite: task.suite, best: rec.best, tries: rec.tries,
    opponent: opp && { value: opp.value, name: opp.name, expertSteps: opp.expertSteps },
    url: `${location.origin}${location.pathname}#/daily`,
  });
}

function dailyScreen() {
  startAttract();
  const d = DAILY.daily();
  const task = taskById(d.taskId);
  const rec = S.getDaily(d.key);
  const opp = dailyOpponent(task);
  const isMw = task.suite === 'metaworld';
  const streak = S.dailyStreak(d.key, DAILY.prevKey);
  const bestTxt = !rec ? '' : isMw
    ? (rec.best.success ? `solved in <span class="you">${rec.best.successStep}</span> steps` : 'not solved yet')
    : `<span class="you">${Math.round(rec.best.score)}</span> / 1000`;
  const goal = !opp ? '' : isMw
    ? `Solve it inside 500 steps. The scripted expert takes ${opp.expertSteps ?? '?'} steps; ${esc(opp.name)} solves it ${Math.round(opp.value * 100)}% of the time.`
    : `Beat <b class="bot">${Math.round(opp.value)}</b>, what ${esc(opp.name)} scores.`;
  const share = dailyShare(d, task);
  setScreen(`${topbar('daily')}<section class="screen"><div class="wrap daily-layout">
    <div class="round-card">
      <div class="eyebrow">DAILY CHALLENGE #${d.n} · ${d.key}</div>
      <h2>${esc(task.name)}</h2>
      <div class="row"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${pips(task.difficulty)}</div>
      <p class="muted" style="margin:0">${esc(task.blurb)}</p>
      ${tipHTML(task.id)}
      <div class="panel"><h3>Today's rules</h3>
        <p>Everyone gets the same benchmark and the same starting state today, so scores compare directly. Play as many times as you like; your best counts.</p>
        <p>${goal}</p>
        <p class="small muted">Speed: ${defaultSpeed(task) === 1 ? 'real time' : `${defaultSpeed(task)}×`} · next challenge in ${untilTomorrow()}${streak > 1 ? ` · ${streak}-day streak` : ''}</p>
      </div>
      ${rec ? `<div class="panel"><h3>Your best today</h3><p style="margin:0 0 10px">${bestTxt} · ${rec.tries} ${rec.tries === 1 ? 'try' : 'tries'}</p><pre class="share" id="share">${esc(share)}</pre></div>` : ''}
      <div class="row">
        <button class="btn big" id="play">${rec ? 'Try again' : 'Play today\'s challenge'}</button>
        ${rec ? '<button class="btn ghost big" id="copy">Copy result</button>' : ''}
      </div>
    </div>
    ${controlsPanel(task)}
  </div></section>`);
  $app.querySelector('#play').addEventListener('click', () => dailyPlay(d, task));
  $app.querySelector('#copy')?.addEventListener('click', async (e) => {
    const ok = await copyText(share);
    e.target.textContent = ok ? 'Copied!' : 'Select and copy above';
  });
}

async function dailyPlay(d, task) {
  if (DAILY.daily().key !== d.key) return dailyScreen(); // the day rolled over
  const opp = dailyOpponent(task);
  const r = await playEpisode({ task, speed: defaultSpeed(task), opponent: opp, title: `Daily #${d.n} · ${task.name}`, seed: d.seed });
  if (!r) return dailyScreen();
  S.recordResult(task.id, r);
  const pb = S.recordDaily(d.key, r);
  const share = dailyShare(d, task);
  showResult({
    task, r, opponent: opp, pb,
    header: `<div class="eyebrow">DAILY CHALLENGE #${d.n}</div>`,
    buttons: [
      { label: 'Copy result', primary: true, on: async () => {
        const ok = await copyText(share);
        const b = $app.querySelector('[data-b="0"]');
        if (b) b.textContent = ok ? 'Copied!' : 'Copy failed';
      } },
      { label: 'Try again', on: () => dailyPlay(d, task) },
      { label: 'Back', on: () => dailyScreen() },
    ],
  });
}

// ---------------------------------------------------------------------------
// Game show
let show = null;

function ladderHTML() {
  const items = SHOW.LADDER.map((amt, i) => {
    const cls = [i < show.round ? 'done' : '', i === show.round ? 'now' : '', i === SHOW.SAFE_AFTER ? 'safe' : ''].join(' ');
    return `<li class="${cls}"><span>${i + 1}</span><span>${SHOW.money(amt)}</span></li>`;
  });
  items.push(`<li class="final ${show.round === 10 ? 'now' : ''}"><span>★</span><span>${SHOW.money(SHOW.FINAL_PRIZE)}</span></li>`);
  return `<ol class="ladder" aria-label="Prize ladder">${items.join('')}</ol>`;
}

function safeAmount() {
  return show.round > SHOW.SAFE_AFTER ? SHOW.LADDER[SHOW.SAFE_AFTER] : 0;
}

function showIntro() {
  startAttract();
  show = null;
  const st = S.showStats();
  setScreen(`${topbar('show')}<section class="screen"><div class="wrap show-layout">
    <div class="round-card">
      <h2>Are you smarter than a robot?</h2>
      <p>Ten rounds of the hardest thing in robot learning: making a body move. Walker, cheetah, acrobot and humanoid, every joint on your keys. Each round pits you against a real reinforcement-learning agent at a real checkpoint (algorithm plus training steps), and the robots get stronger as you climb.</p>
      <div class="panel"><h3>Rules</h3><ul class="prose small">
        <li>Score more than the robot. Scores are DeepMind Control returns, out of 1000.</li>
        <li><b>No time limit:</b> your score is your best ${WINDOW.toLocaleString('en-US')} steps in a row (the length of the robot's episode). Beat the robot and the round ends; press <kbd>Esc</kbd> to end it yourself.</li>
        <li>Pick a difficulty for the walker and cheetah. <b>Hard</b> pushes the motors directly, like the robots. On <b>Medium</b> a held key swings its joint and letting go springs it back straight; <b>Easy</b> also helps the body stay upright. Where an easier level would let you win by standing still, you face a stronger robot.</li>
        <li>Clear round 5 and <b>${SHOW.money(SHOW.LADDER[SHOW.SAFE_AFTER])}</b> is banked. Lose a round and you leave with what's banked.</li>
        <li>You can walk away with your winnings before any round.</li>
        <li>Three lifelines, one use each: <b>Slow-Mo</b>, <b>Peek</b> (watch a trained robot play the round first) and <b>Second Chance</b>.</li>
        <li>Clear all ten and pick your final against the strongest robots on the board, for ${SHOW.money(SHOW.FINAL_PRIZE)}.</li>
      </ul></div>
      ${ctrlModeHTML(savedLevel())}
      ${isTouchOnly() ? '<p class="notice">You will need a keyboard or a gamepad to play.</p>' : ''}
      <div class="row"><button class="btn big" id="start">Start the show</button><span class="muted small">Played ${st.played} · won ${st.wins} · best ${SHOW.money(st.bestWinnings)}</span></div>
    </div>
    <div>${(show = SHOW.newShow(), ladderHTML())}</div>
  </div></section>`);
  show = null;
  wireCtrlMode();
  $app.querySelector('#start').addEventListener('click', () => { show = { ...SHOW.newShow(), level: savedLevel() }; roundIntro(); });
}

function roundIntro() {
  startAttract();
  const isFinal = show.round === 10;
  if (isFinal && !show.finalChoice) return finalChooser();
  const task = taskById((isFinal ? show.finalChoice : SHOW.ROUNDS[show.round]).task);
  const level = levelOf(task, show.level);
  const base = isFinal ? show.finalChoice : SHOW.ROUNDS[show.round];
  const round = SHOW.asPlayed(base, level);
  const tgt = SHOW.target(round, task.suite, POLICIES);
  const prize = isFinal ? SHOW.FINAL_PRIZE : SHOW.LADDER[show.round];
  const slowArmed = show.slowArmed;
  const oppLine = task.suite === 'dmc'
    ? `<b>${B.METHODS[round.method].name}</b> trained for <b>${B.fmtSteps(round.step)}</b> steps scored <span class="big-number bot" style="font-size:1.6rem">${Math.round(tgt.value)}</span>`
    : `<b>${B.METHODS[round.method].name}</b> trained for <b>${B.fmtSteps(round.step)}</b> steps solves this <span class="bot" style="font-family:var(--display)">${Math.round(tgt.rate * 100)}%</span> of the time`;
  const winLine = (task.suite === 'dmc' ? `Beat <b>${Math.round(tgt.value)}</b> over any ${WINDOW.toLocaleString('en-US')} steps in a row. No time limit.` : 'Solve it within 500 steps.')
    + (round.interpolated ? ' <span class="muted">(Score interpolated between the published 0 and 100K checkpoints.)</span>' : '');
  const ll = (k) => {
    const L = SHOW.LIFELINES[k];
    const peekOk = task.suite === 'metaworld' || (bestCkpt(task.id)?.eval_return ?? 0) > tgt.value;
    const usable = show.lifelines[k] && !(k === 'peek' && !peekOk) && k !== 'retry';
    return `<button class="lifeline ${k === 'slowmo' && slowArmed ? 'armed' : ''}" data-ll="${k}" ${usable ? '' : 'disabled'}><b>${L.name}</b><span>${show.lifelines[k] ? L.blurb : 'Used'}</span></button>`;
  };
  setScreen(`${topbar('show')}<section class="screen"><div class="wrap show-layout">
    <div class="round-card">
      <div class="eyebrow">${isFinal ? 'THE FINAL BENCHMARK' : `ROUND ${show.round + 1} OF 10 · ${SHOW.GRADES[round.grade]} GRADE`} · FOR ${SHOW.money(prize)}</div>
      <h2>${esc(task.name)}</h2>
      <div class="row"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${pips(task.difficulty)}</div>
      <p class="muted" style="margin:0">${esc(task.blurb)}${round.hook ? ` <i>${esc(round.hook)}</i>` : ''}</p>
      ${tipHTML(task.id)}
      <div class="opponent"><div class="face" aria-hidden="true"></div><div><div class="small muted">YOUR OPPONENT</div><div>${oppLine}</div><div class="small" style="margin-top:4px">To win: ${winLine}</div></div></div>
      <p class="small" style="margin:0">Difficulty: <b>${LEVEL_NAME[level]}</b>${level !== show.level ? ' <span class="muted">(this body only has hard controls)</span>' : ''}${base[level] ? ` <span class="muted">(a stronger robot than on Hard: on ${level === 'easy' ? 'Easy' : 'Medium'}, just standing there could beat that one)</span>` : ''}</p>
      ${controlsPanel(task)}
      <div><div class="small muted" style="margin-bottom:6px">LIFELINES</div><div class="lifelines">${ll('slowmo')}${ll('peek')}${ll('retry')}</div></div>
      <div class="row">
        <button class="btn big" id="go">I'm ready</button>
        ${show.round > 0 ? `<button class="btn ghost" id="walk">Walk away with ${SHOW.money(show.winnings)}</button>` : ''}
      </div>
    </div>
    <div>${ladderHTML()}<p class="small muted" style="margin-top:10px">Banked: <b>${SHOW.money(safeAmount())}</b></p></div>
  </div></section>`);

  $app.querySelector('[data-ll="slowmo"]')?.addEventListener('click', () => { show.slowArmed = !show.slowArmed; roundIntro(); });
  $app.querySelector('[data-ll="peek"]')?.addEventListener('click', async () => {
    show.lifelines.peek = false;
    if (task.suite === 'dmc') {
      const ck = bestCkpt(task.id); // a robot that can actually do it, so there's something to learn from
      const env = await getEnv(task.id);
      env.policy = await loadPolicy(task.id, ck.step);
    }
    await playEpisode({ task, speed: defaultSpeed(task), autopilot: true, title: `${task.name} · Peek` });
    roundIntro();
  });
  $app.querySelector('#walk')?.addEventListener('click', () => endShow({ walked: true }));
  $app.querySelector('#go').addEventListener('click', () => playRound(round, task, tgt, level));
}

async function playRound(round, task, tgt, level = 'hard') {
  let speed = defaultSpeed(task);
  if (show.slowArmed) {
    speed /= 2;
    show.lifelines.slowmo = false;
    show.slowArmed = false;
  }
  const opponent = { method: round.method, step: round.step, value: task.suite === 'dmc' ? tgt.value : tgt.rate };
  const r = await playEpisode({ task, speed, opponent, title: task.name, target: task.suite === 'dmc' ? tgt.value : null, endless: true, level });
  if (!r) return roundIntro();
  S.recordResult(resultKey(task, level), r);
  const win = task.suite === 'dmc' ? r.score > tgt.value : r.success;
  const isFinal = show.round === 10;
  show.history.push({ task: task.id, win, score: r.score, success: r.success });
  if (win) {
    const prize = isFinal ? SHOW.FINAL_PRIZE : SHOW.LADDER[show.round];
    show.winnings = prize;
    show.round++;
    showResult({
      task, r, opponent, verdict: { win: true, goal: tgt.value }, target: tgt.value,
      header: `<div class="eyebrow">${isFinal ? 'FINAL' : `ROUND ${show.round}`} CLEARED · YOU NOW HAVE ${SHOW.money(show.winnings)}</div>`,
      buttons: [{ label: isFinal ? 'Claim your million' : show.round === 10 ? 'On to the final' : 'Next round', primary: true, on: () => (isFinal ? endShow({ champion: true }) : roundIntro()) }],
    });
  } else {
    const canRetry = show.lifelines.retry;
    showResult({
      task, r, opponent, verdict: { win: false, goal: tgt.value }, target: tgt.value,
      header: `<div class="eyebrow">${canRetry ? 'YOU STILL HAVE YOUR SECOND CHANCE' : 'NO LIFELINES LEFT FOR THIS'}</div>`,
      buttons: canRetry
        ? [
            { label: 'Use Second Chance', primary: true, on: () => { show.lifelines.retry = false; playRound(round, task, tgt, level); } },
            { label: `Leave with ${SHOW.money(safeAmount())}`, on: () => endShow({ lost: true }) },
          ]
        : [{ label: 'Continue', primary: true, on: () => endShow({ lost: true }) }],
    });
  }
}

function finalChooser() {
  startAttract();
  const cards = SHOW.FINALS.map((raw, i) => {
    const t = taskById(raw.task);
    const f = SHOW.asPlayed(raw, levelOf(t, show.level));
    const tgt = SHOW.target(f, t.suite, POLICIES);
    const stat = t.suite === 'dmc' ? `beat <b class="bot">${Math.round(tgt.value)}</b>` : `robot success <b class="bot">${Math.round(tgt.rate * 100)}%</b>`;
    return `<button class="card" data-final="${i}"><div class="meta"><span class="badge ${t.suite}">${t.suite === 'dmc' ? 'DMC' : 'Meta-World'}</span>${pips(t.difficulty)}</div>
      <h3>${esc(t.name)}</h3><div class="blurb">${esc(f.hook)}</div><div class="meta"><span>${B.METHODS[f.method].name} @ ${B.fmtSteps(f.step)}</span><span>${stat}</span></div></button>`;
  }).join('');
  setScreen(`${topbar('show')}<section class="screen"><div class="wrap show-layout">
    <div class="round-card">
      <div class="eyebrow">YOU CLEARED ALL TEN ROUNDS</div>
      <h2>Choose your final benchmark</h2>
      <p>Win and you take home <b>${SHOW.money(SHOW.FINAL_PRIZE)}</b>. Lose and you leave with <b>${SHOW.money(safeAmount())}</b>. Or walk away now with <b>${SHOW.money(show.winnings)}</b>.</p>
      <div class="finals">${cards}</div>
      <div class="row"><button class="btn ghost" id="walk">Walk away with ${SHOW.money(show.winnings)}</button></div>
    </div>
    <div>${ladderHTML()}</div>
  </div></section>`);
  $app.querySelectorAll('[data-final]').forEach((b) => b.addEventListener('click', () => { show.finalChoice = { ...SHOW.FINALS[+b.dataset.final], grade: 4 }; roundIntro(); }));
  $app.querySelector('#walk').addEventListener('click', () => endShow({ walked: true }));
}

function endShow({ walked = false, lost = false, champion = false }) {
  const take = champion ? SHOW.FINAL_PRIZE : walked ? show.winnings : safeAmount();
  S.recordShow(take, champion);
  const wins = show.history.filter((h) => h.win).length;
  let body;
  if (champion) {
    body = `<div class="certificate"><div class="eyebrow">OFFICIALLY CERTIFIED</div><h1 class="title-main" style="font-size:clamp(2rem,6vw,3.6rem)">You ARE smarter than a robot.</h1>
      <p>${wins} benchmarks cleared against real RL checkpoints. You take home <b>${SHOW.money(take)}</b> (in imaginary compute credits).</p></div>`;
  } else if (walked) {
    body = `<h2>You walked away with <span style="color:var(--gold)">${SHOW.money(take)}</span></h2><p class="muted">${wins} rounds cleared. Smart move, or were you scared of the robots?</p>`;
  } else {
    body = `<h2 class="verdict lose">Game over</h2><p style="font-size:1.25rem">Say it with me: <b>"I am not smarter than a robot."</b></p><p class="muted">${wins} rounds cleared. You leave with <b>${SHOW.money(take)}</b>.</p>`;
  }
  setScreen(`${topbar('show')}<section class="screen"><div class="wrap" style="max-width:760px">${body}
    <div class="row" style="margin-top:20px"><button class="btn big" id="again">Play again</button><a class="btn ghost" href="#/arcade">Practice in the arcade</a></div></div></section>`);
  show = null;
  $app.querySelector('#again').addEventListener('click', () => { show = { ...SHOW.newShow(), level: savedLevel() }; roundIntro(); });
}

// ---------------------------------------------------------------------------
// About
function aboutScreen() {
  startAttract();
  setScreen(`${topbar('about')}<section class="screen"><div class="wrap prose">
    <h2>What you're actually playing</h2>
    <p>Every benchmark here is the real thing, not a look-alike:</p>
    <ul>
      <li><b>Physics:</b> the official MuJoCo ${'4.0.1'} WebAssembly build, the same engine and version the Python benchmarks use.</li>
      <li><b>Models:</b> the original MJCF files from <code>dm_control</code> and <code>metaworld</code> (v3), including the Sawyer meshes and textures.</li>
      <li><b>Rewards and success checks:</b> ported line by line and tested against rollouts recorded from Python. The DMC rewards match to ~1e-15, and the Meta-World success checks fire on the exact same step.</li>
      <li><b>Episode length:</b> DMC episodes are 1000 control steps, so scores are on the same 0–1000 scale as RL papers. Meta-World episodes are 500 steps.</li>
    </ul>
    <h2>The robots</h2>
    <ul>
      ${B.METHOD_IDS.map((m) => `<li><b>${B.METHODS[m].name}</b> (${B.METHODS[m].year}): ${esc(B.METHODS[m].blurb)}</li>`).join('')}
      <li><b>Scripted expert</b> (Meta-World): the hand-written policies that ship with Meta-World. They run live in your browser when you press "Watch the robot".</li>
      <li><b>SAC robots trained for this site:</b> for ${Object.keys(POLICIES).length} DeepMind Control tasks, SAC agents were trained on the real dm_control tasks and saved at several training budgets (10K to 1M steps). Watch one play live from any of those task pages. Their scores are averaged over 10 episodes, measured in this browser port, and some show rounds use them as opponents because their early checkpoints are real (the published curves jump straight from 0 to 100K steps).</li>
      <li><b>Random policy</b> and <b>do nothing</b> baselines, measured with this exact port.</li>
    </ul>
    <p>Learning curves are the mean over three seeds from the <a href="${B.SOURCE_URL}" target="_blank" rel="noopener">TD-MPC2 results release</a>, evaluated every 100K environment steps. Scores between checkpoints are linearly interpolated.</p>
    <h2>Is it fair?</h2>
    <p>Mostly. You see pixels from a nicer camera, while state-based agents see joint angles. You get to read the rules first, while the robots learn from reward alone. The robots, for their part, never get tired and don't need a countdown. For Meta-World, slowing the clock down doesn't change the benchmark: it counts control steps, not seconds.</p>
    <p>Every show round was checked for being humanly possible by driving the robots through keyboard-style inputs (each key off, held, or held with Shift) with a 150 ms reaction delay. The daily challenge uses the same random seed for everyone, so all players start from the identical state.</p>
    <h2>Credits</h2>
    <p>MuJoCo and dm_control (Apache-2.0, Google DeepMind) · Meta-World (MIT, Farama Foundation) · learning curves from TD-MPC2 (MIT, N. Hansen et al.) · three.js (MIT).</p>
  </div></section>`);
}

if (import.meta.env?.DEV) {
  window.__app = {
    get runner() { return runner; },
    get renderer() { return renderer; },
    /** jump straight to a show round (10 = final) */
    round(i) { show = { ...SHOW.newShow(), level: savedLevel() }; show.round = i; if (i === 10) finalChooser(); else roundIntro(); },
  };
}
// The policy index is tiny; wait for it so pages know which robots exist.
policyIndex().then((ix) => { POLICIES = ix; }).finally(route);
