// Player key bindings. A binding sends a key you press to one of the task's
// default keys ({physical code: default code}), so the control maps, the
// touch buttons and the scoring never change; only what your fingers press.
// Bindings are shared by every task with the same controls (one set for the
// Meta-World arm, one per DMC domain).

import { getSetting, setSetting } from './storage.js';

/** Keys that already do something during play. */
export const RESERVED = {
  Escape: 'Esc pauses', KeyC: 'C changes the camera', KeyV: 'V toggles the side view',
  ShiftLeft: 'Shift is fine control', ShiftRight: 'Shift is fine control', Tab: 'Tab moves focus', Enter: 'Enter presses buttons',
  MetaLeft: '', MetaRight: '', AltLeft: '', AltRight: '', ControlLeft: '', ControlRight: '',
};

export const keySetId = (task) => (task.suite === 'metaworld' ? 'metaworld' : task.domain);
const settingKey = (task) => `keys:${keySetId(task)}`;

/** {physical: default} for this task's controls. */
export const getKeyMap = (task) => ({ ...getSetting(settingKey(task), {}) });

/** Bind `physical` to the action of `defaultCode`. Returns the new map. */
export function setBinding(task, defaultCode, physical) {
  const m = getKeyMap(task);
  for (const [k, v] of Object.entries(m)) if (v === defaultCode || k === physical) delete m[k];
  if (physical !== defaultCode) m[physical] = defaultCode;
  setSetting(settingKey(task), m);
  return m;
}

export const resetKeys = (task) => setSetting(settingKey(task), {});

/**
 * The key that triggers a default key's action: its binding, the default key
 * itself, or null if the default key was given to another action.
 */
export function shownKey(map, defaultCode) {
  for (const [k, v] of Object.entries(map)) if (v === defaultCode) return k;
  return map[defaultCode] !== undefined ? null : defaultCode;
}
