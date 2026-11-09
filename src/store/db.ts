import Dexie, { type EntityTable } from 'dexie';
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

  constructor(name = 'reader') {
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

export const db = new ReaderDb();
