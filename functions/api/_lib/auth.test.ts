// @vitest-environment node
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { authConfig, verifyUser, type AuthConfig } from './auth.ts';

const config: AuthConfig = { url: 'https://project.supabase.co', publishableKey: 'pk', secretKey: 'sk', contactEmail: 'help@example.com' };
const ID = '11111111-2222-3333-4444-555555555555';

const { privateKey, publicKey } = await generateKeyPair('ES256');
const otherKey = (await generateKeyPair('ES256')).privateKey;
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' }] });

interface Options {
  claims?: Record<string, unknown>;
  issuer?: string;
  audience?: string;
  expires?: string | number;
  key?: Parameters<SignJWT['sign']>[0];
}

async function request({ claims = {}, issuer = `${config.url}/auth/v1`, audience = 'authenticated', expires = '1h', key = privateKey }: Options = {}): Promise<Request> {
  const token = await new SignJWT({ role: 'authenticated', email: 'me@example.com', sub: ID, ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime(expires)
    .sign(key);
  return new Request('https://unpaged.example/api/status', { headers: { Authorization: `Bearer ${token}` } });
}

describe('verifyUser', () => {
  it('returns the user of a valid session', async () => {
    expect(await verifyUser(await request(), config, keys)).toEqual({ id: ID, email: 'me@example.com' });
  });

  it.each<[string, Options]>([
    ['another project', { issuer: 'https://other.supabase.co/auth/v1' }],
    ['another audience', { audience: 'other' }],
    ['a service role', { claims: { role: 'service_role' } }],
    ['an anonymous user', { claims: { is_anonymous: true } }],
    ['a user id with a path in it', { claims: { sub: '../someone-else' } }],
    ['a key the project does not use', { key: otherKey }],
  ])('rejects a token from %s', async (_name, options) => {
    await expect(verifyUser(await request(options), config, keys)).rejects.toMatchObject({ status: 401, message: 'Invalid session' });
  });

  it('rejects expired, missing, malformed, and unsigned tokens', async () => {
    const withToken = (token: string) => new Request('https://unpaged.example/api/status', { headers: { Authorization: `Bearer ${token}` } });
    const unsigned = `${btoa('{"alg":"none"}').replace(/=/g, '')}.${btoa(JSON.stringify({ sub: ID })).replace(/=/g, '')}.`;
    await expect(verifyUser(await request({ expires: 1 }), config, keys)).rejects.toMatchObject({ status: 401, message: 'Session expired' });
    await expect(verifyUser(new Request('https://unpaged.example/api/status'), config, keys)).rejects.toMatchObject({ status: 401, message: 'Not signed in' });
    await expect(verifyUser(withToken('a.b.c'), config, keys)).rejects.toMatchObject({ status: 401 });
    await expect(verifyUser(withToken(unsigned), config, keys)).rejects.toMatchObject({ status: 401 });
  });

  it('reports a temporary problem when the signing keys cannot be loaded', async () => {
    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(verifyUser(await request(), config, offline)).rejects.toMatchObject({ status: 503 });
    vi.stubGlobal('fetch', async () => new Response('', { status: 540 }));
    await expect(verifyUser(await request(), { ...config, url: 'https://paused.supabase.co' })).rejects.toMatchObject({ status: 503 });
    vi.unstubAllGlobals();
  });
});

describe('authConfig', () => {
  const env = { SUPABASE_URL: 'https://project.supabase.co/', SUPABASE_PUBLISHABLE_KEY: 'pk', SUPABASE_SECRET_KEY: 'sk', CONTACT_EMAIL: 'help@example.com' };

  it('needs every setting', () => {
    expect(authConfig(env)).toEqual(config);
    for (const name of Object.keys(env)) expect(() => authConfig({ ...env, [name]: ' ' })).toThrow(/not configured/);
  });
});
