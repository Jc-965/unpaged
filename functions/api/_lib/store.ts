import { listAll, type Kv } from './kv.ts';

/**
 * Progress and bookmarks live behind this interface so they can sit in D1, which is strongly
 * consistent, while book files stay in KV. KV reads can lag writes by up to a minute, which is
 * fine for a 6 MB file that never changes and wrong for a position that changes every minute.
 */

export interface ProgressRow {
  bookId: string;
  spine: number;
  offset: number;
  percent: number;
  updatedAt: number;
  snippet?: string;
  chapterTitle?: string;
  device?: string;
}

export interface SyncStore {
  getProgress(id: string): Promise<ProgressRow | null>;
  listProgress(): Promise<ProgressRow[]>;
  /** Stores the row unless the stored one is newer. Returns the winner. */
  putProgress(row: ProgressRow): Promise<ProgressRow>;
  getBookmarks(id: string): Promise<unknown[]>;
  putBookmarks(id: string, list: unknown[]): Promise<void>;
  deleteBook(id: string): Promise<void>;
}

/** The subset of D1 the store uses. */
export interface D1Like {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
  batch(statements: unknown[]): Promise<unknown>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS progress (
    book_id TEXT PRIMARY KEY,
    spine INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    percent REAL NOT NULL,
    updated_at INTEGER NOT NULL,
    snippet TEXT,
    chapter_title TEXT,
    device TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS bookmarks (
    book_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
];

const schemaReady = new WeakMap<object, Promise<void>>();

function rowToProgress(r: Record<string, unknown>): ProgressRow {
  const row: ProgressRow = {
    bookId: String(r.book_id),
    spine: Number(r.spine),
    offset: Number(r.offset),
    percent: Number(r.percent),
    updatedAt: Number(r.updated_at),
  };
  if (typeof r.snippet === 'string') row.snippet = r.snippet;
  if (typeof r.chapter_title === 'string') row.chapterTitle = r.chapter_title;
  if (typeof r.device === 'string') row.device = r.device;
  return row;
}

export class D1SyncStore implements SyncStore {
  /** `legacy` is the KV namespace progress lived in before D1. Rows found there are copied over on first read. */
  constructor(
    private readonly db: D1Like,
    private readonly legacy?: Kv,
  ) {}

  private async ready(): Promise<void> {
    let p = schemaReady.get(this.db);
    if (!p) {
      p = (async () => {
        for (const sql of SCHEMA) await this.db.prepare(sql).bind().run();
      })();
      schemaReady.set(this.db, p);
    }
    await p;
  }

  async getProgress(id: string): Promise<ProgressRow | null> {
    await this.ready();
    const r = await this.db.prepare('SELECT * FROM progress WHERE book_id = ?').bind(id).first();
    if (r) return rowToProgress(r);
    return this.migrateLegacy(id);
  }

  async listProgress(): Promise<ProgressRow[]> {
    await this.ready();
    const { results } = await this.db.prepare('SELECT * FROM progress').bind().all();
    const rows = results.map(rowToProgress);
    if (this.legacy) {
      const have = new Set(rows.map((r) => r.bookId));
      const keys = await listAll(this.legacy, 'progress:');
      for (const key of keys) {
        const id = key.slice('progress:'.length);
        if (have.has(id)) continue;
        const migrated = await this.migrateLegacy(id);
        if (migrated) rows.push(migrated);
      }
    }
    return rows;
  }

  private async migrateLegacy(id: string): Promise<ProgressRow | null> {
    if (!this.legacy) return null;
    const old = (await this.legacy.get(`progress:${id}`, 'json')) as ProgressRow | null;
    if (!old || typeof old.updatedAt !== 'number') return null;
    const row = await this.putProgressRaw(old);
    await this.legacy.delete(`progress:${id}`);
    return row;
  }

  async putProgress(row: ProgressRow): Promise<ProgressRow> {
    await this.ready();
    // A device that pushes before its first read must not shadow a newer legacy row.
    await this.migrateLegacy(row.bookId);
    return this.putProgressRaw(row);
  }

  private async putProgressRaw(row: ProgressRow): Promise<ProgressRow> {
    // The WHERE on the conflict clause makes newer-wins atomic inside the database.
    await this.db
      .prepare(
        `INSERT INTO progress (book_id, spine, offset, percent, updated_at, snippet, chapter_title, device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET
           spine = excluded.spine, offset = excluded.offset, percent = excluded.percent,
           updated_at = excluded.updated_at, snippet = excluded.snippet,
           chapter_title = excluded.chapter_title, device = excluded.device
         WHERE excluded.updated_at > progress.updated_at`,
      )
      .bind(row.bookId, row.spine, row.offset, row.percent, row.updatedAt, row.snippet ?? null, row.chapterTitle ?? null, row.device ?? null)
      .run();
    const r = await this.db.prepare('SELECT * FROM progress WHERE book_id = ?').bind(row.bookId).first();
    return r ? rowToProgress(r) : row;
  }

  async getBookmarks(id: string): Promise<unknown[]> {
    await this.ready();
    const r = await this.db.prepare('SELECT data FROM bookmarks WHERE book_id = ?').bind(id).first<{ data: string }>();
    if (!r) {
      // Bookmarks saved before D1 move over on first read.
      const old = this.legacy ? await this.legacy.get(`bookmarks:${id}`, 'json') : null;
      if (Array.isArray(old) && old.length > 0) {
        await this.putBookmarks(id, old);
        await this.legacy?.delete(`bookmarks:${id}`);
        return old;
      }
      return [];
    }
    try {
      const parsed = JSON.parse(r.data) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async putBookmarks(id: string, list: unknown[]): Promise<void> {
    await this.ready();
    await this.db
      .prepare('INSERT INTO bookmarks (book_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(book_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(id, JSON.stringify(list), Date.now())
      .run();
  }

  async deleteBook(id: string): Promise<void> {
    await this.ready();
    await this.db.prepare('DELETE FROM progress WHERE book_id = ?').bind(id).run();
    await this.db.prepare('DELETE FROM bookmarks WHERE book_id = ?').bind(id).run();
  }
}

/** The previous layout, kept for deployments without a D1 binding. */
export class KvSyncStore implements SyncStore {
  constructor(private readonly kv: Kv) {}

  async getProgress(id: string): Promise<ProgressRow | null> {
    return ((await this.kv.get(`progress:${id}`, 'json')) as ProgressRow | null) ?? null;
  }
  async listProgress(): Promise<ProgressRow[]> {
    const keys = await listAll(this.kv, 'progress:');
    const rows = await Promise.all(keys.map((k) => this.kv.get(k, 'json') as Promise<ProgressRow | null>));
    return rows.filter((r): r is ProgressRow => !!r);
  }
  async putProgress(row: ProgressRow): Promise<ProgressRow> {
    const current = await this.getProgress(row.bookId);
    if (current && current.updatedAt > row.updatedAt) return current;
    await this.kv.put(`progress:${row.bookId}`, JSON.stringify(row));
    return row;
  }
  async getBookmarks(id: string): Promise<unknown[]> {
    const v = await this.kv.get(`bookmarks:${id}`, 'json');
    return Array.isArray(v) ? v : [];
  }
  async putBookmarks(id: string, list: unknown[]): Promise<void> {
    await this.kv.put(`bookmarks:${id}`, JSON.stringify(list));
  }
  async deleteBook(id: string): Promise<void> {
    await this.kv.delete(`progress:${id}`);
    await this.kv.delete(`bookmarks:${id}`);
  }
}
