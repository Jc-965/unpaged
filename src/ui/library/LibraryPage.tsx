import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { BookRecord, ProgressRecord } from '../../types.ts';
import { buildReaderUrl } from '../../location/location.ts';
import { importEpub, listBooks, listProgress, QuotaError, removeBook } from '../../store/library.ts';
import { navigate } from '../router.ts';
import { BookCard } from './BookCard.tsx';
import { guestBookCount, moveGuestLibrary } from '../../store/guest.ts';
import { syncLatest, syncLibrary, syncProgress, useSyncStatus } from '../../sync/sync.ts';
import { AccountMenu, SyncLine } from './AccountMenu.tsx';

const SAMPLE_URL = '/sample/the-time-machine.epub';

interface Notice {
  kind: 'info' | 'error';
  text: string;
  /** Book to open from the notice, for duplicate imports. */
  openId?: string;
}

export function LibraryPage() {
  const [books, setBooks] = useState<BookRecord[]>([]);
  const [progress, setProgress] = useState<Map<string, ProgressRecord>>(new Map());
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const sync = useSyncStatus();
  const uploading = sync.state === 'on' ? sync.uploading : undefined;
  const [guestBooks, setGuestBooks] = useState(0);
  const [moving, setMoving] = useState(false);

  const refresh = useCallback(async () => {
    const [b, p, g] = await Promise.all([listBooks(), listProgress(), guestBookCount()]);
    setBooks(b);
    setProgress(p);
    setGuestBooks(g);
    setLoading(false);
  }, []);

  // An upload that starts or ends also changes what the cards show.
  useEffect(() => {
    void refresh();
  }, [refresh, uploading]);

  // Coming back to the tab: progress made on another device shows on the cards.
  useEffect(() => {
    if (sync.state !== 'on') return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      syncProgress().then(() => refresh()).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [sync.state, refresh]);

  // Once the user is known to be signed in, exchange books and progress with the account.
  useEffect(() => {
    if (sync.state !== 'on') return;
    let cancelled = false;
    syncLibrary().then(() => {
      if (!cancelled) void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [sync.state, refresh]);

  const importFiles = useCallback(
    async (files: FileList | File[]) => {
      const epubs = Array.from(files).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
      if (epubs.length === 0) {
        setNotice({ kind: 'error', text: 'Only .epub files can be imported.' });
        return;
      }
      for (const file of epubs) {
        setImporting(file.name);
        try {
          const result = await importEpub(file);
          if (result.duplicate) {
            setNotice({ kind: 'info', text: `"${result.book.title}" is already in your library.`, openId: result.book.id });
          } else {
            setNotice({ kind: 'info', text: `Imported "${result.book.title}".` });
          }
        } catch (err) {
          const text = err instanceof QuotaError ? err.message : `Couldn’t import ${file.name}: ${err instanceof Error ? err.message : String(err)}`;
          setNotice({ kind: 'error', text });
        }
      }
      setImporting(null);
      await refresh();
    },
    [refresh],
  );

  /** Imports the book that comes with the app and opens it, for visitors who have no EPUB file at hand. */
  const openSample = async () => {
    setImporting('The Time Machine');
    try {
      const res = await fetch(SAMPLE_URL);
      if (!res.ok) throw new Error(`The server returned HTTP ${res.status}`);
      const { book } = await importEpub(await res.blob());
      navigate(buildReaderUrl(book.id));
    } catch (err) {
      const text = err instanceof QuotaError ? err.message : 'Couldn’t load the sample book. Check your connection and try again.';
      setNotice({ kind: 'error', text });
      setImporting(null);
    }
  };

  const addGuestBooks = async () => {
    setMoving(true);
    try {
      await moveGuestLibrary();
      await refresh();
      await syncLatest();
    } catch (err) {
      setNotice({ kind: 'error', text: `Couldn’t add all of your books: ${err instanceof Error ? err.message : String(err)}` });
    }
    setMoving(false);
    await refresh();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (e.dataTransfer?.files?.length) void importFiles(e.dataTransfer.files);
  };
  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onRemove = async (book: BookRecord) => {
    if (!window.confirm(`Remove "${book.title}" from your library? Reading progress and bookmarks for it are deleted too.`)) return;
    await removeBook(book.id);
    await refresh();
  };

  return (
    <div
      className="min-h-screen"
      onDrop={onDrop}
      onDragOver={(e) => e.preventDefault()}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
    >
      <header className="mx-auto flex max-w-6xl flex-col gap-4 px-5 pt-10 pb-6 sm:flex-row sm:items-end sm:justify-between sm:px-6 sm:pt-12">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Library</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm" style={{ color: 'var(--muted)' }}>
            <span>{books.length === 0 ? 'No books yet.' : `${books.length} ${books.length === 1 ? 'book' : 'books'}`}</span>
            <SyncLine status={sync} />
          </p>
        </div>
        <div className="flex items-center justify-between gap-3">
          <input
            ref={inputRef}
            type="file"
            accept=".epub,application/epub+zip"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void importFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={importing !== null}
            className="rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap text-white disabled:opacity-60"
            style={{ background: 'var(--accent)' }}
          >
            {importing ? `Importing ${importing}…` : 'Import EPUB'}
          </button>
          <AccountMenu status={sync} />
        </div>
      </header>

      {sync.state === 'on' && (guestBooks > 0 || moving) && (
        <div className="mx-auto max-w-6xl px-5 pb-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-2 text-sm" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <span>
              {moving
                ? 'Adding your books to your account…'
                : `You imported ${guestBooks} ${guestBooks === 1 ? 'book' : 'books'} in this browser before signing in.`}
            </span>
            {!moving && (
              <button type="button" className="font-medium hover:underline" style={{ color: 'var(--accent)' }} onClick={() => void addGuestBooks()}>
                Add to my account
              </button>
            )}
          </div>
        </div>
      )}

      {notice && (
        <div className="mx-auto max-w-6xl px-6">
          <div
            role="status"
            className="flex items-center justify-between rounded-md border px-4 py-2 text-sm"
            style={{ borderColor: notice.kind === 'error' ? '#dc2626' : 'var(--border)', background: 'var(--surface)' }}
          >
            <span>{notice.text}</span>
            <span className="ml-4 flex items-center gap-3">
              {notice.openId && (
                <button type="button" className="font-medium hover:underline" style={{ color: 'var(--accent)' }} onClick={() => navigate(buildReaderUrl(notice.openId!))}>
                  Continue reading
                </button>
              )}
              <button type="button" className="opacity-70 hover:opacity-100" onClick={() => setNotice(null)} aria-label="Dismiss">
                ×
              </button>
            </span>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-5 py-6 sm:px-6">
        {loading ? null : books.length === 0 ? (
          <div className="text-center">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-24 text-center"
              style={{ borderColor: dragging ? 'var(--accent)' : 'var(--border)' }}
            >
              <span className="text-lg font-medium">Drop an EPUB file here</span>
              <span className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
                Or choose a file. {sync.state === 'on' ? 'Books are saved in this browser and uploaded to your account.' : 'Books are stored locally in your browser.'}
              </span>
            </button>
            <p className="mt-8 text-sm" style={{ color: 'var(--muted)' }}>
              Don&rsquo;t have an EPUB? Start with <cite>The Time Machine</cite> by H. G. Wells.
            </p>
            <button
              type="button"
              onClick={() => void openSample()}
              disabled={importing !== null}
              className="mt-3 rounded-md border px-4 py-2 text-sm font-medium disabled:opacity-60"
              style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
            >
              Try a sample book
            </button>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-6 md:grid-cols-4 lg:grid-cols-5">
            {books.map((book) => (
              <li key={book.id}>
                <BookCard
                  book={book}
                  progress={progress.get(book.id)}
                  note={sync.state !== 'on' || book.synced ? undefined : uploading === book.id ? 'Uploading…' : 'Only on this device'}
                  onOpen={() => navigate(buildReaderUrl(book.id))}
                  onRemove={() => void onRemove(book)}
                />
              </li>
            ))}
          </ul>
        )}
      </main>

      {dragging && books.length > 0 && (
        <div
          className="pointer-events-none fixed inset-0 flex items-center justify-center text-xl font-medium"
          style={{ background: 'color-mix(in srgb, var(--bg) 80%, transparent)', border: '3px dashed var(--accent)' }}
        >
          Drop to import
        </div>
      )}
    </div>
  );
}
