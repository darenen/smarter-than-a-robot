// One-line playing tips, read off each task's reward/success check (and the
// keyboard-player simulations in tools/sim_human*.mjs).

const SIDE = 'Use the side view (V, or the Side button) to judge height.';

export const TIPS = {
  // DeepMind Control
  'cartpole-swingup': 'Rock the cart in time with the pole to swing it up, then keep the cart near the middle with small taps.',
  'cartpole-balance': 'Small, early corrections. Staying centred scores more than chasing the pole.',
  'pendulum-swingup': 'Push the way it is already swinging to pump it up. Points only count within 8° of vertical, so let it crawl over the top slowly instead of spinning it fast.',
  'point_mass-easy': 'Get onto the target, then let go: smaller controls score a little more.',
  'reacher-easy': 'The arm keeps coasting. Tap, let go early, and hold Shift for the last bit.',
  'reacher-hard': 'Same arm, tiny target. Hold Shift for fine torque and creep onto it.',
  'cup-catch': 'Swing the cup to fling the ball up, then get the cup under it.',
  'finger-spin': 'It only scores while the spinner turns fast in one direction. Keep flicking it the same way.',
  'finger-turn-easy': 'Rotate the spinner until its tip reaches the target, then hold it there.',
  'acrobot-swingup': 'Only the elbow has a motor. Pump it in time with the swing, like a gymnast on a bar.',
  'cheetah-run': 'Your score is your forward speed. Find a rhythm alternating back and front legs.',
  'walker-stand': 'Get the feet under the body first, then straighten up. Torso height and uprightness are all that count.',
  'walker-walk': 'Stand tall first: walking only pays while the torso stays high and upright. Then swing one leg forward, then the other, holding Shift for short, steady steps.',
  'walker-run': 'Stand tall first: running only pays while the torso stays high and upright.',
  'hopper-stand': 'Push the torso up and keep it there. Height is what counts.',
  'hopper-hop': 'Stay upright and hop forward. Falling over zeroes the reward.',
  'humanoid-stand': 'Tuck the legs, lean forward and extend. Points need the head high, the torso upright, and the body still.',
  // Meta-World
  'reach-v3': `Touch the floating goal with the gripper. ${SIDE}`,
  'button-press-topdown-v3': `Line up right above the button, then press straight down. ${SIDE}`,
  'drawer-open-v3': 'Hook the handle from above, then pull the drawer out.',
  'drawer-close-v3': 'Push the open drawer straight back in.',
  'door-open-v3': 'Hook the handle and swing the door open in an arc.',
  'window-open-v3': 'Catch the window handle and slide it sideways.',
  'push-v3': 'Come down right behind the puck, grip it, then drag it to the target.',
  'pick-place-v3': `Hover over the puck, drop straight down, grip (Space), then lift and steer to the ball. ${SIDE}`,
  'faucet-open-v3': 'Push the faucet handle around to the side.',
  'coffee-push-v3': 'Grip the mug and slide it under the machine.',
  'basketball-v3': 'Grip the ball, lift it above the rim, then lower it into the hoop.',
  'peg-insert-side-v3': `Grip the peg, raise it to the hole's height, then slide it in sideways. ${SIDE}`,
  'sweep-into-v3': 'Push or drag the puck into the hole.',
  'plate-slide-v3': 'Push the plate into the net. No need to grip.',
  'lever-pull-v3': 'Get under the lever and lift it up.',
  'handle-press-v3': 'Press the handle straight down.',
  'hammer-v3': 'Grip the hammer by its handle and swing the head into the nail.',
  'assembly-v3': `Grip the ring by its handle, lift it above the peg, line up, then lower it on. ${SIDE}`,
  'soccer-v3': 'Nudge the ball into the goal. Small taps keep it under control.',
  'dial-turn-v3': 'Catch the dial knob and drag it around.',
  'shelf-place-v3': 'Grip the block, lift it to shelf height, and slide it in.',
};

export const tipFor = (taskId) => TIPS[taskId] ?? null;
