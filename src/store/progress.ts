import type { Location, ProgressRecord, SpineItem } from '../types.ts';
import { db } from './db.ts';
import { deviceName } from '../sync/device.ts';
import { pushProgress } from '../sync/sync.ts';

/**
 * Debounced progress persistence. One pending write per book. `flush` runs the pending
 * write immediately and is called on pagehide, on visibility change, and when a reader unmounts.
 */

const DEBOUNCE_MS = 500;

let pending: { record: ProgressRecord; timer: ReturnType<typeof setTimeout> } | undefined;

export interface ProgressBook {
  id: string;
  spine: Pick<SpineItem, 'chars' | 'linear' | 'title'>[];
  totalChars: number;
}

/**
 * Overall percent through the book for a location, from per-chapter character counts.
 * Non-linear items contribute nothing. `renderedLength` scales the offset when the rendered
 * chapter text differs from the import-time estimate.
 */
export function percentForLocation(book: Pick<ProgressBook, 'spine' | 'totalChars'>, loc: Location, renderedLength?: number): number {
  if (book.totalChars <= 0) return 0;
  let before = 0;
  for (let i = 0; i < loc.spine && i < book.spine.length; i++) {
    const item = book.spine[i]!;
    if (item.linear) before += item.chars;
  }
  const chapter = book.spine[loc.spine];
  let within = 0;
  if (chapter && chapter.linear) {
    const scale = renderedLength && renderedLength > 0 ? chapter.chars / renderedLength : 1;
    within = Math.min(loc.offset * scale, chapter.chars);
  }
  return Math.max(0, Math.min(100, ((before + within) / book.totalChars) * 100));
}

export interface SaveOptions {
  snippet?: string;
  renderedLength?: number;
}

export function saveProgress(book: ProgressBook, loc: Location, opts: SaveOptions = {}): void {
  const record: ProgressRecord = {
    bookId: book.id,
    spine: loc.spine,
    offset: loc.offset,
    percent: percentForLocation(book, loc, opts.renderedLength),
    updatedAt: Date.now(),
    device: deviceName(),
  };
  if (opts.snippet) record.snippet = opts.snippet;
  const title = book.spine[loc.spine]?.title;
  if (title) record.chapterTitle = title;
  if (pending) clearTimeout(pending.timer);
  pending = { record, timer: setTimeout(() => void flushProgress(), DEBOUNCE_MS) };
}

/** Writes the pending record now. `immediate` also pushes it to the sync API at once (page hide, leaving). */
export async function flushProgress(opts: { immediate?: boolean } = {}): Promise<void> {
  if (!pending) return;
  clearTimeout(pending.timer);
  const { record } = pending;
  pending = undefined;
  await db.progress.put(record);
  pushProgress(record, opts.immediate ?? false);
}

export async function loadProgress(bookId: string): Promise<ProgressRecord | undefined> {
  if (pending && pending.record.bookId === bookId) return pending.record;
  return db.progress.get(bookId);
}

/** Test hook. */
export function resetProgressForTests(): void {
  if (pending) clearTimeout(pending.timer);
  pending = undefined;
}
