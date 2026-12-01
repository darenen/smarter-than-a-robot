// Human controls and camera presets for the Sawyer arm.
// Movement keys are camera-relative (W = away from you on screen); the
// runner rotates them into the world frame before stepping the benchmark.

const ctl = (label, neg, pos, pad, invert = false) => ({ label, neg, pos, pad, invert });

export const MW_CONTROLS = [
  ctl('Left / right', ['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight'], 'lx'),
  ctl('Toward / away', ['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp'], 'ly'),
  { ...ctl('Down / up', ['KeyQ', 'KeyF'], ['KeyE', 'KeyR'], 'rt-lt'), touch: 'v' },
  // gripper: toggled with Space / gamepad A, handled specially by Input
  { label: 'Grip (toggle)', toggle: ['Space'], padButton: 0 },
];

export const MW_CAMERAS = [
  { name: 'Three-quarter', pos: [0.55, 0.15, 0.75], target: [0, 0.75, 0.08], fov: 50 },
  { name: 'Front', pos: [0, 1.45, 0.8], target: [0, 0.65, 0.05], fov: 50 },
  { name: 'Over the shoulder', pos: [0.32, 0.02, 1.05], target: [0, 0.72, 0.0], fov: 50 },
  { name: 'Side', pos: [1.05, 0.68, 0.38], target: [0, 0.68, 0.12], fov: 42 },
  { name: 'Top', pos: [0, 0.67, 1.45], target: [0, 0.671, 0], fov: 45 },
];

export const MW_INSET = MW_CAMERAS.find((c) => c.name === 'Side');
