// The online leaderboard, the game's side of server/worker.js. It's off unless
// the site was built with the server's address (VITE_LEADERBOARD_URL), and any
// failure is quiet: the game plays the same without it.
//
// Being signed in is one signed note from the server, good for a day. All it
// can do is save points for one GitHub account, or take that account off the list.

const KEY = 'smarter-than-a-robot:signin', ASKED = 'smarter-than-a-robot:asked';
const GITHUB_NAME = /^[A-Za-z0-9_-]{1,39}$/;
const ROWS = 50; // as many as the server sends
let api = '';
let gone = null; // the name just taken off: the list you get can be a few seconds old

// blocked storage: signing in won't stick, nothing else changes
const keep = (store, k, v) => { try { if (v === null) globalThis[store].removeItem(k); else globalThis[store].setItem(k, v); } catch { /* blocked */ } };
const kept = (store, k) => { try { return globalThis[store].getItem(k); } catch { return null; } };

/** What a session says: {name, exp}. Only the server can tell if it's genuine; this is for showing your name. */
function read(session) {
  try {
    const { name, exp } = JSON.parse(atob(session.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    return GITHUB_NAME.test(name) && exp * 1000 > Date.now() ? { name } : null;
  } catch {
    return null;
  }
}

/** {session, sent, name} while signed in, otherwise null. `sent` is the best total the server has from here. */
function mine() {
  let s;
  try { s = JSON.parse(kept('localStorage', KEY)); } catch { /* not ours */ }
  const who = s?.session && read(s.session);
  return who ? { ...s, ...who } : null;
}
const remember = (session, sent) => keep('localStorage', KEY, JSON.stringify({ session, sent }));

/**
 * Call once, before the first screen: takes a finished sign-in out of the
 * address. 'in', 'failed', or null when there wasn't one.
 */
export function setup(url) {
  api = url ? new URL(url).origin : '';
  const [, back] = /^#signin=(.*)$/.exec(location.hash) ?? [];
  if (back === undefined) return null;
  history.replaceState(null, '', location.pathname + location.search);
  // Only the answer to a sign-in this tab asked for: otherwise a link could
  // sign you in as someone else, and your points would go to them.
  const asked = kept('sessionStorage', ASKED), [n, ...rest] = back.split('.'), session = rest.join('.');
  keep('sessionStorage', ASKED, null);
  if (!api || !asked) return null;
  if (n !== asked || !read(session)) return 'failed';
  remember(session, -1);
  gone = null;
  return 'in';
}

export const isOn = () => api !== '';
/** Your GitHub username while signed in, otherwise null. */
export const myName = () => (api && mine()?.name) || null;
export const signOut = () => keep('localStorage', KEY, null);

/** Off to GitHub. The server sends you back to this page. */
export function signIn() {
  const n = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  keep('sessionStorage', ASKED, n);
  location.assign(`${api}/sign-in?${new URLSearchParams({ to: new URL('.', location.href).href, n })}`);
}

const ask = (path, init) => fetch(api + path, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000), ...init });
/** A request as you. Signs you out if the server says the day is over. */
async function askAsMe(me, path, init) {
  const res = await ask(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${me.session}` } });
  if (res.status === 401) signOut();
  return res.ok;
}

let sending = null;
/** Save your points, if you're signed in and they went up. Never throws. */
export function send(sheet) {
  const me = api ? mine() : null;
  if (!me || !sheet.played || sheet.total <= me.sent) return Promise.resolve();
  sending ??= askAsMe(me, '/points', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ points: Object.fromEntries(sheet.games.map((g) => [g.id, g.points ?? 0])) }),
  }).then((ok) => { if (ok && mine()?.session === me.session) remember(me.session, sheet.total); }).catch(() => {}).finally(() => { sending = null; });
  return sending;
}

/** Take yourself off the list, and sign out so the next run doesn't put you back. True if it worked. */
export async function removeMe() {
  const me = mine();
  if (!me || !(await askAsMe(me, '/me', { method: 'DELETE' }).catch(() => false))) return false;
  gone = me.name;
  signOut();
  return true;
}

/**
 * The rows to show: {rank, name, points, you}. The server's list can be a few
 * seconds old, so your own row is put where it belongs. Anything that isn't a
 * GitHub name with a whole number of points is dropped.
 */
export function placeRows(list, me = null, without = null) {
  const rows = (Array.isArray(list) ? list : []).filter((r) => typeof r?.name === 'string' && GITHUB_NAME.test(r.name) && Number.isInteger(r.points) && r.points >= 0 && r.name !== without)
    .map(({ name, points }) => ({ name, points, you: name === me?.name }));
  const at = rows.findIndex((r) => r.you);
  if (me && me.sent > (rows[at]?.points ?? -1)) {
    if (at >= 0) rows.splice(at, 1);
    const below = rows.findIndex((r) => r.points < me.sent);
    rows.splice(below < 0 ? rows.length : below, 0, { name: me.name, points: me.sent, you: true });
  }
  return rows.slice(0, ROWS).map((r, i) => ({ rank: i + 1, ...r }));
}

/** The leaderboard, best first. Throws if the server can't be reached. */
export async function topRows() {
  const res = await ask('/top');
  if (!res.ok) throw new Error('no leaderboard');
  return placeRows((await res.json()).top, mine(), gone);
}
