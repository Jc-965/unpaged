import Dexie, { type EntityTable } from 'dexie';
import { account, onAccountChange, openLibrary } from './account.ts';
import type { BookRecord, BookStructure, BookmarkRecord, FileRecord, FontRecord, ProgressRecord } from '../types.ts';

export interface SettingsRecord {
  key: string;
  value: Record<string, unknown>;
  updatedAt?: number;
}

export class ReaderDb extends Dexie {
  books!: EntityTable<BookRecord, 'id'>;
  structure!: EntityTable<BookStructure, 'bookId'>;
  files!: EntityTable<FileRecord, 'bookId'>;
  progress!: EntityTable<ProgressRecord, 'bookId'>;
  bookmarks!: EntityTable<BookmarkRecord, 'id'>;
  settings!: EntityTable<SettingsRecord, 'key'>;
  fonts!: EntityTable<FontRecord, 'family'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      books: 'id, addedAt',
      structure: 'bookId',
      files: 'bookId',
      progress: 'bookId, updatedAt',
      bookmarks: '++id, bookId, [bookId+spine]',
      settings: 'key',
      fonts: 'family',
    });
  }
}

/**
 * Books imported without an account, plus the settings and fonts of this device. The name is older
 * than the app's current one and must stay the same, because existing libraries are stored under it.
 */
export const deviceDb = new ReaderDb('reader');

/** The library on screen. Each account has its own database, so people sharing a browser never mix books. */
export const db = account ? new ReaderDb(`reader-${account}`) : deviceDb;

// After a sign-in or sign-out in another tab, this page must not write to the old library again.
onAccountChange(() => {
  db.close();
  openLibrary();
});
