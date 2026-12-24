// Several walkers in one MuJoCo simulation, for the games built on the
// benchmark's walker (Race, Knockdown). No DOM.
//
// Every walker is the DeepMind Control walker, unchanged, in a lane of its own.
// Walkers don't touch each other (they don't in the benchmark either: a walker
// only collides with the floor), so each one moves exactly as it would alone,
// and the agents trained for this site drive them as they are.

export const STEP = 0.025; // one control step, seconds (ten physics steps)
export const SUB_STEPS = 10;
export const STANDING = 1.3; // the torso's height on straight legs
export const FALLEN = 0.7; // a torso below this is down

/**
 * The benchmark's model with a walker per lane, and `balls` balls that can hit them.
 * @param {string} xml  public/models/dmc/walker.xml
 * @param {{lanes: number[], colors: string[], balls?: number, ball?: {r: number, mass: number, rgba: string}}} o
 */
export function walkersXml(xml, { lanes, colors, balls = 0, ball = null }) {
  const body = xml.match(/<body name="torso"[\s\S]*<\/body>(?=\s*<\/worldbody>)/)[0].replace(/<camera[^>]*>|<light[^>]*>/g, '');
  const motors = xml.match(/<actuator>([\s\S]*)<\/actuator>/)[1];
  const copy = (s, i) => s.replace(/(name|joint)="([a-z_]+)"/g, `$1="$2_${i}"`);
  const walkers = lanes.map((y, i) => copy(body, i).replace('pos="0 0 1.3"', `pos="0 ${y} 1.3"`).replace(/<geom /g, `<geom rgba="${colors[i % colors.length]}" `));
  const free = (i) => ['x', 'y', 'z'].map((a, k) => `<joint name="ball${a}_${i}" type="slide" axis="${[0, 1, 2].map((j) => +(j === k)).join(' ')}" limited="false" armature="0" damping="0"/>`).join('');
  const shots = Array.from({ length: balls }, (_, i) => `<body name="ball_${i}">${free(i)}<geom name="ball_${i}" type="sphere" size="${ball.r}" mass="${ball.mass}" contype="1" conaffinity="1" rgba="${ball.rgba}"/></body>`);
  return xml
    .replace(/<body name="torso"[\s\S]*<\/body>(?=\s*<\/worldbody>)/, [...walkers, ...shots].join('\n'))
    .replace(/<actuator>[\s\S]*<\/actuator>/, `<actuator>${lanes.map((_, i) => copy(motors, i)).join('\n')}</actuator>`)
    .replace(/<sensor>[\s\S]*<\/sensor>/, '')
    .replace('size="250 0.8 0.2" pos="248 0 0"', 'size="250 12 0.2" pos="200 0 0"')
    // arcade colours: a dark floor and sky, so everything on them stands out
    .replace('rgb1="0.1 0.2 0.3" rgb2="0.2 0.3 0.4" markrgb="0.2 0.3 0.4"', 'rgb1="0.03 0.05 0.13" rgb2="0.06 0.09 0.2" markrgb="0.06 0.09 0.2"')
    .replace('rgb1="0.4 0.6 0.8" rgb2="0 0 0"', 'rgb1="0.05 0.07 0.2" rgb2="0 0 0"');
}

/** One walker: where its numbers are in the simulation, and what a trained agent sees of it. */
export class Walker {
  /** @param {import('../core/physics.js').Physics} p */
  constructor(p, i) {
    this.p = p;
    this.i = i;
    this.q = p.qposAdr(`rootz_${i}`); // height, x, pitch, then hip, knee, ankle: right, left
    this.v = p.dofAdr(`rootz_${i}`);
    this.u = p.id('actuator', `right_hip_${i}`);
    this.body = p.id('body', `torso_${i}`);
    this.policy = null;
  }

  get x() { return this.p.data.qpos[this.q + 1]; }
  get vx() { return this.p.data.qvel[this.v + 1]; }
  get height() { return this.p.data.xpos[3 * this.body + 2]; }
  get pitch() { const a = this.p.data.qpos[this.q + 2]; return Math.atan2(Math.sin(a), Math.cos(a)); }

  /** On its feet at x, standing still. */
  stand(x = 0) {
    const { qpos, qvel, ctrl } = this.p.data;
    for (let k = 0; k < 9; k++) { qpos[this.q + k] = 0; qvel[this.v + k] = 0; }
    for (let k = 0; k < 6; k++) ctrl[this.u + k] = 0;
    qpos[this.q + 1] = x;
  }

  /** The benchmark's observation of this walker (walker in envs/dmc/obs.js). */
  obs() {
    const { xmat, qvel } = this.p.data, o = [];
    for (let b = this.body; b < this.body + 7; b++) o.push(xmat[9 * b], xmat[9 * b + 2]);
    o.push(this.height);
    for (let k = 0; k < 9; k++) o.push(qvel[this.v + k]);
    return o;
  }

  /** One decision of its trained agent. */
  think() {
    const a = this.policy.act(this.obs());
    for (let k = 0; k < 6; k++) this.p.data.ctrl[this.u + k] = a[k];
  }
}
