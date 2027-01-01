import type { BookRecord, BookStructure, ProgressRecord } from '../types.ts';
import { hashBuffer } from '../epub/hash.ts';
import { parseBook } from '../epub/parse-book.ts';
import { openBookSource } from '../epub/worker-source.ts';
import { db, deviceDb } from './db.ts';
import { account } from './account.ts';
import { cancelRemoval, removalRecord, sendRemovals, uploadBook } from '../sync/sync.ts';

export interface ImportResult {
  book: BookRecord;
  /** True when a book with the same content hash was already in the library. */
  duplicate: boolean;
}

export class QuotaError extends Error {
  constructor(public readonly bytes: number) {
    super(`There isn’t enough browser storage for this ${(bytes / 1024 / 1024).toFixed(1)} MB book. Remove a book or free up space, then try again.`);
    this.name = 'QuotaError';
  }
}

let persistenceRequested = false;

/** Asks the browser to protect this origin's storage from eviction. Resolves to the browser's answer. */
export async function requestPersistentStorage(): Promise<boolean> {
  if (persistenceRequested) return (await navigator.storage?.persisted?.()) ?? false;
  persistenceRequested = true;
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // Not available in this context.
  }
  return false;
}

/** Imports an EPUB file. Returns the existing record without changes when the hash already exists. */
export async function importEpub(file: File | Blob): Promise<ImportResult> {
  const buffer = await file.arrayBuffer();
  const id = await hashBuffer(buffer);
  const existing = await db.books.get(id);
  if (existing) {
    // A book pulled from another device has its card but not its bytes. Importing the same file
    // here stores them, so the reader does not have to download what the user already has.
    if (!(await db.files.get(id))) await db.files.put({ bookId: id, data: buffer.slice(0) });
    if (!existing.synced) void uploadBook(id);
    return { book: existing, duplicate: true };
  }

  // The worker takes ownership of the buffer, so the file record is written from a copy.
  const data = buffer.slice(0);
  const source = await openBookSource(buffer);
  try {
    const parsed = await parseBook(source);
    const book: BookRecord = { ...parsed.card, id, addedAt: Date.now(), fileSize: data.byteLength };
    const structure: BookStructure = { bookId: id, ...parsed.structure };
    void requestPersistentStorage();
    await cancelRemoval(id);
    try {
      await db.transaction('rw', db.books, db.structure, db.files, async () => {
        await db.books.put(book);
        await db.structure.put(structure);
        await db.files.put({ bookId: id, data });
      });
    } catch (err) {
      if (isQuotaError(err)) throw new QuotaError(data.byteLength);
      throw err;
    }
    void uploadBook(id);
    return { book, duplicate: false };
  } finally {
    source.close();
  }
}

function isQuotaError(err: unknown): boolean {
  const name = (err as { name?: string } | undefined)?.name ?? '';
  const inner = (err as { inner?: { name?: string } } | undefined)?.inner?.name ?? '';
  return /Quota/i.test(name) || /Quota/i.test(inner);
}

export async function getBookStructure(id: string): Promise<BookStructure | undefined> {
  return db.structure.get(id);
}

export async function listBooks(): Promise<BookRecord[]> {
  return db.books.orderBy('addedAt').reverse().toArray();
}

export async function getBook(id: string): Promise<BookRecord | undefined> {
  return db.books.get(id);
}

export async function getBookFile(id: string): Promise<ArrayBuffer | undefined> {
  return (await db.files.get(id))?.data;
}

export async function listProgress(): Promise<Map<string, ProgressRecord>> {
  const rows = await db.progress.toArray();
  return new Map(rows.map((r) => [r.bookId, r]));
}

/** Removes the book and everything keyed by it. */
export async function removeBook(id: string): Promise<void> {
  await db.transaction('rw', [db.books, db.structure, db.files, db.progress, db.bookmarks, db.settings], async () => {
    await db.books.delete(id);
    await db.structure.delete(id);
    await db.files.delete(id);
    await db.progress.delete(id);
    await db.bookmarks.where('bookId').equals(id).delete();
    if (account) await db.settings.put(removalRecord(id));
  });
  await deviceDb.settings.delete(`book:${id}`);
  void sendRemovals();
}
