// Writes public/policies/index.json: { taskId: [{step, eval_return}] } from the
// checkpoint files produced by tools/train_sac.py.
import fs from 'node:fs';
const dir = new URL('../public/policies/', import.meta.url);
const index = {};
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  const d = JSON.parse(fs.readFileSync(new URL(f, dir)));
  if (d.checkpoints?.length) index[d.task] = d.checkpoints.map((c) => ({ step: c.step, eval_return: c.eval_return }));
}
fs.writeFileSync(new URL('index.json', dir), JSON.stringify(index, null, 1));
console.log(Object.entries(index).map(([k, v]) => `${k}: ${v.map((c) => `${c.step / 1000}K=${c.eval_return}`).join(' ')}`).join('\n'));
