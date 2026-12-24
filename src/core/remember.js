/** The promise kept in `map` under `key`, made once with `make`. One that fails is forgotten, so the next try starts over. */
export function remember(map, key, make) {
  if (!map.has(key)) {
    const p = make();
    map.set(key, p);
    p.catch(() => { if (map.get(key) === p) map.delete(key); });
  }
  return map.get(key);
}
