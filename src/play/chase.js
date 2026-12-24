// Chase: placeholder, replaced by the real game.
export default async function start(ctx) {
  const env = await ctx.getEnv('point_mass-easy');
  env.reset(ctx.seed);
  ctx.setupScene(env);
  let t = 0;
  return {
    frame(dt) {
      t += dt;
      ctx.time(1 - t / 3, `${Math.max(0, 3 - t).toFixed(1)} s left`);
      ctx.score(Math.floor(t));
      if (t >= 3) ctx.finish();
    },
  };
}
