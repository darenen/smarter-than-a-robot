// Checks the leaderboard's server (server/worker.js) the way an attacker
// would: over HTTP, against a pretend GitHub, with forged, stolen, stale and
// oversized requests. Also the game's side of it (src/game/leaderboard.js).
//   node tools/test_leaderboard.mjs
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import { localDb, localLimiter, pretendGitHub, serve } from '../server/dev.mjs';
import { GAMES } from '../src/game/games.js';

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) fail++;
};

const KEY = 'test-signing-key-test-signing-key-0123456789', SECRET = 'test-client-secret-9f2c', GAME = 'http://game.test/robot/', ORIGIN = 'http://game.test', OTHER = 'http://other.test/';
const listen = (s) => new Promise((ok) => { s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)); });
const github = pretendGitHub({ clientId: 'test-app', secret: SECRET });
const gh = await listen(github.server);
let clock = Date.now(); // the limiters' clock, so a test can start a new minute
const env = {
  DB: localDb(), LOOSE: localLimiter(60, () => clock), STRICT: localLimiter(10, () => clock),
  GAME_URLS: `${GAME} ${OTHER}`, SIGNING_KEY: KEY, GITHUB_CLIENT_ID: 'test-app', GITHUB_CLIENT_SECRET: SECRET, GITHUB_URL: gh, GITHUB_API_URL: gh,
};
const nextMinute = () => { clock += 60000; };
const logged = [];
for (const k of ['log', 'error', 'warn', 'info', 'debug']) {
  const real = console[k];
  console[k] = (...a) => { logged.push(a.join(' ')); if (k === 'log') real(...a); };
}
const { default: worker } = await import('../server/worker.js');
const web = serve(worker, env);
const api = await listen(web);
const rows = () => env.DB.sql.prepare('SELECT * FROM players ORDER BY id').all().map((r) => ({ ...r }));

const N = 'n'.repeat(22);
const realFetch = globalThis.fetch;
const get = (path, init = {}) => realFetch(path.startsWith('http') ? path : api + path, { redirect: 'manual', ...init });
const cookieOf = (res) => /^__Host-signin=([^;]*)/.exec(res.headers.get('set-cookie') ?? '')?.[1];
const start = (to = GAME, n = N) => get(`/sign-in?${new URLSearchParams({ to, n })}`);
/** Go through GitHub as `login`: {back: the address GitHub sends you to, cookie}. */
async function throughGitHub(login, to) {
  const res = await start(to), where = new URL(res.headers.get('location'));
  where.searchParams.set('login', login);
  return { back: (await get(where.href)).headers.get('location'), cookie: cookieOf(res), where };
}
const finish = (back, cookie) => get(back, { headers: cookie === undefined ? {} : { Cookie: `a=b; __Host-signin=${cookie}; c=d` } });
/** A session for `login`. */
async function signIn(login) {
  nextMinute();
  const { back, cookie } = await throughGitHub(login);
  return (await finish(back, cookie)).headers.get('location').split(`#signin=${N}.`)[1];
}
const full = (p = 0, more = {}) => ({ ...Object.fromEntries(GAMES.map((g) => [g.id, p])), ...more });
const post = (session, points, { headers = {}, body = JSON.stringify({ points }) } = {}) => get('/points', { method: 'POST', body, headers: { Origin: ORIGIN, Authorization: `Bearer ${session}`, 'Content-Type': 'application/json', ...headers } });
const top = async () => (await (await get('/top')).json()).top;
/** A signed note made by hand, as only someone with the key could. */
const forge = (kind, data, key = KEY) => {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(`${kind}.${body}`).digest('base64url')}`;
};
const soon = () => Math.floor(Date.now() / 1000) + 600;

// --- signing in
{
  const res = await start(), to = new URL(res.headers.get('location')), set = res.headers.get('set-cookie');
  check('sign-in goes to GitHub', res.status === 302 && to.origin === gh && to.pathname === '/login/oauth/authorize');
  check('with a long random state and an S256 PKCE challenge', to.searchParams.get('state').length >= 43 && to.searchParams.get('code_challenge').length === 43 && to.searchParams.get('code_challenge_method') === 'S256');
  check('asks for no scopes', !to.searchParams.has('scope'));
  check('comes back to its own /callback', to.searchParams.get('redirect_uri') === `${api}/callback`);
  check('the cookie is locked to this host, HTTPS, no scripts, ten minutes', /^__Host-/.test(set) && ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'].every((x) => set.includes(x)) && !/Domain/i.test(set), set);
  check('two sign-ins never share a state', new URL((await start()).headers.get('location')).searchParams.get('state') !== to.searchParams.get('state'));
  for (const bad of ['https://evil.test/', `${GAME}x`, 'http://game.test', 'http://game.test/robot/#x', '//evil.test', 'javascript:alert(1)', 'http://game.test@evil.test/robot/', '']) {
    const r = await start(bad);
    check(`won't return to ${bad || 'nothing'}`, r.status === 400 && !r.headers.has('location') && !r.headers.has('set-cookie'));
  }
  check('a second address on the list is fine', (await start(OTHER)).status === 302);
  for (const bad of ['', 'short', 'a'.repeat(65), 'aaaaaaaaaaaaaaaaaaaaaa#x', '<script>aaaaaaaaaaaaaaaa']) check(`refuses the game's random value ${JSON.stringify(bad.slice(0, 24))}`, (await start(GAME, bad)).status === 400);
}

