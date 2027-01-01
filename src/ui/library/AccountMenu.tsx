import { useEffect, useRef, useState, type ReactNode } from 'react';
import { signInWithGoogle } from '../../sync/session.ts';
import { deleteAccount, finishSync, signOut, type SyncStatus, type UnsyncedWork } from '../../sync/sync.ts';

const BUTTON = 'rounded-md border px-4 py-2 text-sm font-medium whitespace-nowrap hover:opacity-80 disabled:opacity-60';

/** Names the first book and counts the others: "Emma" and 2 more. */
function nameBooks([first, ...others]: string[]): string {
  return others.length > 0 ? `"${first}" and ${others.length} more` : `"${first}"`;
}

/** The question before signing out, or undefined when nothing would be lost. */
export function signOutWarning({ books, changes }: UnsyncedWork): string | undefined {
  const lines = [];
  if (books.length > 0) lines.push(`Only on this device: ${nameBooks(books)}.`);
  if (changes.length > 0) lines.push(`Progress or bookmarks that have not synced: ${nameBooks(changes)}.`);
  if (lines.length === 0) return undefined;
  return [...lines, 'Signing out deletes them from this browser. Sign out anyway?'].join('\n');
}

/** One line under the page title that says where the library is stored. */
export function SyncLine({ status }: { status: SyncStatus }) {
  switch (status.state) {
    case 'on':
      return (
        <Dot color={status.lastError ? '#d97706' : '#16a34a'} title={status.lastError}>
          {status.lastError ? `Last sync failed: ${status.lastError}` : `Synced as ${status.email}`}
        </Dot>
      );
    case 'paused':
      return <Dot color="#d97706">Sync paused. Sign in to resume.</Dot>;
    case 'error':
      return (
        <Dot color="#dc2626" title={status.message}>
          Sync unavailable
        </Dot>
      );
    case 'available':
    case 'off':
      return <span>Saved in this browser</span>;
    default:
      return null;
  }
}

function Dot({ color, title, children }: { color: string; title?: string | undefined; children: ReactNode }) {
  return (
    <span title={title}>
      <span aria-hidden="true" style={{ color }}>
        ●
      </span>{' '}
      {children}
    </span>
  );
}

/** Sign-in and account controls. Renders nothing on a site without sync. */
export function AccountMenu({ status }: { status: SyncStatus }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (status.state !== 'available' && status.state !== 'on' && status.state !== 'paused') return null;

  /** Runs an account action once at a time and shows why it failed. */
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const onSignOut = () =>
    run(async () => {
      const warning = signOutWarning(await finishSync());
      if (!warning || window.confirm(warning)) await signOut();
    });

  const onDelete = async () => {
    if (!window.confirm('Delete your account? Your books, progress, and bookmarks are deleted from the server and from this browser. This cannot be undone.')) return;
    await run(deleteAccount);
  };

  const signedIn = status.state === 'on';
  return (
    <div ref={ref} className="relative">
      <button type="button" className={BUTTON} style={{ borderColor: 'var(--border)' }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {signedIn ? 'Account' : 'Sign in'}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={signedIn ? 'Account' : 'Sign in'}
          className="absolute right-0 z-20 mt-2 flex w-72 flex-col gap-3 rounded-lg border p-4 text-sm shadow-lg"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          {signedIn ? (
            <>
              <p className="truncate font-medium" title={status.email}>
                {status.email}
              </p>
              <StorageUse used={status.usedBytes} limit={status.limitBytes} />
              <button type="button" className={BUTTON} style={{ borderColor: 'var(--border)' }} disabled={busy} onClick={() => void onSignOut()}>
                Sign out
              </button>
              <button type="button" className="self-start text-xs underline opacity-70 hover:opacity-100" disabled={busy} onClick={() => void onDelete()}>
                Delete account
              </button>
            </>
          ) : (
            <>
              <p>
                {status.state === 'paused'
                  ? 'Your session has ended. Sign in again to resume syncing.'
                  : 'Sign in to sync your books, reading progress, and bookmarks across devices. EPUB files in your account are stored online and are not visible to other users.'}
              </p>
              <button
                type="button"
                className="rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                style={{ background: 'var(--accent)' }}
                disabled={busy}
                onClick={() => void run(signInWithGoogle)}
              >
                Continue with Google
              </button>
              {status.state === 'paused' && (
                <button type="button" className={BUTTON} style={{ borderColor: 'var(--border)' }} disabled={busy} onClick={() => void onSignOut()}>
                  Sign out
                </button>
              )}
              {status.state === 'available' && status.problem && !problem && <Problem text={`Couldn’t complete sign-in: ${status.problem}`} />}
            </>
          )}
          {problem && <Problem text={problem} />}
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            {!signedIn && 'By signing in, you accept the '}
            <a href="/terms" className="underline">
              {signedIn ? 'Terms' : 'terms'}
            </a>
            {signedIn ? ' · ' : ' and the '}
            <a href="/privacy" className="underline">
              {signedIn ? 'Privacy' : 'privacy policy'}
            </a>
            {!signedIn && '.'}
          </p>
        </div>
      )}
    </div>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="text-xs" style={{ color: '#dc2626' }}>
      {text}
    </p>
  );
}

function StorageUse({ used, limit }: { used: number; limit: number }) {
  if (limit === 0) return null;
  const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
  return (
    <div>
      <div className="h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--fg) 12%, transparent)' }}>
        <div className="h-full" style={{ width: `${Math.min(100, (used / limit) * 100)}%`, background: 'var(--accent)' }} />
      </div>
      <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
        {mb(used)} of {mb(limit)} MB used
      </p>
    </div>
  );
}
