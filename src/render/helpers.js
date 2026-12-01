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
