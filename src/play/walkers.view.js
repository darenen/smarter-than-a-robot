// What the games with several walkers (Race, Knockdown) share in the picture:
// loading them, their colours, eyes and shadows.

import * as THREE from 'three';
import { getMujoco } from '../core/mujoco.js';
import { Physics } from '../core/physics.js';
import { remember } from '../core/remember.js';
import { walkersXml } from './walkers.js';

const files = new Map();
/** A simulation of walkersXml() with these options; dispose it when you're done. */
export async function loadWalkers(options) {
  const url = `${import.meta.env?.BASE_URL ?? './'}models/dmc/walker.xml`;
  const [mj, xml] = await Promise.all([
    getMujoco(),
    remember(files, url, () => fetch(url).then((r) => { if (!r.ok) throw new Error(`walker.xml: ${r.status}`); return r.text(); })),
  ]);
  return Physics.fromXml(mj, walkersXml(xml, options));
}

/** The meshes of each walker, for colouring and blinking: [[mesh, ...], ...]. */
export function walkerMeshes(r3, p, n) {
  return Array.from({ length: n }, (_, i) => r3.geomMeshes.filter((m) => {
    const name = p.mj.mj_id2name(p.model, p._obj.geom, m.userData.geom);
    return name?.endsWith(`_${i}`) && !name.startsWith('ball');
  }));
}

/** Eyes on the front of a walker's torso. Add to a helper group; call move() each frame. */
export class Eyes {
  constructor(p, body, parts) {
    Object.assign(this, { p, body, group: new THREE.Group() });
    this.group.matrixAutoUpdate = false;
    for (const s of [-1, 1]) {
      const white = new THREE.Mesh(parts.eye, parts.white), black = new THREE.Mesh(parts.pupil, parts.black);
      white.position.set(0.062, s * 0.042, 0.24);
      black.position.set(0.092, s * 0.042, 0.245);
      this.group.add(white, black);
    }
  }
  static parts() {
    return { eye: new THREE.SphereGeometry(0.036, 10, 8), pupil: new THREE.SphereGeometry(0.018, 8, 6), white: new THREE.MeshBasicMaterial({ color: 0xffffff }), black: new THREE.MeshBasicMaterial({ color: 0x000000 }) };
  }
  move() {
    const { xpos, xmat } = this.p.data, b = this.body, m = (k) => xmat[9 * b + k];
    this.group.matrix.set(m(0), m(1), m(2), xpos[3 * b], m(3), m(4), m(5), xpos[3 * b + 1], m(6), m(7), m(8), xpos[3 * b + 2], 0, 0, 0, 1);
    this.group.matrixWorldNeedsUpdate = true;
  }
}

/** Light from above whose shadows cover `half` metres each way. Returns {at(x, y), dispose()}. */
export function sun(r3, half) {
  const light = new THREE.DirectionalLight(0xffffff, 1.6), c = light.shadow.camera;
  c.left = c.bottom = -half; c.right = c.top = half; c.near = 0.5; c.far = 30;
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = 0.03;
  r3.scene.add(light, light.target);
  return {
    at(x, y) { light.position.set(x - 1.5, y - 2, 12); light.target.position.set(x, y, 0); light.target.updateMatrixWorld(); },
    dispose() { r3.scene.remove(light, light.target); light.shadow.map?.dispose(); light.dispose(); },
  };
}

/** Take a helper group off the picture and free what it's made of. */
export function removeHelper(r3, root) {
  r3.helpers = (r3.helpers ?? []).filter((h) => h.object3d !== root);
  r3.scene.remove(root);
  root.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
}
