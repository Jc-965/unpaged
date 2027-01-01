/**
 * Library cards, reading progress, and bookmarks in D1. Every row belongs to a user, and every
 * query filters by that user's id. D1 is strongly consistent, so a position saved on one device is
 * visible on the next read anywhere. Large files are in KV (see router.ts).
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

/** Sizes declared before an upload. They count toward the storage limits. */
export interface BookSizes {
  file: number;
  cover: number;
  structure: number;
}

export interface StorageLimits {
  /** Bytes one user may store. */
  user: number;
  /** Bytes all users together may store. */
  total: number;
  /** Books one user may store. */
  books: number;
}

export type Reservation = 'ok' | 'user-full' | 'site-full' | 'different-file' | 'closed';

/** The subset of D1 the store uses. */
export interface D1Like {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<{ meta: { changes: number } }>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_books (
    user_id TEXT NOT NULL,
    book_id TEXT NOT NULL,
    card TEXT NOT NULL,
    file_bytes INTEGER NOT NULL,
    cover_bytes INTEGER NOT NULL,
    structure_bytes INTEGER NOT NULL,
    uploaded INTEGER NOT NULL DEFAULT 0,
    removing INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, book_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_progress (
    user_id TEXT NOT NULL,
    book_id TEXT NOT NULL,
    spine INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    percent REAL NOT NULL,
    updated_at INTEGER NOT NULL,
    snippet TEXT,
    chapter_title TEXT,
    device TEXT,
    PRIMARY KEY (user_id, book_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_bookmarks (
    user_id TEXT NOT NULL,
    book_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, book_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_writes (
    user_id TEXT NOT NULL PRIMARY KEY,
    day INTEGER NOT NULL,
    writes INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS closed_accounts (
    user_id TEXT NOT NULL PRIMARY KEY,
    closed_at INTEGER NOT NULL
  )`,
];

const DAY_MS = 86_400_000;

const BYTES = 'file_bytes + cover_bytes + structure_bytes';

/**
 * Part of every statement that adds data. A request can pass the check at its start and reach the
 * database after another device has deleted the account.
 */
const OPEN = 'NOT EXISTS (SELECT 1 FROM closed_accounts WHERE user_id = ?1)';

const schemaReady = new WeakMap<object, Promise<void>>();

/** Creates the tables on the first query of each Worker instance. A failed attempt is tried again. */
function ready(db: D1Like): Promise<void> {
  let p = schemaReady.get(db);
  if (!p) {
    p = (async () => {
      for (const sql of SCHEMA) await db.prepare(sql).bind().run();
    })();
    p.catch(() => schemaReady.delete(db));
    schemaReady.set(db, p);
  }
  return p;
}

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

/** One user's library. */
export class UserStore {
  constructor(
    private readonly db: D1Like,
    private readonly userId: string,
  ) {}

  private async query(sql: string, ...values: unknown[]) {
    await ready(this.db);
    return this.db.prepare(sql).bind(this.userId, ...values);
  }

  /* ---------- books ---------- */

  async listBooks(): Promise<unknown[]> {
    const { results } = await (await this.query('SELECT card FROM user_books WHERE user_id = ?1 AND uploaded = 1')).all<{ card: string }>();
    return results.map((r) => JSON.parse(r.card) as unknown);
  }

  async getCard(bookId: string): Promise<unknown> {
    const row = await (await this.query('SELECT card FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND uploaded = 1', bookId)).first<{ card: string }>();
    return row ? (JSON.parse(row.card) as unknown) : undefined;
  }

  /** Ids of every stored book, including uploads that did not finish. */
  async bookIds(): Promise<string[]> {
    const { results } = await (await this.query('SELECT book_id FROM user_books WHERE user_id = ?1')).all<{ book_id: string }>();
    return results.map((r) => r.book_id);
  }

  async usedBytes(): Promise<number> {
    const row = await (await this.query(`SELECT COALESCE(SUM(${BYTES}), 0) AS used FROM user_books WHERE user_id = ?1`)).first<{ used: number }>();
    return Number(row?.used ?? 0);
  }

  /**
   * Reserves space for a book before its files are uploaded. The limits are checked in the same
   * statement that writes the row, so parallel uploads cannot pass them together. A book id is a
   * hash of its file, so an existing book never changes its file size.
   */
  async reserveBook(bookId: string, card: unknown, sizes: BookSizes, limits: StorageLimits): Promise<Reservation> {
    const bytes = sizes.file + sizes.cover + sizes.structure;
    const { meta } = await (
      await this.query(
        `INSERT INTO user_books (user_id, book_id, card, file_bytes, cover_bytes, structure_bytes)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (SELECT COALESCE(SUM(${BYTES}), 0) FROM user_books WHERE user_id = ?1 AND book_id <> ?2) + ?7 <= ?8
           AND (SELECT COUNT(*) FROM user_books WHERE user_id = ?1 AND book_id <> ?2) < ?9
           AND (SELECT COALESCE(SUM(${BYTES}), 0) FROM user_books WHERE NOT (user_id = ?1 AND book_id = ?2)) + ?7 <= ?10
           AND ${OPEN}
         ON CONFLICT (user_id, book_id) DO UPDATE SET
           card = excluded.card, cover_bytes = excluded.cover_bytes, structure_bytes = excluded.structure_bytes
         WHERE user_books.file_bytes = excluded.file_bytes`,
        bookId,
        JSON.stringify(card),
        sizes.file,
        sizes.cover,
        sizes.structure,
        bytes,
        limits.user,
        limits.books,
        limits.total,
      )
    ).run();
    if (meta.changes > 0) return 'ok';
    if (await this.isClosed()) return 'closed';
    const existing = await this.sizes(bookId);
    if (existing && existing.file !== sizes.file) return 'different-file';
    const [used, ids] = [await this.usedBytes(), await this.bookIds()];
    return used + bytes > limits.user || ids.length >= limits.books ? 'user-full' : 'site-full';
  }

  /**
   * The sizes announced for a book. Undefined when the user has no such book, and as soon as its
   * removal or the deletion of the account has started.
   */
  async sizes(bookId: string): Promise<BookSizes | undefined> {
    const row = await (
      await this.query(
        `SELECT file_bytes AS file, cover_bytes AS cover, structure_bytes AS structure
         FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND removing = 0 AND ${OPEN}`,
        bookId,
      )
    ).first<{ file: number; cover: number; structure: number }>();
    return row ? { file: row.file, cover: row.cover, structure: row.structure } : undefined;
  }

  /**
   * Counts a request that writes to KV, whose free plan allows 1,000 writes a day for everyone
   * together. Returns false once the user has reached `limit` for the day.
   */
  async countWrite(limit: number): Promise<boolean> {
    const { meta } = await (
      await this.query(
        `INSERT INTO user_writes (user_id, day, writes) SELECT ?1, ?2, 1 WHERE ${OPEN}
         ON CONFLICT (user_id) DO UPDATE SET writes = CASE WHEN day = ?2 THEN writes + 1 ELSE 1 END, day = ?2
         WHERE user_writes.day <> ?2 OR user_writes.writes < ?3`,
        Math.floor(Date.now() / DAY_MS),
        limit,
      )
    ).run();
    return meta.changes > 0;
  }

  /** Makes a book visible to the user's other devices once its files are stored. */
  async markUploaded(bookId: string): Promise<void> {
    await (await this.query('UPDATE user_books SET uploaded = 1 WHERE user_id = ?1 AND book_id = ?2 AND removing = 0', bookId)).run();
  }

  /**
   * Hides a book before its files are deleted, so that an upload in progress cannot add one again.
   * The book still counts toward the storage limits until `deleteBook`. Returns false when the user
   * has no such book.
   */
  async startRemoval(bookId: string): Promise<boolean> {
    const { meta } = await (await this.query('UPDATE user_books SET removing = 1, uploaded = 0 WHERE user_id = ?1 AND book_id = ?2', bookId)).run();
    return meta.changes > 0;
  }

  /** Whether an earlier removal of the book was interrupted. */
  async isRemoving(bookId: string): Promise<boolean> {
    return (await (await this.query('SELECT 1 FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND removing = 1', bookId)).first()) !== null;
  }

  /** Deletes the records of a book whose removal has started. */
  async deleteBook(bookId: string): Promise<void> {
    await (await this.query('DELETE FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND removing = 1', bookId)).run();
    for (const table of ['user_progress', 'user_bookmarks']) {
      await (await this.query(`DELETE FROM ${table} WHERE user_id = ?1 AND book_id = ?2`, bookId)).run();
    }
  }

  /* ---------- account ---------- */

  /**
   * Stops all further changes to the account. A token that was issued earlier stays valid for up to
   * an hour, so without this record another device could write data after the deletion.
   */
  async closeAccount(): Promise<void> {
    await (await this.query('INSERT INTO closed_accounts (user_id, closed_at) VALUES (?1, ?2) ON CONFLICT (user_id) DO NOTHING', Date.now())).run();
  }

  async isClosed(): Promise<boolean> {
    return (await (await this.query('SELECT 1 FROM closed_accounts WHERE user_id = ?1')).first()) !== null;
  }

  async deleteEverything(): Promise<void> {
    for (const table of ['user_books', 'user_progress', 'user_bookmarks', 'user_writes']) {
      await (await this.query(`DELETE FROM ${table} WHERE user_id = ?1`)).run();
    }
  }

  /* ---------- progress ---------- */

  async getProgress(bookId: string): Promise<ProgressRow | undefined> {
    const row = await (await this.query('SELECT * FROM user_progress WHERE user_id = ?1 AND book_id = ?2', bookId)).first();
    return row ? rowToProgress(row) : undefined;
  }

  async listProgress(): Promise<ProgressRow[]> {
    const { results } = await (await this.query('SELECT * FROM user_progress WHERE user_id = ?1')).all();
    return results.map(rowToProgress);
  }

  /**
   * Stores the row unless a newer one exists, and returns the row that is stored afterwards. Returns
   * undefined when the user has no such book.
   */
  async putProgress(row: ProgressRow): Promise<ProgressRow | undefined> {
    await (
      await this.query(
        `INSERT INTO user_progress (user_id, book_id, spine, offset, percent, updated_at, snippet, chapter_title, device)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
         WHERE EXISTS (SELECT 1 FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND removing = 0) AND ${OPEN}
         ON CONFLICT (user_id, book_id) DO UPDATE SET
           spine = excluded.spine, offset = excluded.offset, percent = excluded.percent,
           updated_at = excluded.updated_at, snippet = excluded.snippet,
           chapter_title = excluded.chapter_title, device = excluded.device
         WHERE excluded.updated_at > user_progress.updated_at`,
        row.bookId,
        row.spine,
        row.offset,
        row.percent,
        row.updatedAt,
        row.snippet ?? null,
        row.chapterTitle ?? null,
        row.device ?? null,
      )
    ).run();
    return this.getProgress(row.bookId);
  }

  /* ---------- bookmarks ---------- */

  async getBookmarks(bookId: string): Promise<unknown[]> {
    const row = await (await this.query('SELECT data FROM user_bookmarks WHERE user_id = ?1 AND book_id = ?2', bookId)).first<{ data: string }>();
    return row ? (JSON.parse(row.data) as unknown[]) : [];
  }

  /** Replaces the bookmarks of a book, unless all bookmarks of the user would then take more than `limit` bytes. */
  async putBookmarks(bookId: string, data: string, limit: number): Promise<'ok' | 'no-book' | 'full'> {
    const { meta } = await (
      await this.query(
        `INSERT INTO user_bookmarks (user_id, book_id, data)
         SELECT ?1, ?2, ?3
         WHERE EXISTS (SELECT 1 FROM user_books WHERE user_id = ?1 AND book_id = ?2 AND removing = 0) AND ${OPEN}
           AND (SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) FROM user_bookmarks WHERE user_id = ?1 AND book_id <> ?2)
             + LENGTH(CAST(?3 AS BLOB)) <= ?4
         ON CONFLICT (user_id, book_id) DO UPDATE SET data = excluded.data`,
        bookId,
        data,
        limit,
      )
    ).run();
    if (meta.changes > 0) return 'ok';
    return (await this.sizes(bookId)) ? 'full' : 'no-book';
  }
}
