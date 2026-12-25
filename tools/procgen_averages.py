"""Average score and length of the real Procgen games under fixed ways of
playing: the numbers tools/test_other.mjs compares the ports with.

    pip install procgen==0.10.7 "numpy<2"        # Python 3.7 to 3.10, x86
    python tools/procgen_averages.py bigfish moves [games]

Every one of 100 games side by side is played the same number of times:
stopping at the first N to finish would favour the short ones.
"""
import sys
import numpy as np
from procgen import ProcgenGym3Env

name, policy, games = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 3000
N, rng = 100, np.random.default_rng(1)
ACT = {
    'moves': lambda t: rng.integers(0, 9, N),
    'any': lambda t: rng.integers(0, 15, N),
    'stay': lambda t: np.full(N, 4),
    'weave': lambda t: np.where(t % 2 == 0, 9, np.where((t // 16) % 2 == 0, 5, 3)),
}[policy]
env = ProcgenGym3Env(num=N, env_name=name, distribution_mode='hard', num_levels=0, start_level=0, rand_seed=7)
score, steps, played, scores, lengths = np.zeros(N), np.zeros(N, int), np.zeros(N, int), [], []
while played.min() < games // N:
    env.act(ACT(steps).astype(np.int32))
    r, _, first = env.observe()
    score += r
    steps += 1
    for i in np.nonzero(first)[0]:
        if played[i] < games // N:
            scores.append(score[i])
            lengths.append(steps[i])
        played[i] += 1
        score[i] = steps[i] = 0
err = lambda a: np.std(a) / len(a) ** .5
print(f'{name} {policy}: {len(scores)} games, score {np.mean(scores):.3f} ± {err(scores):.3f}, steps {np.mean(lengths):.1f} ± {err(lengths):.1f}')
