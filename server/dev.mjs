// Runs the leaderboard on your own machine, with a pretend GitHub to sign in
// to, and nothing to install:
//   node server/dev.mjs
//   VITE_LEADERBOARD_URL=http://localhost:8787 npm run dev
// Everything is kept in memory and gone when you stop it. The pieces are also
// what tools/test_leaderboard.mjs runs the worker with. Never used online.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Cloudflare's D1 calls that the worker uses, on Node's own SQLite. `db.sql` is the database itself. */
export function localDb() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const prepare = (text) => ({
    bind: (...values) => {
      // ?1, ?2... spelled out as plain ?s: not every Node version takes the numbers
      const order = [...text.matchAll(/\?(\d+)/g)].map((m) => values[m[1] - 1]);
      const all = () => sql.prepare(text.replace(/\?\d+/g, '?')).all(...order);
      return { all: async () => ({ results: all() }), run: async () => { all(); return { success: true }; } };
    },
  });
  return { sql, prepare };
}

/** Cloudflare's rate limiter: so many a minute for each key. `keys` is every key it was asked about. */
export function localLimiter(limit, clock = Date.now) {
  const seen = new Map(), keys = [];
  return {
    keys,
    limit: async ({ key }) => {
      const minute = Math.floor(clock() / 60000), k = `${minute} ${key}`;
      keys.push(key);
      seen.set(k, (seen.get(k) ?? 0) + 1);
      return { success: seen.get(k) <= limit };
    },
  };
}

/**
 * A pretend GitHub with the three pages a sign-in uses. As strict as the real
 * one: a code works once, for the same return address, secret and PKCE verifier.
 * `seen` lists the requests, `tokens` the tokens it gave out.
 */
export function pretendGitHub({ clientId, secret, idOf = (login) => createHash('sha256').update(login.toLowerCase()).digest().readUInt32BE(0) + 1 }) {
  const codes = new Map(), tokens = new Map(), seen = [];
  const send = (res, status, type, body, headers = {}) => { res.writeHead(status, { 'Content-Type': type, ...headers }); res.end(body); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'), q = url.searchParams;
    let body = '';
    for await (const part of req) body += part;
    seen.push({ method: req.method, path: url.pathname, query: Object.fromEntries(q), body: Object.fromEntries(new URLSearchParams(body)), headers: req.headers });
    if (url.pathname === '/login/oauth/authorize') {
      if (q.get('client_id') !== clientId) return send(res, 404, 'text/plain', 'no such app');
      const login = q.get('login');
      if (!login) {
        // the page where you'd press "Authorize"
        const keep = [...q].map(([k, v]) => `<input type="hidden" name="${k}" value="${v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">`).join('');
        return send(res, 200, 'text/html', `<!doctype html><title>Pretend GitHub</title><meta name="viewport" content="width=device-width"><h1>Pretend GitHub</h1><form>${keep}<label>Sign in as <input name="login" value="octocat" autofocus></label> <button>Authorize</button></form>`);
      }
      const code = randomBytes(10).toString('hex'), back = new URL(q.get('redirect_uri'));
      codes.set(code, { login, redirect: q.get('redirect_uri'), challenge: q.get('code_challenge') });
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state'));
      return send(res, 302, 'text/plain', '', { Location: back.href });
    }
    if (url.pathname === '/login/oauth/access_token' && req.method === 'POST') {
      const f = new URLSearchParams(body), c = codes.get(f.get('code'));
      codes.delete(f.get('code'));
      const good = c && f.get('client_id') === clientId && f.get('client_secret') === secret && f.get('redirect_uri') === c.redirect
        && createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === c.challenge;
      if (!good) return send(res, 200, 'application/json', '{"error":"bad_verification_code"}'); // GitHub says 200 here too
      const token = `gho_${randomBytes(18).toString('hex')}`;
      tokens.set(token, c.login);
      return send(res, 200, 'application/json', JSON.stringify({ access_token: token, token_type: 'bearer', scope: '' }));
    }
    if (url.pathname === '/user') {
      const login = tokens.get(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]);
      return login ? send(res, 200, 'application/json', JSON.stringify({ id: idOf(login), login, name: 'Not used', email: null })) : send(res, 401, 'application/json', '{}');
    }
    return send(res, 404, 'text/plain', 'not found');
  });
  return { server, seen, tokens };
}

/** The worker behind an ordinary web server. `address` is what Cloudflare would say the visitor's address is. */
export const serve = (worker, env) => http.createServer(async (req, res) => {
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : new ReadableStream({
    async start(out) { for await (const part of req) out.enqueue(new Uint8Array(part)); out.close(); },
  });
  const headers = new Headers(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
  if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', req.socket.remoteAddress);
  const out = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body, duplex: 'half' }), env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT ?? 8787), GAMES = process.env.GAME_URLS ?? 'http://localhost:5173/';
  const app = { clientId: 'pretend-app', secret: randomBytes(20).toString('hex') };
  const github = `http://localhost:${PORT + 1}`;
  pretendGitHub(app).server.listen(PORT + 1, 'localhost');
  const { default: worker } = await import('./worker.js');
  serve(worker, {
    DB: localDb(), LOOSE: localLimiter(60), STRICT: localLimiter(10),
    GAME_URLS: GAMES, SIGNING_KEY: randomBytes(32).toString('hex'),
    GITHUB_CLIENT_ID: app.clientId, GITHUB_CLIENT_SECRET: app.secret, GITHUB_URL: github, GITHUB_API_URL: github,
  }).listen(PORT, 'localhost', () => console.log(`Leaderboard on http://localhost:${PORT}, for the game at ${GAMES}\nPretend GitHub on ${github}`));
}
