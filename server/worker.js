// The leaderboard's server: a Cloudflare Worker with one small database table.
// Five things and nothing else:
//   GET    /sign-in   off to GitHub
//   GET    /callback  back from GitHub, then on to the game
//   POST   /points    save my points
//   GET    /top       the best players
//   DELETE /me        remove me
//
// Scores can be faked, and that's fine. What can't happen: text from players
// on the page, someone else's row changed, or a GitHub token kept or leaked.
// Tests: tools/test_leaderboard.mjs. To try it on your own machine: dev.mjs.

/** The six games on the home screen. The test checks they match src/game/games.js. */
const GAME_IDS = ['car-racing', 'coffee-push-v3', 'walker-walk', 'cup-catch', 'slime-volley', 'memory-maze-9x9-quarter'];
const PER_GAME = 100;
const TOP = 50; // rows on the leaderboard
const TOP_SECONDS = 30; // how long the list is kept before asking the database again
const MAX_BODY = 512; // bytes
const SIGN_IN_SECONDS = 10 * 60; // GitHub's own limit for a sign-in
const SESSION_SECONDS = 24 * 60 * 60;
const COOKIE = '__Host-signin';

/** Letters, digits and hyphens, up to 39; company accounts also have an underscore. */
const GITHUB_NAME = /^[A-Za-z0-9_-]{1,39}$/;
const NONCE = /^[\w-]{20,64}$/;

const SAFE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
};

// ---------------------------------------------------------------------------
// Signed notes: "<data>.<signature>". `kind` is part of what's signed, so a
// sign-in cookie can't be used as a session or the other way round.
const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const now = () => Math.floor(Date.now() / 1000);

