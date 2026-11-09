/**
 * Verifies the Cloudflare Access JWT that the edge attaches to every request to a protected site.
 * The API fails closed: without the team domain and audience configured, every request is refused,
 * so a misconfigured Access policy cannot expose the library.
 */

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ALLOWED_EMAIL?: string;
  /** "true" allows unauthenticated local development with `wrangler pages dev`. */
  DEV_BYPASS?: string;
}

export interface Identity {
  email: string;
}

export class AccessError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AccessError';
  }
}

export interface AccessDeps {
  fetch: typeof fetch;
  now: () => number;
}

interface Jwk extends JsonWebKey {
  kid?: string;
}

const CERT_TTL_MS = 10 * 60 * 1000;
let certCache: { fetchedAt: number; keys: Map<string, CryptoKey> } | undefined;

function base64UrlDecode(s: string): Uint8Array {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlDecode(part))) as Record<string, unknown>;
  } catch {
    throw new AccessError(401, 'Malformed token');
  }
}

async function loadKeys(team: string, deps: AccessDeps, force: boolean): Promise<Map<string, CryptoKey>> {
  if (!force && certCache && deps.now() - certCache.fetchedAt < CERT_TTL_MS) return certCache.keys;
  const res = await deps.fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!res.ok) throw new AccessError(503, 'Could not load Access signing keys');
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid) continue;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    keys.set(jwk.kid, key);
  }
  certCache = { fetchedAt: deps.now(), keys };
  return keys;
}

function tokenFrom(request: Request): string | undefined {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header;
  const cookie = request.headers.get('Cookie') ?? '';
  const match = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(cookie);
  return match?.[1];
}

/** Resolves the signed-in identity or throws an AccessError with the HTTP status to return. */
export async function verifyAccess(
  request: Request,
  env: AccessEnv,
  deps: AccessDeps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() },
): Promise<Identity> {
  if (env.DEV_BYPASS === 'true') return { email: 'dev@localhost' };
  const team = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  if (!team || !aud) throw new AccessError(503, 'Sync is not configured. Set ACCESS_TEAM_DOMAIN and ACCESS_AUD on the Pages project.');

  const token = tokenFrom(request);
  if (!token) throw new AccessError(401, 'Not signed in');
  const parts = token.split('.');
  if (parts.length !== 3) throw new AccessError(401, 'Malformed token');
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h);
  const payload = decodeJson(p);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new AccessError(401, 'Unsupported token');

  let keys = await loadKeys(team, deps, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadKeys(team, deps, true);
    key = keys.get(header.kid);
  }
  if (!key) throw new AccessError(401, 'Unknown signing key');

  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64UrlDecode(s), new TextEncoder().encode(`${h}.${p}`));
  if (!valid) throw new AccessError(401, 'Invalid token signature');

  const nowSec = Math.floor(deps.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new AccessError(401, 'Session expired');
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) throw new AccessError(401, 'Token not yet valid');
  if (payload.iss !== `https://${team}.cloudflareaccess.com`) throw new AccessError(401, 'Wrong token issuer');
  const audience = Array.isArray(payload.aud) ? (payload.aud as unknown[]) : [payload.aud];
  if (!audience.includes(aud)) throw new AccessError(401, 'Wrong token audience');
  const email = typeof payload.email === 'string' ? payload.email : '';
  if (!email) throw new AccessError(401, 'Token has no email');
  const allowed = env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (allowed && email.toLowerCase() !== allowed) throw new AccessError(403, 'This account is not allowed');
  return { email };
}

/** Test hook. */
export function resetAccessCacheForTests(): void {
  certCache = undefined;
}
