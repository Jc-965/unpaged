import { useEffect, useMemo } from 'react';
import type { BookRecord, ProgressRecord } from '../../types.ts';

interface Props {
  book: BookRecord;
  progress: ProgressRecord | undefined;
  /** Sync state worth mentioning, such as a book that is not in the account yet. */
  note?: string | undefined;
  onOpen: () => void;
  onRemove: () => void;
}

/** "today", "yesterday", "N days ago", or a short date, for the last-read line. */
export function describeLastRead(updatedAt: number, now = Date.now()): string {
  const days = Math.floor((now - updatedAt) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function BookCard({ book, progress, note, onOpen, onRemove }: Props) {
  const coverUrl = useMemo(() => (book.cover ? URL.createObjectURL(new Blob([book.cover.data], { type: book.cover.type })) : undefined), [book.cover]);
  useEffect(() => () => {
    if (coverUrl) URL.revokeObjectURL(coverUrl);
  }, [coverUrl]);

  const percent = progress ? Math.round(progress.percent) : 0;
  const started = progress !== undefined;

  return (
    <div className="group flex flex-col">
      <button
        type="button"
        onClick={onOpen}
        className="relative aspect-[3/4] w-full overflow-hidden rounded-md shadow-sm transition-shadow hover:shadow-lg focus:outline-none focus-visible:ring-2"
        style={{ background: 'var(--surface)' }}
        aria-label={`Open ${book.title}`}
      >
        {coverUrl ? (
          <img src={coverUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-start justify-end p-4 text-left">
            <span className="line-clamp-4 text-lg font-semibold leading-tight">{book.title}</span>
            <span className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>
              {book.author}
            </span>
          </div>
        )}
        {started && (
          <div className="absolute inset-x-0 bottom-0 h-1" style={{ background: 'color-mix(in srgb, var(--fg) 15%, transparent)' }}>
            <div className="h-full" style={{ width: `${percent}%`, background: 'var(--accent)' }} />
          </div>
        )}
      </button>
      <div className="mt-3 min-w-0">
        <div className="truncate text-sm font-medium" title={book.title}>
          {book.title}
        </div>
        <div className="truncate text-xs" style={{ color: 'var(--muted)' }}>
          {book.author || 'Unknown author'}
        </div>
        <div className="mt-1 truncate text-xs" style={{ color: 'var(--muted)' }} title={progress?.chapterTitle}>
          {started
            ? `${percent}% · ${progress.chapterTitle ?? `Section ${progress.spine + 1}`} · ${describeLastRead(progress.updatedAt)}`
            : `${book.spineCount} sections · not started`}
        </div>
        {note && (
          <div className="mt-1 text-xs" style={{ color: 'var(--accent)' }}>
            {note}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white"
          style={{ background: 'var(--accent)' }}
        >
          {started ? 'Continue reading' : 'Start reading'}
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="card-remove rounded px-2 py-1 text-xs opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100 focus:opacity-100"
          aria-label={`Remove ${book.title}`}
        >
          Remove
        </button>
      </div>
    </div>
  );
}
