// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AccessError, resetAccessCacheForTests, verifyAccess } from './access.ts';

const TEAM = 'myteam';
const AUD = 'aud-tag';
const ISS = `https://${TEAM}.cloudflareaccess.com`;

function b64url(data: ArrayBuffer | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function makeSigner(kid: string) {
  const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid, alg: 'RS256', use: 'sig' };
  const sign = async (payload: Record<string, unknown>, headerKid = kid) => {
    const h = b64url(JSON.stringify({ alg: 'RS256', kid: headerKid, typ: 'JWT' }));
    const p = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(sig)}`;
  };
  return { jwk, sign };
}

const now = 1_800_000_000_000;
const deps = (jwks: unknown[]) => ({
  fetch: (async () => new Response(JSON.stringify({ keys: jwks }), { status: 200 })) as unknown as typeof fetch,
  now: () => now,
});
const claims = (extra: Record<string, unknown> = {}) => ({ iss: ISS, aud: [AUD], exp: now / 1000 + 600, iat: now / 1000, email: 'Me@Example.com', ...extra });
const withToken = (token: string, how: 'header' | 'cookie' = 'header') =>
  new Request('https://reader.pages.dev/api/status', { headers: how === 'header' ? { 'Cf-Access-Jwt-Assertion': token } : { Cookie: `other=1; CF_Authorization=${token}` } });

describe('verifyAccess', () => {
  beforeEach(() => resetAccessCacheForTests());
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };

  it('accepts a valid token from the header or the cookie', async () => {
    const { jwk, sign } = await makeSigner('k1');
    const token = await sign(claims());
    expect(await verifyAccess(withToken(token), env, deps([jwk]))).toEqual({ email: 'Me@Example.com' });
    expect(await verifyAccess(withToken(token, 'cookie'), env, deps([jwk]))).toEqual({ email: 'Me@Example.com' });
  });

  it('enforces the allowed email case-insensitively', async () => {
    const { jwk, sign } = await makeSigner('k1');
    const token = await sign(claims());
    expect(await verifyAccess(withToken(token), { ...env, ALLOWED_EMAIL: 'me@example.com' }, deps([jwk]))).toEqual({ email: 'Me@Example.com' });
    await expect(verifyAccess(withToken(token), { ...env, ALLOWED_EMAIL: 'other@example.com' }, deps([jwk]))).rejects.toMatchObject({ status: 403 });
  });

  it('rejects bad signatures, wrong audience or issuer, expiry, and unknown keys', async () => {
    const good = await makeSigner('k1');
    const other = await makeSigner('k1');
    const forged = await other.sign(claims());
    await expect(verifyAccess(withToken(forged), env, deps([good.jwk]))).rejects.toMatchObject({ status: 401, message: 'Invalid token signature' });
    await expect(verifyAccess(withToken(await good.sign(claims({ aud: ['nope'] }))), env, deps([good.jwk]))).rejects.toMatchObject({ message: 'Wrong token audience' });
    await expect(verifyAccess(withToken(await good.sign(claims({ iss: 'https://evil.example' }))), env, deps([good.jwk]))).rejects.toMatchObject({ message: 'Wrong token issuer' });
    await expect(verifyAccess(withToken(await good.sign(claims({ exp: now / 1000 - 1 }))), env, deps([good.jwk]))).rejects.toMatchObject({ message: 'Session expired' });
    await expect(verifyAccess(withToken(await good.sign(claims(), 'k9')), env, deps([good.jwk]))).rejects.toMatchObject({ message: 'Unknown signing key' });
    await expect(verifyAccess(withToken('a.b'), env, deps([good.jwk]))).rejects.toBeInstanceOf(AccessError);
  });

  it('fails closed without configuration, refuses anonymous requests, and allows the dev bypass', async () => {
    await expect(verifyAccess(new Request('https://x/api/status'), {})).rejects.toMatchObject({ status: 503 });
    await expect(verifyAccess(new Request('https://x/api/status'), env, deps([]))).rejects.toMatchObject({ status: 401, message: 'Not signed in' });
    expect(await verifyAccess(new Request('https://x/api/status'), { DEV_BYPASS: 'true' })).toEqual({ email: 'dev@localhost' });
  });
});