nextMinute();
{
  const { back, cookie } = await throughGitHub('octocat');
  const res = await finish(back, cookie), to = res.headers.get('location');
  check('back from GitHub, on to the game with a session after the #', res.status === 302 && to.startsWith(`${GAME}#signin=${N}.`), to);
  check('the sign-in cookie is cleared', /__Host-signin=;.*Max-Age=0/.test(res.headers.get('set-cookie')));
  const session = to.split(`${N}.`)[1], inside = JSON.parse(Buffer.from(session.split('.')[0], 'base64url'));
  check('the session holds the id, the name and when it ends, a day from now', Object.keys(inside).sort().join() === 'exp,id,name' && inside.name === 'octocat' && Math.abs(inside.exp - Date.now() / 1000 - 86400) < 5);
  const token = [...github.tokens.keys()].at(-1);
  check("GitHub's token is nowhere in the answer", !to.includes(token) && !JSON.stringify([...res.headers]).includes(token) && !(await res.text()).includes(token));
  check('nor is the client secret', !to.includes(SECRET) && !JSON.stringify([...res.headers]).includes(SECRET));
  const uses = github.seen.filter((r) => r.headers.authorization === `Bearer ${token}`);
  check("GitHub's token is used once, to read who you are", uses.length === 1 && uses[0].path === '/user');
  const swap = github.seen.findLast((r) => r.path === '/login/oauth/access_token');
  check('the secret goes in the body, never the address', swap.body.client_secret === SECRET && !JSON.stringify(swap.query).includes(SECRET));
  check('the same code again signs nobody in', (await finish(back, cookie)).headers.get('location') === `${GAME}#signin=failed`);
}

