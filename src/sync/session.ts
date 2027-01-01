import type { GoTrueClient, Session } from '@supabase/auth-js';
import { account } from '../store/account.ts';

/**
 * The Supabase session in this browser. The client is loaded only when the site offers sign-in, so
 * a local-only copy never downloads it.
 */

export interface SignedInUser {
  id: string;
  email: string;
}

const STORAGE_KEY = 'unpaged.session';

let client: GoTrueClient | undefined;
let session: Session | null = null;

/**
 * Starts the client and returns the signed-in user, if any. When the page was opened by the redirect
 * back from Google, this also completes the sign-in, and `error` says why it failed.
 */
export async function openSession(supabaseUrl: string, publishableKey: string): Promise<{ user?: SignedInUser; error?: string }> {
  const { GoTrueClient, isAuthRetryableFetchError } = await import('@supabase/auth-js');
  client = new GoTrueClient({
    url: `${supabaseUrl}/auth/v1`,
    headers: { apikey: publishableKey },
    storageKey: STORAGE_KEY,
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  });
  client.onAuthStateChange((_event, next) => {
    session = next;
  });
  const { error } = await client.initialize();
  const current = await client.getSession();
  // Without this, an unreachable server would look like a session that has ended.
  if (current.error && isAuthRetryableFetchError(current.error)) throw current.error;
  session = current.data.session;
  if (session) return { user: { id: session.user.id, email: session.user.email ?? '' } };
  return error ? { error: error.message } : {};
}

/**
 * The access token for the account on screen, or undefined when its session has ended. Tabs share
 * one session, so after someone else signs in elsewhere the token would belong to another account. A
 * valid token is returned without asking the client, so that a request made while the page closes is
 * sent in time.
 */
export async function accessToken(): Promise<string | undefined> {
  if (session && session.user.id !== account) return undefined;
  if (session && (session.expires_at ?? 0) * 1000 - Date.now() > 30_000) return session.access_token;
  if (!client) return undefined;
  const { data, error } = await client.getSession();
  if (error) throw error;
  session = data.session;
  return session?.user.id === account ? session?.access_token : undefined;
}

/** Leaves the page for Google's sign-in. */
export async function signInWithGoogle(): Promise<void> {
  const result = await client?.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/` } });
  if (result?.error) throw result.error;
}

/** Ends the session in this browser. Other devices stay signed in. */
export async function endSession(): Promise<void> {
  await client?.signOut({ scope: 'local' });
  // The client keeps the session when it cannot reach the server, so it is removed here as well.
  localStorage.removeItem(STORAGE_KEY);
  session = null;
}
