// Keyboard + gamepad -> action vector, driven by a task's control map.
//   control entry: { label, neg:[codes], pos:[codes], pad:'lx'|'ly'|'rx'|'ry'|'lt'|'rt'|'rt-lt', invert }
//   toggle entry:  { label, toggle:[codes], padButton }  -> +1 / -1 (gripper)
// Hold Shift for fine control (35% power) on keyboard.
// On-screen touch controls (ui/touch.js) press "virtual keys" with press() /
// release() and drive a virtual stick through `virtual` ({lx, ly}), so touch
// play goes through the same mapping as the keyboard and gamepad.
// `remap` ({physical code: default code}, see game/keys.js) applies the
// player's own key bindings before anything else sees the key.

const DEADZONE = 0.12;

export class Input {
  constructor() {
    this.down = new Set();
    this.toggles = new Map();
    this.listeners = [];
    this.enabled = true;
    this.capture = false; // true while an episode is on screen: swallow arrows/space
    this.virtual = {}; // on-screen stick axes, e.g. {lx, ly}
    this.remap = null;
    this._onDown = (e) => {
      if (!this.enabled) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const code = this.remap?.[e.code] ?? e.code;
      if (this.capture && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].some((k) => k === e.code || k === code)) e.preventDefault();
      if (!e.repeat) this._fresh(code, e);
      this.down.add(code);
    };
    this._onUp = (e) => this.down.delete(this.remap?.[e.code] ?? e.code);
    this._onBlur = () => this.down.clear();
    window.addEventListener('keydown', this._onDown);
    window.addEventListener('keyup', this._onUp);
    window.addEventListener('blur', this._onBlur);
    this._padPrev = [];
  }

  dispose() {
    window.removeEventListener('keydown', this._onDown);
    window.removeEventListener('keyup', this._onUp);
    window.removeEventListener('blur', this._onBlur);
  }

  _fresh(code, e) {
    for (const fn of this.listeners) fn(code, e);
    if (this.controls) {
      for (const c of this.controls) if (c.toggle?.includes(code)) this._flip(c);
    }
  }

  /** Virtual key press (on-screen button). */
  press(code) {
    if (!this.enabled || this.down.has(code)) return;
    this._fresh(code, null);
    this.down.add(code);
  }

  release(code) {
    this.down.delete(code);
  }

  /** Called on every fresh key press (not repeats). */
  onKey(fn) {
    this.listeners.push(fn);
    return () => (this.listeners = this.listeners.filter((f) => f !== fn));
  }

  /** Player key bindings for the current episode (null = none). */
  setRemap(map) {
    this.remap = map && Object.keys(map).length ? map : null;
    this.down.clear();
  }

  setControls(controls) {
    this.controls = controls;
    this.toggles.clear();
    for (const c of controls) if (c.toggle) this.toggles.set(c, -1);
  }

  _flip(c) {
    this.toggles.set(c, -(this.toggles.get(c) ?? -1));
  }

  toggleState(c) {
    return this.toggles.get(c) ?? -1;
  }

  pad() {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /** Current action vector for the active control map. */
  action() {
    const controls = this.controls ?? [];
    const fine = this.down.has('ShiftLeft') || this.down.has('ShiftRight');
    const pad = this.pad();
    const axes = pad ? {
      lx: pad.axes[0] ?? 0, ly: -(pad.axes[1] ?? 0), rx: pad.axes[2] ?? 0, ry: -(pad.axes[3] ?? 0),
      lt: pad.buttons[6]?.value ?? 0, rt: pad.buttons[7]?.value ?? 0,
    } : null;
    if (axes) axes['rt-lt'] = axes.rt - axes.lt;

    // gamepad button toggles
    if (pad) {
      controls.forEach((c, i) => {
        if (c.padButton === undefined) return;
        const pressed = !!pad.buttons[c.padButton]?.pressed;
        if (pressed && !this._padPrev[i]) this._flip(c);
        this._padPrev[i] = pressed;
      });
    }

    return controls.map((c) => {
      if (c.toggle) return this.toggleState(c);
      let v = (c.pos.some((k) => this.down.has(k)) ? 1 : 0) - (c.neg.some((k) => this.down.has(k)) ? 1 : 0);
      if (fine) v *= 0.35;
      const va = this.virtual[c.pad];
      if (va !== undefined && Math.abs(va) > DEADZONE) v = c.invert ? -va : va;
      if (axes && c.pad) {
        let a = axes[c.pad] ?? 0;
        if (Math.abs(a) > DEADZONE) {
          a = (Math.sign(a) * (Math.abs(a) - DEADZONE)) / (1 - DEADZONE);
          v = c.invert ? -a : a;
        }
      }
      return v;
    });
  }

  anyInput() {
    if (this.down.size || Object.values(this.virtual).some((a) => Math.abs(a) > 0.3)) return true;
    const pad = this.pad();
    return !!pad && (pad.axes.some((a) => Math.abs(a) > 0.3) || pad.buttons.some((b) => b.pressed));
  }
}
