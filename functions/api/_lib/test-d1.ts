import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1Like } from './store.ts';

/** D1 for tests, backed by an in-memory SQLite database, so the tests run the real SQL. */
export class TestD1 implements D1Like {
  readonly sqlite = new DatabaseSync(':memory:');

  prepare(query: string) {
    const statement = this.sqlite.prepare(query);
    return {
      bind: (...values: unknown[]) => {
        // node:sqlite treats the numbered parameters ?1, ?2, ... as names.
        const args = Object.fromEntries(values.map((value, i) => [`?${i + 1}`, value as SQLInputValue]));
        return {
          first: async <T>() => (statement.get(args) as T | undefined) ?? null,
          run: async () => ({ meta: { changes: Number(statement.run(args).changes) } }),
          all: async <T>() => ({ results: statement.all(args) as T[] }),
        };
      },
    };
  }
}
