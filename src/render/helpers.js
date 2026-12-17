import * as THREE from 'three';

/**
 * A dashed line from the gripper straight down to the table plus a ring
 * where it lands, so players can judge height and position from one view.
 */
export function gripperDropLine(getPoint) {
  const group = new THREE.Group();
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xffcc33, dashSize: 0.015, gapSize: 0.01, transparent: true, opacity: 0.9, depthTest: false }));
  line.renderOrder = 10;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.012, 0.018, 32),
    new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }),
  );
  ring.renderOrder = 10;
  group.add(line, ring);
  const update = (physics) => {
    const p = getPoint(physics);
    const floorZ = 0.0;
    const pos = line.geometry.attributes.position;
    pos.setXYZ(0, p[0], p[1], p[2]);
    pos.setXYZ(1, p[0], p[1], floorZ + 0.001);
    pos.needsUpdate = true;
    line.geometry.computeBoundingSphere();
    line.computeLineDistances();
    ring.position.set(p[0], p[1], floorZ + 0.002);
  };
  return { object3d: group, update };
}

/**
 * Where you went (Memory Maze, after a run): a flat ribbon along `path`
 * ([[x, y], ...], metres) that fades from pale blue at the start to gold at
 * the end, a white ring where you started, and a ring in each ball's colour
 * where you found it (`finds`: [{x, y, rgb, i}], i = index into path).
 * `group.userData.show(f)` draws only the first fraction f of the path (and
 * the rings it has reached), for animating it in.
 */
export function trailMarks(path, finds = [], { width = 0.32, z = 0.06 } = {}) {
  const group = new THREE.Group();
  group.renderOrder = 5;
  const n = path.length;
  if (n >= 2) {
    const pos = new Float32Array(n * 2 * 3);
    const col = new Float32Array(n * 2 * 3);
    const a = new THREE.Color(0x9fdcff), b = new THREE.Color(0xffcc33), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = path[Math.max(0, i - 1)], q = path[Math.min(n - 1, i + 1)];
      let tx = q[0] - p[0], ty = q[1] - p[1];
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      const [x, y] = path[i];
      const nx = -ty * width / 2, ny = tx * width / 2;
      pos.set([x + nx, y + ny, z, x - nx, y - ny, z], i * 6);
      c.copy(a).lerp(b, i / (n - 1));
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    }
    const idx = [];
    for (let i = 0; i < n - 1; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  }
  const rings = [];
  const ring = (x, y, rgb, at, r = 0.55) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(r * 0.62, r, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(...rgb), side: THREE.DoubleSide }));
    m.position.set(x, y, z + 0.01);
    group.add(m);
    rings.push({ m, at });
  };
  if (n) ring(path[0][0], path[0][1], [1, 1, 1], 0, 0.45);
  for (const f of finds) ring(f.x, f.y, f.rgb, f.i ?? 0);
  const ribbon = group.children[0]?.isMesh && n >= 2 ? group.children[0] : null;
  group.userData.show = (f) => {
    const upto = Math.max(0, Math.min(1, f)) * (n - 1); // path index reached
    ribbon?.geometry.setDrawRange(0, Math.floor(upto) * 6);
    for (const { m, at } of rings) m.visible = at <= upto;
  };
  return group;
}
