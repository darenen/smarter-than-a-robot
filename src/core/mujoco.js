import loadMujoco from '@mujoco/mujoco';
import wasmUrl from '@mujoco/mujoco/mujoco.wasm?url';

let promise = null;

/** Loads the MuJoCo WebAssembly module once. */
export function getMujoco() {
  promise ??= loadMujoco({ locateFile: (p) => (p.endsWith('.wasm') ? wasmUrl : p) });
  return promise;
}
