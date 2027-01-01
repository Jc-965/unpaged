import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

/** Sign-in settings. The secret key is only used to delete a sign-in record with its account. */
export interface AuthEnv {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  /** Shown on the privacy and terms pages, so people can reach whoever runs the site. */
  CONTACT_EMAIL?: string;
}

export interface AuthConfig {
  url: string;
  publishableKey: string;
  secretKey: string;
  contactEmail: string;
}

export interface User {
  id: string;
  email: string;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Returns the sign-in settings. Every one is required, so a partly configured site has no sync at all. */
export function authConfig(env: AuthEnv): AuthConfig {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const secretKey = env.SUPABASE_SECRET_KEY?.trim();
  const contactEmail = env.CONTACT_EMAIL?.trim();
  if (!url || !publishableKey || !secretKey || !contactEmail) {
    throw new HttpError(503, 'Sync is not configured. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, and CONTACT_EMAIL.');
  }
  return { url, publishableKey, secretKey, contactEmail };
}

const keySets = new Map<string, JWTVerifyGetKey>();

/** The project's public signing keys. jose caches them and fetches again when it sees a new key id. */
function keysFor(url: string): JWTVerifyGetKey {
  let keys = keySets.get(url);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${url}/auth/v1/.well-known/jwks.json`));
    keySets.set(url, keys);
  }
  return keys;
}

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Resolves the signed-in user from the request's Supabase access token, or throws an HttpError. */
export async function verifyUser(request: Request, config: AuthConfig, keys: JWTVerifyGetKey = keysFor(config.url)): Promise<User> {
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) throw new HttpError(401, 'Not signed in');
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: `${config.url}/auth/v1`,
      audience: 'authenticated',
      algorithms: ['ES256', 'RS256'],
      requiredClaims: ['exp', 'sub'],
    });
    // The id becomes part of storage keys, so only the format Supabase issues is accepted.
    if (!USER_ID.test(payload.sub ?? '') || payload.role !== 'authenticated' || payload.is_anonymous === true) throw new HttpError(401, 'Invalid session');
    return { id: payload.sub!, email: typeof payload.email === 'string' ? payload.email : '' };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof errors.JWTExpired) throw new HttpError(401, 'Session expired');
    // jose reports an unreachable or failing key server with its generic error.
    const keysUnavailable = !(err instanceof errors.JOSEError) || err instanceof errors.JWKSTimeout || err.code === 'ERR_JOSE_GENERIC';
    if (keysUnavailable) throw new HttpError(503, 'Could not check the session. Try again.');
    throw new HttpError(401, 'Invalid session');
  }
}

/** Deletes the user's sign-in record in Supabase. A record that is already gone counts as deleted. */
export async function deleteSignIn(config: AuthConfig, userId: string): Promise<void> {
  const res = await fetch(`${config.url}/auth/v1/admin/users/${userId}`, {
    method: 'DELETE',
    headers: { apikey: config.secretKey, Authorization: `Bearer ${config.secretKey}` },
  });
  if (!res.ok && res.status !== 404) throw new HttpError(502, 'Your library was deleted, but the sign-in record could not be removed. Try again.');
}
