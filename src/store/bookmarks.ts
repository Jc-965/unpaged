import type { BookmarkRecord, Location } from '../types.ts';
import { db } from './db.ts';
import { pushBookmarks } from '../sync/sync.ts';

/** Marks the bookmarks as changed before sending them, so that a later sync repeats a failed attempt. */
async function share(bookId: string): Promise<void> {
  await db.books.update(bookId, { bookmarksPending: true });
  void pushBookmarks(bookId);
}

export async function listBookmarks(bookId: string): Promise<BookmarkRecord[]> {
  const rows = await db.bookmarks.where('bookId').equals(bookId).toArray();
  return rows.sort((a, b) => a.spine - b.spine || a.offset - b.offset);
}

export async function addBookmark(bookId: string, loc: Location, snippet: string): Promise<BookmarkRecord> {
  const record: BookmarkRecord = { bookId, spine: loc.spine, offset: loc.offset, snippet, createdAt: Date.now() };
  record.id = (await db.bookmarks.add(record)) as number;
  await share(bookId);
  return record;
}

export async function removeBookmark(id: number): Promise<void> {
  const row = await db.bookmarks.get(id);
  await db.bookmarks.delete(id);
  if (row) await share(row.bookId);
}

/** Finds a bookmark within `tolerance` characters of the location in the same chapter. */
export async function findBookmarkNear(bookId: string, loc: Location, tolerance = 200): Promise<BookmarkRecord | undefined> {
  const rows = await db.bookmarks.where('[bookId+spine]').equals([bookId, loc.spine]).toArray();
  return rows.find((r) => Math.abs(r.offset - loc.offset) <= tolerance);
}