// --- callbacks that shouldn't work
const failed = async (name, back, cookie, to = GAME) => {
  nextMinute();
  const n = github.tokens.size, res = await finish(back, cookie);
  check(name, res.status === 302 && res.headers.get('location') === `${to}#signin=failed` && github.tokens.size === n, res.headers.get('location'));
};
{
  const a = await throughGitHub('octocat'), b = await throughGitHub('mallory');
  await failed('no cookie: no sign-in', a.back, undefined);
  const asked = () => github.seen.filter((r) => r.path === '/login/oauth/access_token').length, before = asked();
  await failed("someone else's code with your cookie: no sign-in", b.back, a.cookie);
  check('the wrong state stops it before GitHub is asked', asked() === before);
  const mixed = new URL(b.back);
  mixed.searchParams.set('state', new URL(a.back).searchParams.get('state'));
  await failed('their code with your state: PKCE stops it', mixed.href, a.cookie);
  await failed('a cookie signed with another key', a.back, forge('signin', { state: new URL(a.back).searchParams.get('state'), verifier: 'x', n: N, to: GAME, exp: soon() }, 'another-key-another-key-another-key'));
  const s = new URL(a.back).searchParams.get('state');
  await failed('a session used as the sign-in cookie', a.back, forge('session', { state: s, verifier: 'x', n: N, to: GAME, exp: soon() }));
  await failed('a sign-in left for too long', a.back, forge('signin', { state: s, verifier: 'x', n: N, to: GAME, exp: soon() - 601 }));
  await failed('a return address that has left the list', a.back, forge('signin', { state: 'other', verifier: 'x', n: N, to: 'https://evil.test/', exp: soon() }));
  await failed('no code, as when you press Cancel', `${api}/callback?error=access_denied&state=${new URL(b.back).searchParams.get('state')}`, b.cookie);
  for (const name of ['<img src=x>', 'a b', "x'--", 'a'.repeat(40), 'naïve', '']) {
    if (!name) continue;
    nextMinute();
    const { back, cookie } = await throughGitHub(name);
    check(`a name GitHub couldn't have: ${name.slice(0, 14)}`, (await finish(back, cookie)).headers.get('location') === `${GAME}#signin=failed`);
  }
  nextMinute();
  const down = await throughGitHub('octocat');
  env.GITHUB_API_URL = 'http://127.0.0.1:1';
  const res = await finish(down.back, down.cookie);
  env.GITHUB_API_URL = gh;
  check('GitHub down: back to the game', res.headers.get('location') === `${GAME}#signin=failed`);
}

// --- saving points
const cat = await signIn('octocat'), bob = await signIn('bob-2');
{
  check('the six games on the menu are the ones it takes', (await post(cat, full(10))).status === 204);
  check('it does the adding up', rows().length === 1 && rows()[0].points === 60 && rows()[0].name === 'octocat');
  const t = rows()[0].time;
  await post(cat, full(5));
  check('a lower total changes nothing', rows()[0].points === 60 && rows()[0].time === t);
  await post(cat, full(20));
  check('a higher one replaces it, still one row', rows().length === 1 && rows()[0].points === 120);
  check('only id, name, points and time are kept', Object.keys(rows()[0]).join() === 'id,name,points,time');
  nextMinute();
  const bad = {
    'over 100': full(0, { 'cup-catch': 101 }), 'below 0': full(0, { 'cup-catch': -1 }), 'a fraction': full(0, { 'cup-catch': 1.5 }), 'a string': full(0, { 'cup-catch': '5' }),
    'null': full(0, { 'cup-catch': null }), 'an unknown game': full(0, { 'my-game': 5 }), 'a game missing': { 'cup-catch': 5 }, 'a list': [1, 2, 3, 4, 5, 6], 'nothing': undefined,
  };
  for (const [name, points] of Object.entries(bad)) {
    if (name === 'a string') nextMinute();
    check(`refuses ${name}`, (await post(bob, points)).status === 400);
  }
  nextMinute();
  const swapped = full(1); delete swapped['cup-catch'];
  for (const [name, body] of Object.entries({
    'text that is not JSON': '{"points":', '1e999': JSON.stringify({ points: full(1) }).replace('"cup-catch":1', '"cup-catch":1e999'),
    '__proto__ in place of a game': `{"points":${JSON.stringify(swapped).replace('{', '{"__proto__":{"cup-catch":5},')}}`, 'constructor in place of a game': `{"points":${JSON.stringify({ ...swapped, constructor: 5 })}}`, 'null for everything': 'null',
  })) check(`refuses ${name}`, (await post(bob, null, { body })).status === 400);
  const huge = await post(bob, null, { body: JSON.stringify({ points: full(1), pad: 'x'.repeat(600) }) });
  check('refuses a big body', huge.status === 413);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 50; i++) c.enqueue(new Uint8Array(100).fill(32)); c.close(); } });
  check('also one that does not say its size', (await get('/points', { method: 'POST', body: stream, duplex: 'half', headers: { Origin: ORIGIN, Authorization: `Bearer ${bob}`, 'Content-Type': 'application/json' } })).status === 413);
  nextMinute();
  check('refuses a form or plain text, which a page can send without asking', (await post(bob, full(1), { headers: { 'Content-Type': 'text/plain' } })).status === 415);
  check('none of that wrote anything', rows().length === 1);
}

