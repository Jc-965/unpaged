// Runs the built app with the sync API on this computer: http://localhost:8788.
// A stand-in for Supabase on port 8789 signs in two made-up users with real signed tokens, and
// Wrangler keeps KV and D1 in a local folder. Nothing here contacts Supabase, Google, or Cloudflare.
// Pass --fresh to start with empty storage.
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const APP_PORT = 8788;
const AUTH_PORT = 8789;
const AUTH_URL = `http://localhost:${AUTH_PORT}`;
const SECRET = 'local-secret';
const USERS = {
  ada: { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com' },
  ben: { id: '22222222-2222-4222-8222-222222222222', email: 'ben@example.com' },
};

const { privateKey, publicKey } = await generateKeyPair('ES256');
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'local', alg: 'ES256', use: 'sig' }] };
const codes = new Map();
const refreshTokens = new Map();

async function session(user) {
  const refresh_token = randomUUID();
  refreshTokens.set(refresh_token, user);
  const access_token = await new SignJWT({ role: 'authenticated', email: user.email, session_id: randomUUID() })
    .setProtectedHeader({ alg: 'ES256', kid: 'local' })
    .setSubject(user.id)
    .setIssuer(`${AUTH_URL}/auth/v1`)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(privateKey);
  return { access_token, refresh_token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { ...user, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
}

createServer(async (req, res) => {
  const url = new URL(req.url, AUTH_URL);
  const path = url.pathname.replace('/auth/v1/', '');
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Content-Type': 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204, '');
  if (path === '.well-known/jwks.json') return send(200, jwks);

  // Stands in for Google's account chooser.
  if (path === 'authorize') {
    const user = USERS[url.searchParams.get('user')];
    if (!user) {
      const links = Object.entries(USERS).map(([name, { email }]) => `<p><a href="${url.pathname}${url.search.replace(/&/g, '&amp;')}&amp;user=${name}">${email}</a></p>`);
      return send(200, `<!doctype html><title>Choose an account</title>${links.join('')}`, { 'Content-Type': 'text/html' });
    }
    const code = randomUUID();
    codes.set(code, { user, challenge: url.searchParams.get('code_challenge') });
    const back = new URL(url.searchParams.get('redirect_to'));
    back.searchParams.set('code', code);
    return send(302, '', { Location: back.href });
  }

  let text = '';
  for await (const chunk of req) text += chunk;
  const body = text ? JSON.parse(text) : {};
  if (path === 'token' && url.searchParams.get('grant_type') === 'pkce') {
    const entry = codes.get(body.auth_code);
    codes.delete(body.auth_code);
    const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
    return entry && entry.challenge === challenge ? send(200, await session(entry.user)) : send(400, { code: 'bad_code_verifier', message: 'Invalid code' });
  }
  if (path === 'token') {
    const user = refreshTokens.get(body.refresh_token);
    return user ? send(200, await session(user)) : send(400, { code: 'refresh_token_not_found', message: 'Invalid refresh token' });
  }
  if (path === 'logout') return send(204, '');
  if (path.startsWith('admin/users/') && req.method === 'DELETE') return req.headers.apikey === SECRET ? send(200, {}) : send(401, {});
  return send(404, {});
}).listen(AUTH_PORT);

// The security policy in the build only allows Supabase, so the local copy gets this address instead.
const headers = readFileSync('dist/_headers', 'utf8');
writeFileSync('dist/_headers', headers.replace('https://*.supabase.co', AUTH_URL));

const vars = { SUPABASE_URL: AUTH_URL, SUPABASE_PUBLISHABLE_KEY: 'local-key', SUPABASE_SECRET_KEY: SECRET, CONTACT_EMAIL: 'owner@example.com' };
const args = ['wrangler', 'dev', '--port', String(APP_PORT), ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`])];
if (process.argv.includes('--fresh')) args.push('--persist-to', mkdtempSync(join(tmpdir(), 'unpaged-')));
const wrangler = spawn('npx', args, { stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
wrangler.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => wrangler.kill(signal));
