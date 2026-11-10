import type { D1Like } from './store.ts';

/**
 * A tiny in-memory stand-in for D1 that understands exactly the statements the store issues.
 * It exists so the router tests exercise the D1 code path without a database.
 */
export class FakeD1 implements D1Like {
  readonly progress = new Map<string, Record<string, unknown>>();
  readonly bookmarks = new Map<string, { data: string; updated_at: number }>();
  readonly statements: string[] = [];

  prepare(query: string) {
    const q = query.replace(/\s+/g, ' ').trim();
    this.statements.push(q);
    const self = this;
    return {
      bind(...values: unknown[]) {
        const exec = () => {
          if (q.startsWith('CREATE TABLE')) return { first: null, all: [] as Record<string, unknown>[] };
          if (q.startsWith('SELECT * FROM progress WHERE book_id')) return { first: self.progress.get(String(values[0])) ?? null, all: [] };
          if (q.startsWith('SELECT * FROM progress')) return { first: null, all: [...self.progress.values()] };
          if (q.startsWith('INSERT INTO progress')) {
            const [book_id, spine, offset, percent, updated_at, snippet, chapter_title, device] = values;
            const row = { book_id, spine, offset, percent, updated_at, snippet, chapter_title, device };
            const cur = self.progress.get(String(book_id));
            if (!cur || Number(updated_at) > Number(cur.updated_at)) self.progress.set(String(book_id), row);
            return { first: null, all: [] };
          }
          if (q.startsWith('SELECT data FROM bookmarks')) {
            const b = self.bookmarks.get(String(values[0]));
            return { first: b ? { data: b.data } : null, all: [] };
          }
          if (q.startsWith('INSERT INTO bookmarks')) {
            self.bookmarks.set(String(values[0]), { data: String(values[1]), updated_at: Number(values[2]) });
            return { first: null, all: [] };
          }
          if (q.startsWith('DELETE FROM progress')) {
            self.progress.delete(String(values[0]));
            return { first: null, all: [] };
          }
          if (q.startsWith('DELETE FROM bookmarks')) {
            self.bookmarks.delete(String(values[0]));
            return { first: null, all: [] };
          }
          throw new Error('FakeD1 does not understand: ' + q);
        };
        return {
          async first<T>() {
            return exec().first as T | null;
          },
          async run() {
            exec();
            return {};
          },
          async all<T>() {
            return { results: exec().all as T[] };
          },
        };
      },
    };
  }
  async batch() {
    return [];
  }
}