// --- pretending to be someone else
{
  nextMinute();
  const id = rows()[0].id, session = (data, key) => forge('session', { id, name: 'octocat', exp: soon(), ...data }, key);
  const changed = `${Buffer.from(JSON.stringify({ id, name: 'octocat', exp: soon() })).toString('base64url')}.${bob.split('.')[1]}`;
  const tries = {
    'no session': '', 'nonsense': 'x.y', 'signed with another key': session({}, 'another-key-another-key-another-key'), "someone else's signature": changed,
    'an old session': session({ exp: soon() - 601 }), 'a sign-in cookie as a session': forge('signin', { id, name: 'octocat', exp: soon() }), 'no signature': `${bob.split('.')[0]}.`,
  };
  for (const [name, s] of Object.entries(tries)) {
    check(`${name}: can't save`, (await post(s, full(99))).status === 401);
    check(`${name}: can't delete`, (await get('/me', { method: 'DELETE', headers: { Origin: ORIGIN, Authorization: `Bearer ${s}` } })).status === 401);
  }
  check('a session in a cookie counts for nothing', (await get('/points', { method: 'POST', body: JSON.stringify({ points: full(99) }), headers: { Origin: ORIGIN, Cookie: `session=${cat}; __Host-signin=${cat}`, 'Content-Type': 'application/json' } })).status === 401);
  for (const Origin of ['https://evil.test', 'null', 'http://game.test.evil.test', 'http://game.test:81', 'https://game.test']) {
    const r = await post(cat, full(99), { headers: { Origin } });
    check(`from ${Origin}: refused, and unreadable there`, r.status === 403 && !r.headers.has('access-control-allow-origin'));
  }
  check('nobody touched the row', rows().length === 1 && rows()[0].points === 120);
}

