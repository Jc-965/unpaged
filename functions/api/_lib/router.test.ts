// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from './auth.ts';
import { FakeKv } from './fake-kv.ts';
import { handle, type Env } from './router.ts';
import { UserStore } from './store.ts';
import { TestD1 } from './test-d1.ts';

const ADA: User = { id: '11111111-1111-1111-1111-111111111111', email: 'ada@example.com' };
const BEN: User = { id: '22222222-2222-2222-2222-222222222222', email: 'ben@example.com' };
const BOOK = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const MB = 1024 * 1024;

let env: Env & { BOOKS: FakeKv };

beforeEach(() => {
  env = {
    BOOKS: new FakeKv(),
    DB: new TestD1(),
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'pk',
    SUPABASE_SECRET_KEY: 'sk',
    CONTACT_EMAIL: 'help@example.com',
  };
});
afterEach(() => vi.unstubAllGlobals());

async function call(user: User, method: string, path: string, body?: unknown, type?: string) {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = body instanceof Uint8Array ? body : JSON.stringify(body);
    if (type) init.headers = { 'Content-Type': type };
  }
  const res = await handle(new Request(`https://unpaged.example/api/${path}`, init), env, async () => user);
  const text = res.headers.get('Content-Type')?.includes('json');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, headers: res.headers, body: (text ? await res.json() : new Uint8Array(await res.arrayBuffer())) as any };
}

async function upload(user: User, id = BOOK, size = 4, cover = 2) {
  const reserved = await call(user, 'PUT', `books/${id}`, { card: { id, title: `Book of ${user.email}` }, structure: { spine: [], toc: [] }, fileBytes: size, coverBytes: cover });
  if (reserved.status !== 200) return reserved;
  await call(user, 'PUT', `books/${id}/cover`, new Uint8Array(cover).fill(9), 'image/png');
  return call(user, 'PUT', `books/${id}/file`, new Uint8Array(size).fill(1));
}

const progress = (updatedAt: number, spine = 1) => ({ bookId: BOOK, spine, offset: 2, percent: 3, updatedAt });