function signingKey(env) {
  if (!(env.SIGNING_KEY?.length >= 32)) throw new Error('SIGNING_KEY is missing or too short');
  return crypto.subtle.importKey('raw', enc.encode(env.SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function seal(env, kind, data, seconds) {
  const body = b64(enc.encode(JSON.stringify({ ...data, exp: now() + seconds })));
  return `${body}.${b64(await crypto.subtle.sign('HMAC', await signingKey(env), enc.encode(`${kind}.${body}`)))}`;
}

/** The data in a signed note, or null if it's forged, changed, of another kind or too old. */
async function open(env, kind, note) {
  const [, body, sig] = /^([\w-]{1,1000})\.([\w-]{43})$/.exec(note ?? '') ?? [];
  if (!body || !(await crypto.subtle.verify('HMAC', await signingKey(env), unb64(sig), enc.encode(`${kind}.${body}`)))) return null;
  const data = JSON.parse(new TextDecoder().decode(unb64(body)));
  return data.exp > now() ? data : null;
}

// ---------------------------------------------------------------------------
const json = (status, data, headers = {}) => new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const problem = (status, error) => json(status, { error });
const redirect = (to, cookie) => new Response(null, { status: 302, headers: { Location: to, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;

/** The addresses the game is served from: the only places a sign-in may return to. */
const gameUrls = (env) => env.GAME_URLS.split(/\s+/).filter(Boolean);
const gameOrigins = (env) => gameUrls(env).map((u) => new URL(u).origin);

/** Who to count a request against: the address, or for IPv6 the /64 block, which is one household. */
function addressOf(req) {
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map((half) => half.split(':').filter(Boolean));
  const all = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return all.slice(0, 4).join(':');
}
const allowed = async (limiter, key) => (await limiter.limit({ key })).success;

/** The body as text, or null once it's over the limit. */
async function smallBody(req) {
  if (!req.body) return '';
  const reader = req.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
}

/** The total for {points: {game id: 0 to 100}} with exactly the six games, or null for anything else. */
function totalOf(text) {
  let points;
  try { points = JSON.parse(text)?.points; } catch { return null; }
  if (typeof points !== 'object' || points === null || Array.isArray(points)) return null;
  if (Object.keys(points).length !== GAME_IDS.length) return null;
  let total = 0;
  for (const id of GAME_IDS) {
    const p = Object.hasOwn(points, id) ? points[id] : null;
    if (!Number.isInteger(p) || p < 0 || p > PER_GAME) return null;
    total += p;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Signing in. `state` and the PKCE verifier are tied to this browser by a
// signed cookie. `n` is the game's own random value, handed back so the game
// knows it was the one that asked.
async function signIn(req, env, url) {
  const to = url.searchParams.get('to'), n = url.searchParams.get('n');
  if (!gameUrls(env).includes(to) || !NONCE.test(n ?? '')) return problem(400, 'bad request');
  const state = random(), verifier = random();
  const challenge = b64(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const github = new URL('/login/oauth/authorize', env.GITHUB_URL ?? 'https://github.com');
  github.search = new URLSearchParams({ // no `scope`: only what's public on your profile
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: `${url.origin}/callback`,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return redirect(github.href, cookie(await seal(env, 'signin', { state, verifier, n, to }, SIGN_IN_SECONDS), SIGN_IN_SECONDS));
}

async function callback(req, env, url) {
  const saved = await open(env, 'signin', new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(req.headers.get('Cookie') ?? '')?.[1]);
  const done = cookie('', 0); // good for one try
  const to = saved && gameUrls(env).includes(saved.to) ? saved.to : gameUrls(env)[0];
  const failed = redirect(`${to}#signin=failed`, done);
  const code = url.searchParams.get('code');
  if (!saved || !code || url.searchParams.get('state') !== saved.state) return failed;
  const player = await whoIs(env, { code, code_verifier: saved.verifier, redirect_uri: `${url.origin}/callback` }).catch(() => null); // GitHub is down
  if (!player) return failed;
  // after the #, so it's in no server's logs; the game takes it out of the address at once
  return redirect(`${to}#signin=${saved.n}.${await seal(env, 'session', player, SESSION_SECONDS)}`, done);
}

/** Swap GitHub's code for a token, ask once who it belongs to, and forget the token. */
async function whoIs(env, grant) {
  const ask = (url, init) => fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  const res = await ask(new URL('/login/oauth/access_token', env.GITHUB_URL ?? 'https://github.com'), {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...grant }),
  });
  const token = res.ok ? (await res.json()).access_token : null;
  if (typeof token !== 'string' || !token) return null;
  const me = await ask(new URL('/user', env.GITHUB_API_URL ?? 'https://api.github.com'), {
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'leaderboard-sign-in' },
  });
  const { id, login } = me.ok ? await me.json() : {};
  return Number.isSafeInteger(id) && id > 0 && typeof login === 'string' && GITHUB_NAME.test(login) ? { id, name: login } : null;
}

// ---------------------------------------------------------------------------
let top = null; // {at, rows}: the last list read, kept in this copy of the worker

async function topList(req, env) {
  if (!top || now() - top.at >= TOP_SECONDS) {
    const { results } = await env.DB.prepare('SELECT name, points FROM players ORDER BY points DESC, time LIMIT ?1').bind(TOP).all();
    top = { at: now(), rows: results };
  }
  return json(200, { top: top.rows }, { 'Cache-Control': `public, max-age=${TOP_SECONDS}` });
}

/**
 * Who is asking to change something. Only the Authorization header counts,
 * never a cookie, so another site can't make your browser do it.
 */
async function player(req, env) {
  if (!gameOrigins(env).includes(req.headers.get('Origin'))) return { stop: problem(403, 'wrong site') };
  const me = await open(env, 'session', /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1]);
  if (!me) return { stop: problem(401, 'signed out') };
  if (!(await allowed(env.STRICT, `player ${me.id}`))) return { stop: problem(429, 'slow down') };
  return { me };
}

async function savePoints(req, env) {
  const { me, stop } = await player(req, env);
  if (stop) return stop;
  if (!/^application\/json\b/i.test(req.headers.get('Content-Type') ?? '')) return problem(415, 'send JSON');
  const text = await smallBody(req);
  if (text === null) return problem(413, 'too big');
  const total = totalOf(text);
  if (total === null) return problem(400, 'bad points');
  // one row per account; it only ever goes up, and nothing is written if nothing changed
  await env.DB.prepare(`INSERT INTO players (id, name, points, time) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, points = max(players.points, excluded.points),
      time = CASE WHEN excluded.points > players.points THEN excluded.time ELSE players.time END
    WHERE excluded.points > players.points OR excluded.name <> players.name`).bind(me.id, me.name, total, now()).run();
  top = null;
  return json(204, null);
}

async function removeMe(req, env) {
  const { me, stop } = await player(req, env);
  if (stop) return stop;
  await env.DB.prepare('DELETE FROM players WHERE id = ?1').bind(me.id).run();
  top = null;
  return json(204, null);
}

// ---------------------------------------------------------------------------
const ROUTES = {
  'GET /sign-in': signIn,
  'GET /callback': callback,
  'GET /top': topList,
  'POST /points': savePoints,
  'DELETE /me': removeMe,
};

async function handle(req, env, url) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 }); // the CORS headers say the rest
  const route = Object.hasOwn(ROUTES, `${req.method} ${url.pathname}`) ? ROUTES[`${req.method} ${url.pathname}`] : null;
  if (!route) return problem(404, 'not found');
  const from = addressOf(req);
  // each callback makes GitHub do some work for us, so it gets the lower limit
  if (!(await allowed(env.LOOSE, from)) || (route === callback && !(await allowed(env.STRICT, `address ${from}`)))) return problem(429, 'slow down');
  return route(req, env, url);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    let res;
    try {
      res = await handle(req, env, url);
    } catch (e) {
      console.error(url.pathname, e?.name); // no message and no query: they could hold a code or a token
      res = problem(500, 'server error');
    }
    for (const [k, v] of Object.entries(SAFE_HEADERS)) res.headers.set(k, v);
    res.headers.set('Vary', 'Origin');
    const origin = req.headers.get('Origin');
    if (origin && gameOrigins(env).includes(origin)) {
      res.headers.set('Access-Control-Allow-Origin', origin);
      if (req.method === 'OPTIONS') {
        res.headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE');
        res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.headers.set('Access-Control-Max-Age', '86400');
      }
    }
    return res;
  },
};