// --- CORS
{
  nextMinute();
  const pre = (Origin) => get('/points', { method: 'OPTIONS', headers: { Origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  const yes = await pre(ORIGIN), no = await pre('https://evil.test');
  check('the game may ask', yes.status === 204 && yes.headers.get('access-control-allow-origin') === ORIGIN && /POST/.test(yes.headers.get('access-control-allow-methods')));
  check('other sites may not', !no.headers.has('access-control-allow-origin') && !no.headers.has('access-control-allow-methods'));
  const list = await get('/top', { headers: { Origin: ORIGIN } });
  check('never with cookies, never for everyone', !list.headers.has('access-control-allow-credentials') && list.headers.get('access-control-allow-origin') === ORIGIN && list.headers.get('vary') === 'Origin');
}

// --- the list
{
  nextMinute();
  await post(bob, full(30));
  const list = await top();
  check('best first, with a name and points and nothing else', JSON.stringify(list) === JSON.stringify([{ name: 'bob-2', points: 180 }, { name: 'octocat', points: 120 }]), JSON.stringify(list));
  const real = env.DB.prepare;
  let asked = 0;
  env.DB.prepare = (s) => { asked++; return real(s); };
  await top(); await top();
  check('asked again, it answers without the database', asked === 0);
  env.DB.prepare = real;
  const add = env.DB.sql.prepare('INSERT INTO players VALUES (?, ?, ?, ?)');
  for (let i = 1; i <= 60; i++) add.run(i, `p${i}`, 7, 100 - i);
  await post(cat, full(21));
  const long = await top();
  check('fifty rows at most; level scores go to whoever got there first', long.length === 50 && long[2].name === 'p60' && long[3].name === 'p59');
  env.DB.sql.exec('DELETE FROM players WHERE id <= 60');
}

// --- a new name on GitHub, and SQL in a name (which the check above already refuses)
{
  nextMinute();
  const id = rows().find((r) => r.name === 'bob-2').id;
  await post(forge('session', { id, name: 'bob-3', exp: soon() }), full(1));
  check('a new GitHub name replaces the old one, points kept', rows().find((r) => r.id === id).name === 'bob-3' && rows().find((r) => r.id === id).points === 180 && rows().length === 2);
  await post(forge('session', { id: 77, name: "x'); DROP TABLE players;--", exp: soon() }), full(1));
  check('SQL in a value is only text', rows().length === 3);
  env.DB.sql.exec('DELETE FROM players WHERE id = 77');
}

// --- deleting
{
  nextMinute();
  const del = (s, Origin = ORIGIN) => get('/me', { method: 'DELETE', headers: { Origin, Authorization: `Bearer ${s}` } });
  check('delete from another site: refused', (await del(cat, 'https://evil.test')).status === 403 && rows().length === 2);
  await top(); // so there's a saved list to forget
  check('delete takes your row and only yours', (await del(cat)).status === 204 && rows().length === 1 && rows()[0].name === 'bob-3');
  check('and it is off the list at once', !(await top()).some((r) => r.name === 'octocat'));
  check('deleting twice is fine', (await del(cat)).status === 204);
}

// --- rate limits
{
  nextMinute();
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await post(cat, full(1), { headers: { 'CF-Connecting-IP': `10.0.0.${i}` } })).status);
  check('ten saves a minute per account, wherever they come from', codes.slice(0, 10).every((c) => c === 204) && codes.slice(10).every((c) => c === 429), codes.join());
  check("one account's limit isn't another's", (await post(bob, full(1))).status === 204);
  nextMinute();
  const from = (ip, path = '/top') => get(path, { headers: { 'CF-Connecting-IP': ip } });
  let last;
  for (let i = 0; i < 61; i++) last = await from('10.1.1.1');
  check('sixty requests a minute per address', last.status === 429 && (await from('10.1.1.2')).status === 200);
  const back = [];
  for (let i = 0; i < 11; i++) back.push((await from('10.1.1.3', '/callback?code=x&state=y')).status);
  check('ten callbacks a minute per address', back[9] === 302 && back[10] === 429);
  const key = async (ip) => { await from(ip); return env.LOOSE.keys.at(-1); };
  check('IPv6 counts by household, however it is written', await key('2001:db8:1:2:3:4:5:6') === '2001:db8:1:2' && await key('2001:db8:1:2::9') === '2001:db8:1:2' && await key('2001:db8::1') === '2001:db8:0:0');
  env.STRICT.limit = undefined;
  nextMinute();
  check('no limiter: closed, not open', (await post(bob, full(1))).status === 500);
  env.STRICT = localLimiter(10, () => clock);
}

// --- everything else
{
  nextMinute();
  for (const [method, path] of [['GET', '/'], ['GET', '/points'], ['POST', '/top'], ['POST', '/me'], ['GET', '/players'], ['PUT', '/points'], ['GET', '/top/'], ['GET', '/constructor']]) check(`${method} ${path} is not a thing`, (await get(path, { method })).status === 404);
  for (const path of ['/top', '/nope', '/callback', '/sign-in']) {
    const h = (await get(path)).headers;
    check(`${path} has the safe headers`, h.get('x-content-type-options') === 'nosniff' && /default-src 'none'/.test(h.get('content-security-policy')) && h.get('referrer-policy') === 'no-referrer' && h.has('strict-transport-security'));
    if (path !== '/top') check(`${path} is never cached`, h.get('cache-control') === 'no-store');
  }
  const { SIGNING_KEY } = env;
  for (const k of [undefined, '', 'short']) {
    env.SIGNING_KEY = k;
    check(`signing key ${JSON.stringify(k)}: nobody gets in`, (await start()).status === 500 && (await post(forge('session', { id: 5, name: 'x', exp: soon() }, k || 'undefined'), full(1))).status === 500);
  }
  env.SIGNING_KEY = SIGNING_KEY;
  const said = logged.join('\n');
  check('no token, secret, code or session was ever logged', ![SECRET, KEY, cat, bob, ...github.tokens.keys()].some((s) => said.includes(s)) && !/code=/.test(said));
}

// --- the game's side, in a pretend browser, talking to the same server
{
  nextMinute();
  env.DB.sql.exec('DELETE FROM players');
  const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), all: () => [...m.values()].join() }; };
  const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const page = { hash: '', pathname: '/robot/', search: '', href: GAME, assign: (u) => { page.went = u; } };
  const wentThere = [], withCookies = [];
  def('location', page); def('localStorage', box()); def('sessionStorage', box());
  def('history', { replaceState: (a, b, to) => { page.now = to; page.hash = ''; } });
  let net = true;
  def('fetch', (u, init = {}) => {
    if (!String(u).startsWith(api)) return realFetch(u, init); // the worker's own calls to GitHub
    wentThere.push(`${init.method ?? 'GET'} ${new URL(u).pathname}`); if (init.credentials !== 'omit') withCookies.push(u); return net ? realFetch(u, { ...init, headers: { ...init.headers, Origin: ORIGIN } }) : Promise.reject(new TypeError('offline'));
  });
  const LB = await import('../src/game/leaderboard.js');
  const sheet = (p, played = 6) => ({ played, total: p * 6, games: GAMES.map((g) => ({ id: g.id, points: played ? p : null })) });

  LB.setup(undefined);
  await LB.send(sheet(5));
  check('no address: off, and nothing is ever asked', !LB.isOn() && LB.myName() === null && wentThere.length === 0);
  LB.setup(`${api}/`);
  await LB.send(sheet(5));
  check('signed out: on, but nothing is sent', LB.isOn() && LB.myName() === null && wentThere.length === 0);

  /** Press the button, go through GitHub, land back on the game. */
  const signInAs = async (login) => {
    nextMinute();
    LB.signIn();
    const r = await realFetch(page.went, { redirect: 'manual' }), where = new URL(r.headers.get('location'));
    where.searchParams.set('login', login);
    const b = await realFetch(where.href, { redirect: 'manual' });
    return (await finish(b.headers.get('location'), cookieOf(r))).headers.get('location').slice(GAME.length);
  };
  const strangers = await signInAs('mallory');
  sessionStorage.removeItem('smarter-than-a-robot:asked');
  page.hash = strangers;
  check("a link with someone else's session: ignored, and gone from the address", LB.setup(api) === null && LB.myName() === null && page.now === '/robot/');
  LB.signIn();
  page.hash = strangers;
  check('the same while you are signing in: refused', LB.setup(api) === 'failed' && LB.myName() === null);
  page.hash = await signInAs('octocat');
  page.now = null;
  check('your own sign-in works, and leaves the address bar', LB.setup(api) === 'in' && LB.myName() === 'octocat' && page.now === '/robot/');
  page.hash = '#signin=failed';
  check('a stray "failed" changes nothing', LB.setup(api) === null && LB.myName() === 'octocat');

  await LB.send(sheet(0, 0));
  check('nothing played, nothing sent', rows().length === 0);
  await Promise.all([LB.send(sheet(20)), LB.send(sheet(20))]);
  const sends = () => wentThere.filter((w) => w === 'POST /points').length;
  check('points sent once', rows()[0]?.points === 120 && sends() === 1);
  await LB.send(sheet(20)); await LB.send(sheet(10));
  check('the same or fewer: not sent again', sends() === 1);
  net = false;
  await LB.send(sheet(30));
  let threw = false;
  await LB.topRows().catch(() => { threw = true; });
  check('offline: quiet, still signed in, and the list says so', LB.myName() === 'octocat' && threw && rows()[0].points === 120);
  net = true;
  await LB.send(sheet(30));
  check('back online: sent then', rows()[0].points === 180);
  check('you are on the list, marked as you', JSON.stringify(await LB.topRows()) === JSON.stringify([{ rank: 1, name: 'octocat', points: 180, you: true }]));

  const list = [{ name: 'a', points: 300 }, { name: 'me', points: 100 }, { name: 'b', points: 90 }];
  const names = (r) => r.map((x) => `${x.rank}${x.name}${x.points}${x.you ? '*' : ''}`).join(' ');
  check('a list a few seconds old still has you in the right place', names(LB.placeRows(list, { name: 'me', sent: 300 })) === '1a300 2me300* 3b90' && names(LB.placeRows(list, { name: 'new', sent: 95 })) === '1a300 2me100 3new95* 4b90' && names(LB.placeRows(list, { name: 'me', sent: 50 })) === '1a300 2me100* 3b90');
  check('and is without you once you are off it', names(LB.placeRows(list, null, 'me')) === '1a300 2b90');
  check('a full list stays at fifty', LB.placeRows(Array.from({ length: 50 }, (_, i) => ({ name: `p${i}`, points: 500 - i })), { name: 'me', sent: 1 }).length === 50);
  check('odd rows from the server are dropped', LB.placeRows([{ name: '<img src=x onerror=alert(1)>', points: 5 }, { name: 'ok', points: '9' }, { name: 'ok', points: 1e999 }, null, 5, { name: 'fine', points: 5 }]).length === 1 && LB.placeRows('nonsense').length === 0);

  const stored = localStorage.all();
  check("nothing of GitHub's is kept in the browser", ![...github.tokens.keys()].some((t) => stored.includes(t)));
  check('remove me: off the list and signed out', await LB.removeMe() && rows().length === 0 && LB.myName() === null && localStorage.all() === '');
  await LB.send(sheet(40));
  check('and the next run does not put you back', rows().length === 0);
  localStorage.setItem('smarter-than-a-robot:signin', JSON.stringify({ session: forge('session', { id: 9, name: 'octocat', exp: soon() }, 'another-key-another-key-another-key'), sent: -1 }));
  await LB.send(sheet(40));
  check('a session the server refuses is dropped', LB.myName() === null && rows().length === 0);
  for (const junk of ['{', '5', 'null', '{"session":5}', '{"session":"a.b"}']) {
    localStorage.setItem('smarter-than-a-robot:signin', junk);
    check(`junk in storage is just signed out: ${junk}`, LB.myName() === null);
  }
  check('no request ever carries cookies', withCookies.length === 0, withCookies.join());
  def('fetch', realFetch);
}

// --- what's in the repository
{
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const conf = read('server/wrangler.jsonc');
  check('the settings name no secret', !/SECRET|SIGNING_KEY|GITHUB_CLIENT_ID/.test(conf));
  check('only the real site may sign in online', /"GAME_URLS": "https:\/\/[^" ]+"/.test(conf) && !/localhost/.test(conf));
  check('request logs are off', /"observability": \{ "enabled": false \}/.test(conf));
  check('local secrets are ignored by git', /^\.dev\.vars\*$/m.test(read('.gitignore')) && /^\.env\.\*$/m.test(read('.gitignore')));
}

web.close(); github.server.close();
web.closeAllConnections(); github.server.closeAllConnections();
console.log(fail ? `\n${fail} FAILED` : '\nall good');
process.exit(fail ? 1 : 0);