describe('sync router', () => {
  it('stores a book, serves it back, and deletes it', async () => {
    expect((await upload(ADA)).status).toBe(200);
    expect((await call(ADA, 'GET', 'books')).body).toEqual([{ id: BOOK, title: 'Book of ada@example.com' }]);
    expect((await call(ADA, 'GET', `books/${BOOK}`)).body.structure).toEqual({ spine: [], toc: [] });
    const file = await call(ADA, 'GET', `books/${BOOK}/file`);
    expect(file.headers.get('Content-Type')).toBe('application/epub+zip');
    expect(file.body).toEqual(new Uint8Array(4).fill(1));
    expect((await call(ADA, 'GET', `books/${BOOK}/cover`)).headers.get('Content-Type')).toBe('image/png');
    await call(ADA, 'PUT', `progress/${BOOK}`, progress(5));

    expect((await call(ADA, 'DELETE', `books/${BOOK}`)).status).toBe(200);
    expect((await call(ADA, 'GET', 'books')).body).toEqual([]);
    for (const path of [`books/${BOOK}`, `books/${BOOK}/file`, `progress/${BOOK}`]) expect((await call(ADA, 'GET', path)).status).toBe(404);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('keeps every user in a separate library, even for the same book', async () => {
    await upload(ADA);
    await call(ADA, 'PUT', `progress/${BOOK}`, progress(5, 7));
    await call(ADA, 'PUT', `bookmarks/${BOOK}`, [{ spine: 1, offset: 2 }]);

    expect((await call(BEN, 'GET', 'books')).body).toEqual([]);
    expect((await call(BEN, 'GET', 'progress')).body).toEqual([]);
    expect((await call(BEN, 'GET', `bookmarks/${BOOK}`)).body).toEqual([]);
    for (const path of [`books/${BOOK}`, `books/${BOOK}/file`, `books/${BOOK}/cover`, `progress/${BOOK}`]) expect((await call(BEN, 'GET', path)).status).toBe(404);
    // Without a reservation of his own, Ben cannot write a file for the book either.
    expect((await call(BEN, 'PUT', `books/${BOOK}/file`, new Uint8Array(4))).status).toBe(409);

    await upload(BEN);
    await call(BEN, 'PUT', `progress/${BOOK}`, progress(9, 2));
    await call(BEN, 'DELETE', `books/${BOOK}`);
    expect((await call(ADA, 'GET', `books/${BOOK}`)).body.card.title).toBe('Book of ada@example.com');
    expect((await call(ADA, 'GET', `books/${BOOK}/file`)).status).toBe(200);
    expect((await call(ADA, 'GET', `progress/${BOOK}`)).body.spine).toBe(7);
  });

  it('hides a book until its file has arrived', async () => {
    await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: BOOK }, structure: {}, fileBytes: 4, coverBytes: 0 });
    expect((await call(ADA, 'GET', 'books')).body).toEqual([]);
    expect((await call(ADA, 'PUT', `books/${BOOK}/file`, new Uint8Array(5))).status).toBe(409);
    expect((await call(ADA, 'PUT', `books/${BOOK}/file`, new Uint8Array(4))).status).toBe(200);
    expect((await call(ADA, 'GET', 'books')).body).toHaveLength(1);
  });

  it('enforces the storage limits per user and for the whole site', async () => {
    env.USER_STORAGE_MB = '2';
    env.TOTAL_STORAGE_MB = '3';
    expect((await upload(ADA, BOOK, 1.5 * MB)).status).toBe(200);
    const full = await upload(ADA, OTHER, MB);
    expect(full).toMatchObject({ status: 507, body: { error: 'Your synced library is full. Remove a book to make room.' } });
    // The same book again replaces its own reservation.
    expect((await upload(ADA, BOOK, 1.5 * MB)).status).toBe(200);
    expect((await upload(BEN, OTHER, 1.75 * MB))).toMatchObject({ status: 507, body: { error: 'This site has no storage left for new books.' } });
    expect((await upload(BEN, OTHER, MB)).status).toBe(200);
    const status = (await call(ADA, 'GET', 'status')).body;
    expect(status).toMatchObject({ email: ADA.email, limitBytes: 2 * MB });
    expect(status.usedBytes).toBeGreaterThan(1.5 * MB);
    await call(ADA, 'DELETE', `books/${BOOK}`);
    expect((await upload(ADA, OTHER, MB)).status).toBe(200);
  });

  it('keeps the newer progress record when devices race', async () => {
    await upload(ADA);
    await call(ADA, 'PUT', `progress/${BOOK}`, { ...progress(200, 5), device: 'Mac' });
    expect((await call(ADA, 'PUT', `progress/${BOOK}`, progress(100, 2))).body).toMatchObject({ spine: 5, device: 'Mac' });
    expect((await call(ADA, 'GET', 'progress')).body).toHaveLength(1);
    expect((await call(ADA, 'PUT', `progress/${BOOK}`, { spine: 'x' })).status).toBe(400);
  });

  it('deletes an account with its data and its sign-in record, and leaves others alone', async () => {
    await upload(ADA);
    await upload(ADA, OTHER);
    await call(ADA, 'PUT', `progress/${BOOK}`, progress(5));
    await upload(BEN);
    const requests: [string, string | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      requests.push([url, init?.method]);
      return new Response('{}');
    });
    expect((await call(ADA, 'DELETE', 'account')).status).toBe(200);
    expect(requests).toEqual([[`https://project.supabase.co/auth/v1/admin/users/${ADA.id}`, 'DELETE']]);
    expect((await call(ADA, 'GET', 'books')).status).toBe(401);
    const rows = (table: string) => (env.DB as TestD1).sqlite.prepare(`SELECT DISTINCT user_id FROM ${table}`).all().map((r) => r.user_id);
    for (const table of ['user_books', 'user_progress', 'user_bookmarks', 'user_writes']) expect(rows(table)).not.toContain(ADA.id);
    expect([...env.BOOKS.store.keys()].every((k) => k.startsWith(`users/${BEN.id}/`))).toBe(true);
    expect((await call(BEN, 'GET', `books/${BOOK}/file`)).status).toBe(200);
  });

  it('refuses writes from other devices after an account was deleted', async () => {
    await upload(ADA);
    vi.stubGlobal('fetch', async () => new Response('{}'));
    await call(ADA, 'DELETE', 'account');
    expect((await upload(ADA)).status).toBe(401);
    expect((await call(ADA, 'PUT', `progress/${BOOK}`, progress(5))).status).toBe(401);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('finishes an interrupted account deletion the next time the app opens', async () => {
    await upload(ADA);
    vi.stubGlobal('fetch', async () => new Response('{}'));
    const remove = vi.spyOn(env.BOOKS, 'delete').mockRejectedValueOnce(new Error('KV is unavailable'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    expect((await call(ADA, 'DELETE', 'account')).status).toBe(500);
    expect(env.BOOKS.store.size).toBeGreaterThan(0);
    remove.mockRestore();
    expect((await call(ADA, 'GET', 'status')).status).toBe(401);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('cannot be tricked into storing more than it counts', async () => {
    await upload(ADA, BOOK, 1000, 500);
    // Announcing a smaller file would free the space while the stored file stays.
    expect((await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: BOOK }, structure: {}, fileBytes: 1, coverBytes: 500 })).status).toBe(409);
    expect((await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: BOOK }, structure: {}, fileBytes: 1000, coverBytes: 0 })).status).toBe(200);
    expect((await call(ADA, 'GET', `books/${BOOK}/cover`)).status).toBe(404);
    // Uploading a stored book again must not hide it in the meantime.
    expect((await call(ADA, 'GET', 'books')).body).toHaveLength(1);

    // A book that is removed while its file arrives leaves nothing behind.
    await call(ADA, 'PUT', `books/${OTHER}`, { card: { id: OTHER }, structure: {}, fileBytes: 4, coverBytes: 0 });
    const put = env.BOOKS.put.bind(env.BOOKS);
    vi.spyOn(env.BOOKS, 'put').mockImplementationOnce(async (...args) => {
      await put(...args);
      await call(ADA, 'DELETE', `books/${OTHER}`);
      await put(...args);
    });
    expect((await call(ADA, 'PUT', `books/${OTHER}/file`, new Uint8Array(4))).status).toBe(409);
    expect([...env.BOOKS.store.keys()].some((k) => k.endsWith(OTHER))).toBe(false);

    const wide = { title: '漢'.repeat(1000) };
    await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: BOOK }, structure: wide, fileBytes: 1000, coverBytes: 0 });
    expect((await call(ADA, 'GET', 'status')).body.usedBytes).toBeGreaterThan(1000 + 3000);
  });

  it('stores progress and bookmarks only for books in the library, and limits bookmarks', async () => {
    expect((await call(ADA, 'PUT', `progress/${BOOK}`, progress(5))).status).toBe(404);
    expect((await call(ADA, 'PUT', `bookmarks/${BOOK}`, [])).status).toBe(404);
    await upload(ADA);
    expect((await call(ADA, 'PUT', `bookmarks/${BOOK}`, [{ snippet: 'x'.repeat(200_000) }])).status).toBe(413);
  });

  it('leaves no file behind when an upload overlaps with the removal of its book', async () => {
    await upload(ADA);
    const remove = env.BOOKS.delete.bind(env.BOOKS);
    let late: number | undefined;
    env.BOOKS.delete = async (name) => {
      await remove(name);
      // All files are gone here, but the book's record still exists.
      if (name.includes('/structure/') && late === undefined) late = (await call(ADA, 'PUT', `books/${BOOK}/file`, new Uint8Array(4))).status;
    };
    expect((await call(ADA, 'DELETE', `books/${BOOK}`)).status).toBe(200);
    expect(late).toBe(409);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('finishes an interrupted removal, also when the book is imported again', async () => {
    await upload(ADA);
    const remove = env.BOOKS.delete.bind(env.BOOKS);
    env.BOOKS.delete = () => Promise.reject(new Error('KV is down'));
    expect((await call(ADA, 'DELETE', `books/${BOOK}`)).status).toBe(500);
    expect((await call(ADA, 'GET', 'books')).body).toEqual([]);
    expect((await call(ADA, 'GET', 'status')).body.usedBytes).toBeGreaterThan(0);
    env.BOOKS.delete = remove;

    expect((await upload(ADA)).status).toBe(200);
    expect((await call(ADA, 'GET', 'books')).body).toHaveLength(1);
    expect((await call(ADA, 'DELETE', `books/${BOOK}`)).status).toBe(200);
    expect(env.BOOKS.store.size).toBe(0);
    expect((await call(ADA, 'GET', 'status')).body.usedBytes).toBe(0);
  });

  it('leaves no file behind when an upload overlaps with the deletion of the account', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}'));
    await upload(ADA);
    const [put, list] = [env.BOOKS.put.bind(env.BOOKS), env.BOOKS.list.bind(env.BOOKS)];
    let deletion: ReturnType<typeof call> | undefined;
    let listed = () => {};
    const filesListed = new Promise<void>((resolve) => (listed = resolve));
    // The upload stores its file after the deletion has listed the files, and before it deletes the records.
    env.BOOKS.put = async (...args) => {
      deletion = call(ADA, 'DELETE', 'account');
      await filesListed;
      await put(...args);
    };
    env.BOOKS.list = async (options) => {
      const page = await list(options);
      listed();
      await uploading;
      return page;
    };
    const uploading = call(ADA, 'PUT', `books/${BOOK}/file`, new Uint8Array(4));
    expect((await uploading).status).toBe(409);
    expect((await deletion)?.status).toBe(200);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('deletes files that a KV listing does not show yet', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}'));
    await upload(ADA);
    env.BOOKS.list = async () => ({ keys: [], list_complete: true });
    expect((await call(ADA, 'DELETE', 'account')).status).toBe(200);
    expect(env.BOOKS.store.size).toBe(0);
  });

  it('adds no records to a closed account, even for a request that started earlier', async () => {
    const store = new UserStore(env.DB, ADA.id);
    await store.closeAccount();
    expect(await store.reserveBook(BOOK, { id: BOOK }, { file: 1, cover: 0, structure: 1 }, { user: MB, total: MB, books: 5 })).toBe('closed');
    expect(await store.countWrite(5)).toBe(false);
    expect(await store.bookIds()).toEqual([]);
  });

  it('limits the bookmarks of all books together, in bytes', async () => {
    // Each of these characters takes three bytes, so one book is just below its own limit of 100 KB.
    const list = [{ spine: 0, offset: 0, snippet: '世'.repeat(33_000) }];
    const ids = Array.from({ length: 22 }, (_, i) => i.toString(16).padStart(32, '0'));
    for (const id of ids) await upload(ADA, id);
    const statuses = [];
    for (const id of ids) statuses.push((await call(ADA, 'PUT', `bookmarks/${id}`, list)).status);
    expect(statuses.slice(0, 21)).toEqual(Array(21).fill(200));
    expect(statuses[21]).toBe(507);
    expect((await call(ADA, 'PUT', `bookmarks/${ids[0]!}`, [{ spine: 0, offset: 0, snippet: '世'.repeat(40_000) }])).status).toBe(413);
    expect((await call(ADA, 'PUT', `bookmarks/${ids[0]!}`, [])).status).toBe(200);
  });

  it('limits how many books a user can add and remove in a day', async () => {
    let last = 0;
    for (let i = 0; i < 101; i++) last = (await upload(ADA, i.toString(16).padStart(32, '0'))).status;
    expect(last).toBe(429);
    expect((await upload(BEN)).status).toBe(200);
  });

  it('does not let a device with a fast clock win forever', async () => {
    await upload(ADA);
    await call(ADA, 'PUT', `progress/${BOOK}`, progress(Date.now() + 86_400_000, 1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await call(ADA, 'PUT', `progress/${BOOK}`, progress(Date.now(), 2))).body.spine).toBe(2);
  });

  it('rejects bad ids, unknown routes, oversized uploads, and covers that are not images', async () => {
    expect((await call(ADA, 'GET', 'books/not-an-id')).status).toBe(400);
    expect((await call(ADA, 'GET', 'settings')).status).toBe(404);
    expect((await call(ADA, 'POST', 'status')).status).toBe(404);
    expect((await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: OTHER }, structure: {}, fileBytes: 1, coverBytes: 0 })).status).toBe(400);
    expect((await call(ADA, 'PUT', `books/${BOOK}`, { card: { id: BOOK }, structure: {}, fileBytes: 26 * MB, coverBytes: 0 })).status).toBe(413);
    expect((await call(ADA, 'PUT', `books/${BOOK}/cover`, new Uint8Array(2), 'text/html')).status).toBe(415);
    expect((await call(ADA, 'PUT', `bookmarks/${BOOK}`, { not: 'a list' })).status).toBe(400);
  });

  it('shares its public settings, and refuses everything when it is not configured or nobody is signed in', async () => {
    const get = (path: string) => handle(new Request(`https://unpaged.example/api/${path}`), env);
    const config = await get('config');
    expect(await config.json()).toEqual({ supabaseUrl: 'https://project.supabase.co', publishableKey: 'pk', contactEmail: 'help@example.com' });
    expect((await get('books')).status).toBe(401);
    env.SUPABASE_SECRET_KEY = '';
    expect((await get('config')).status).toBe(503);
    expect((await get('books')).status).toBe(503);
  });
});
