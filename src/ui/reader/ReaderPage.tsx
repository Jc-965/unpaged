import { useEffect, useRef, useState } from 'react';
import type { BookRecord, BookStructure, NavTarget, ProgressRecord } from '../../types.ts';
import { BookSession } from '../../epub/book-session.ts';
import { buildReaderUrl, targetFromParams } from '../../location/location.ts';
import { Reader, type ReaderHandle } from '../../reader/Reader.tsx';
import { account } from '../../store/account.ts';
import { getBook, getBookFile, getBookStructure } from '../../store/library.ts';
import { db } from '../../store/db.ts';
import { loadProgress } from '../../store/progress.ts';
import { flushSettings, setSettingsBook } from '../../store/settings.ts';
import { navigate } from '../router.ts';
import { ensureBookFile, probeSync, pullProgress, pushProgress, syncBookmarks, syncOn } from '../../sync/sync.ts';
import { MissingBook } from './MissingBook.tsx';
import { ReaderChrome } from './ReaderChrome.tsx';

type State =
  | { kind: 'loading'; message?: string }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; book: BookRecord; structure: BookStructure; session: BookSession; progress: ProgressRecord | undefined };

interface Props {
  bookId: string;
  search: string;
}

/** The linked passage of a page that is reloaded before the reader has moved on from it. */
function linkFromHistory(): NavTarget | undefined {
  const state = history.state as (Partial<NavTarget> & { link?: boolean }) | null;
  return state?.link && typeof state.spine === 'number' ? { spine: state.spine, offset: state.offset ?? 0 } : undefined;
}

/** Opens a book and hosts the reader and its chrome. Remounts when the book id changes. */
export function ReaderPage({ bookId, search }: Props) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  // Bumped when the missing-book prompt imports this very book, so the load runs again for the same id.
  const [attempt, setAttempt] = useState(0);
  const readerRef = useRef<ReaderHandle>(null);
  // A link decides the opening position. Later URL changes are handled by the Reader.
  const linked = useRef(targetFromParams(search) ?? linkFromHistory());

  useEffect(() => {
    let cancelled = false;
    let session: BookSession | undefined;
    setState({ kind: 'loading' });
    (async () => {
      try {
        const book = await getBook(bookId);
        if (cancelled) return;
        if (!book) {
          setState({ kind: 'missing' });
          return;
        }
        // A page opened directly at a book must know about sync first, or it would start from an older
        // position than another device saved. A slow network delays the book for two seconds at most.
        if (account) await Promise.race([probeSync(), new Promise((resolve) => setTimeout(resolve, 2000))]);
        const structure = await getBookStructure(bookId);
        let data = await getBookFile(bookId);
        if (!data && account) {
          // The book was imported on another device. Fetch its file once and keep it.
          setState({ kind: 'loading', message: 'Downloading this book from your account…' });
          data = await ensureBookFile(bookId);
        }
        if (cancelled) return;
        if (structure && !data && account) {
          setState({ kind: 'error', message: 'This book is not on this device yet. Check that you are online and signed in, then open it again.' });
          return;
        }
        if (!structure || !data) {
          setState({ kind: 'error', message: 'The stored book is incomplete. Remove it from the library and import it again.' });
          return;
        }
        let progress = await loadProgress(bookId);
        if (syncOn()) {
          const [remote] = await Promise.all([pullProgress(bookId), syncBookmarks(bookId)]);
          if (remote && (!progress || remote.updatedAt > progress.updatedAt)) {
            progress = remote;
            await db.progress.put(remote);
          } else if (progress && !progress.sent) {
            // Leaving the library can interrupt the sync that sends this position. Without it, another
            // device would start at the beginning until the reader scrolls here.
            pushProgress(progress, true);
          }
        }
        if (cancelled) return;
        await setSettingsBook(bookId);
        session = await BookSession.open(bookId, structure, data, (spine, fragment) => buildReaderUrl(bookId, fragment ? { spine, fragment } : { spine }));
        if (cancelled) {
          session.close();
          return;
        }
        setState({ kind: 'ready', book, structure, session, progress });
      } catch (err) {
        if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
      session?.close();
      void flushSettings();
      void setSettingsBook(undefined);
    };
  }, [bookId, attempt]);

  if (state.kind === 'loading') {
    return (
      <div className="min-h-screen">
        {state.message && (
          <p className="mx-auto max-w-xl px-6 py-24 text-sm" style={{ color: 'var(--muted)' }}>
            {state.message}
          </p>
        )}
      </div>
    );
  }
  if (state.kind === 'missing') {
    return <MissingBook bookId={bookId} requested={linked.current} onImported={() => setAttempt((a) => a + 1)} />;
  }
  if (state.kind === 'error') {
    return (
      <div className="mx-auto max-w-xl px-6 py-24">
        <h1 className="text-xl font-semibold">Could not open this book</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
          {state.message}
        </p>
        <button type="button" className="mt-6 rounded-md border px-4 py-2 text-sm" style={{ borderColor: 'var(--border)' }} onClick={() => navigate('/')}>
          Back to library
        </button>
      </div>
    );
  }

  const { book, structure, session, progress } = state;
  const initialTarget: NavTarget | undefined = linked.current ?? (progress ? { spine: progress.spine, offset: progress.offset } : undefined);
  const initialSnippet = linked.current ? undefined : progress?.snippet;

  return (
    <>
      <Reader ref={readerRef} book={book} structure={structure} session={session} initialTarget={initialTarget} initialSnippet={initialSnippet} openedFromLink={linked.current !== undefined} />
      <ReaderChrome book={book} structure={structure} session={session} readerRef={readerRef} openedAt={progress?.updatedAt ?? 0} />
    </>
  );
}
