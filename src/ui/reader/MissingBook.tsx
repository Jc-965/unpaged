import { useRef, useState } from 'react';
import type { NavTarget } from '../../types.ts';
import { buildReaderUrl } from '../../location/location.ts';
import { importEpub, type ImportResult } from '../../store/library.ts';
import { navigate } from '../router.ts';

interface Props {
  bookId: string;
  requested: NavTarget | undefined;
  /** Called when the imported file is this very book, so the host page can load it. */
  onImported: () => void;
}

/**
 * Shown for a reader URL whose book is not in this browser. Importing the matching file resumes
 * the requested position. A different file (same book, regenerated) can still open at the same
 * chapter index. Nothing here writes progress.
 */
export function MissingBook({ bookId, requested, onImported }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [mismatch, setMismatch] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const result = await importEpub(file);
      if (result.book.id === bookId) {
        navigate(buildReaderUrl(bookId, requested), { replace: true });
        onImported();
        return;
      }
      setMismatch(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const where = requested ? ` at section ${requested.spine + 1}` : '';

  return (
    <div className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-xl font-semibold">This book is not in your library</h1>
      <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
        The link points to a book stored in another browser or removed from this one. Import the same EPUB file to continue reading{where}.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".epub,application/epub+zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
          e.target.value = '';
        }}
      />
      <div className="mt-6 flex gap-3">
        <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className="rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}>
          {busy ? 'Importing…' : 'Import EPUB'}
        </button>
        <button type="button" className="rounded-md border px-4 py-2 text-sm" style={{ borderColor: 'var(--border)' }} onClick={() => navigate('/')}>
          Back to library
        </button>
      </div>
      {error && (
        <p className="mt-4 text-sm" style={{ color: '#dc2626' }}>
          {error}
        </p>
      )}
      {mismatch && (
        <div className="mt-6 rounded-md border p-4 text-sm" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <p>
            "{mismatch.book.title}" was imported, but its contents differ from the book in the link, so the exact position cannot be restored.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {requested && requested.spine < mismatch.book.spineCount && (
              <button
                type="button"
                className="rounded-md px-3 py-1.5 text-white"
                style={{ background: 'var(--accent)' }}
                onClick={() => navigate(buildReaderUrl(mismatch.book.id, { spine: requested.spine }), { replace: true })}
              >
                Open at section {requested.spine + 1} anyway
              </button>
            )}
            <button type="button" className="rounded-md border px-3 py-1.5" style={{ borderColor: 'var(--border)' }} onClick={() => navigate(buildReaderUrl(mismatch.book.id), { replace: true })}>
              Open from the start
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
