// TEST-ONLY local stand-in for Supabase Auth (GoTrue) + the /rest/v1 gateway.
// Never deploy. Used with a throwaway PostgreSQL database and a local PostgREST
// so the app's live mode can be tested end to end without Docker and without
// touching any Supabase project.
//
//   JWT_SECRET=... node supabase/tests/e2e/auth-stub.mjs
//
// Listens on 127.0.0.1:54321 (VITE_SUPABASE_URL in .env.e2e):
//   /auth/v1/token?grant_type=password|refresh_token, /auth/v1/user, /auth/v1/logout
//   /rest/v1/*  → proxied to PostgREST on 127.0.0.1:38330
//   /__e2e/expire-sessions  → every later API call gets 401 "JWT expired" and
//                             refresh tokens stop working (session-expiry test)
//   /__e2e/reset            → back to normal
import http from 'node:http';
import crypto from 'node:crypto';

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32) throw new Error('JWT_SECRET (32+ chars) is required');
const PORT = 54321;
const POSTGREST = { host: '127.0.0.1', port: 38330 };
const PASSWORD = 'e2e-test-password';

// Test users seeded by seed.sql. Owners/admins have a verified TOTP factor and get
// aal2 tokens, as after a completed MFA challenge.
const USERS = {
  'owner.a@example.com':    { id: '00000000-0000-0000-0000-00000000000a', mfa: true },
  'admin.d@example.com':    { id: '00000000-0000-0000-0000-00000000000d', mfa: true },
  'analyst.n@example.com':  { id: '00000000-0000-0000-0000-00000000000e', mfa: false },
  'reviewer.r@example.com': { id: '00000000-0000-0000-0000-00000000000c', mfa: false },
  'viewer.v@example.com':   { id: '00000000-0000-0000-0000-00000000000f', mfa: false },
  'owner.b@example.com':    { id: '00000000-0000-0000-0000-00000000000b', mfa: true },
  'switcher.x@example.com': { id: '00000000-0000-0000-0000-000000000044', mfa: true },
};

let expired = false;
const refreshTokens = new Map(); // token -> email

const b64url = (buf) => Buffer.from(buf).toString('base64url');
function sign(payload) {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
function verify(token) {
  const [h, b, s] = String(token || '').split('.');
  if (!s) return null;
  const expect = crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url');
  if (s.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expect))) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url').toString());
  return p.exp * 1000 > Date.now() ? p : null;
}

function userObject(email) {
  const u = USERS[email];
  const now = new Date().toISOString();
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email, email_confirmed_at: now,
    confirmed_at: now, last_sign_in_at: now, app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {}, identities: [], created_at: now, updated_at: now,
    factors: u.mfa
      ? [{ id: `f-${u.id.slice(-4)}`, friendly_name: 'Authenticator app', factor_type: 'totp', status: 'verified', created_at: now, updated_at: now }]
      : [],
  };
}

function session(email) {
  const u = USERS[email];
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 3600;
  const aal = u.mfa ? 'aal2' : 'aal1';
  const access = sign({
    sub: u.id, aud: 'authenticated', role: 'authenticated', email, iat, exp, aal,
    amr: u.mfa ? [{ method: 'password', timestamp: iat }, { method: 'totp', timestamp: iat }] : [{ method: 'password', timestamp: iat }],
    session_id: crypto.randomUUID(),
  });
  const refresh = crypto.randomBytes(24).toString('hex');
  refreshTokens.set(refresh, email);
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh, user: userObject(email) };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, prefer, range, x-client-info, accept-profile, content-profile, x-supabase-api-version',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'access-control-expose-headers': 'content-range, content-location, x-supabase-api-version',
};
function send(res, status, body) {
  res.writeHead(status, { ...CORS, 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
const readBody = (req) => new Promise((resolve) => {
  let data = '';
  req.on('data', (c) => (data += c));
  req.on('end', () => resolve(data));
});
const authError = (res, status, code, msg) => send(res, status, { code: status, error_code: code, msg, message: msg });

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') return send(res, 204);

  if (url.pathname === '/__e2e/expire-sessions') { expired = true; refreshTokens.clear(); return send(res, 200, { expired }); }
  if (url.pathname === '/__e2e/reset') { expired = false; return send(res, 200, { expired }); }

  if (url.pathname === '/auth/v1/token') {
    const body = JSON.parse((await readBody(req)) || '{}');
    if (url.searchParams.get('grant_type') === 'password') {
      if (!USERS[body.email] || body.password !== PASSWORD) return authError(res, 400, 'invalid_credentials', 'Invalid login credentials');
      return send(res, 200, session(body.email));
    }
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      const email = refreshTokens.get(body.refresh_token);
      if (!email || expired) return authError(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      refreshTokens.delete(body.refresh_token);
      return send(res, 200, session(email));
    }
    return authError(res, 400, 'unsupported_grant_type', 'unsupported grant type');
  }

  if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
    const claims = verify((req.headers.authorization || '').replace(/^Bearer /i, ''));
    if (!claims || expired) return authError(res, 401, 'bad_jwt', 'invalid JWT: token is expired');
    return send(res, 200, userObject(claims.email));
  }

  if (url.pathname === '/auth/v1/logout') return send(res, 204);

  if (url.pathname.startsWith('/rest/v1/')) {
    if (expired) return send(res, 401, { code: 'PGRST303', details: null, hint: null, message: 'JWT expired' });
    const headers = { ...req.headers, host: `${POSTGREST.host}:${POSTGREST.port}` };
    delete headers.origin;
    const upstream = http.request(
      { ...POSTGREST, method: req.method, path: url.pathname.slice('/rest/v1'.length) + url.search, headers },
      (up) => {
        const h = { ...up.headers, ...CORS };
        for (const k of Object.keys(h)) if (k.startsWith('access-control-') && !(k in CORS)) delete h[k];
        res.writeHead(up.statusCode, h);
        up.pipe(res);
      },
    );
    upstream.on('error', (e) => send(res, 502, { message: `PostgREST unreachable: ${e.message}` }));
    req.pipe(upstream);
    return;
  }

  send(res, 404, { message: `not handled by the e2e stub: ${url.pathname}` });
}).listen(PORT, '127.0.0.1', () => console.log(`e2e auth stub on http://127.0.0.1:${PORT}`));
