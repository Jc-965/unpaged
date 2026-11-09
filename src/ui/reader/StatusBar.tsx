import type { BookRecord, BookStructure } from '../../types.ts';
import { useReaderStatus } from '../../reader/reader-status.ts';
import { useSettings } from '../../store/settings.ts';

interface Props {
  book: BookRecord;
  structure: BookStructure;
}

/** Characters per word for time estimates, tuned for English prose. */
const CHARS_PER_WORD = 5.7;

export function formatRemaining(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'done';
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min left`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m === 0 ? `${h} h left` : `${h} h ${m} min left`;
}

/**
 * Bottom strip with chapter progress, book percent, and estimated time remaining. It fades the
 * text behind it instead of floating over it, so the last visible line is never covered.
 */
export function StatusBar({ book, structure }: Props) {
  const status = useReaderStatus();
  const settings = useSettings();
  const remainingChars = book.totalChars * (1 - status.percent / 100);
  const minutes = remainingChars / CHARS_PER_WORD / Math.max(60, settings.readingSpeedWpm);
  const linearCount = structure.spine.filter((s) => s.linear).length;
  const chapterNumber = structure.spine.slice(0, status.spine + 1).filter((s) => s.linear).length;
  return (
    <div
      className="chrome-overlay reader-status fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pt-5 text-xs tabular-nums"
      style={{ color: 'var(--muted)', background: 'linear-gradient(to top, var(--bg) 45%, transparent)' }}
      aria-live="off"
    >
      <span className="truncate">
        {chapterNumber}/{linearCount} · {Math.round(status.chapterFraction * 100)}%<span className="hidden sm:inline"> of chapter</span> · {status.percent.toFixed(1)}% ·{' '}
        {formatRemaining(minutes)}
      </span>
    </div>
  );
}
