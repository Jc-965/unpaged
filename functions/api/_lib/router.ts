import { authConfig, deleteSignIn, HttpError, verifyUser, type AuthConfig, type AuthEnv, type User } from './auth.ts';
import { listAll, type Kv } from './kv.ts';
import { UserStore, type D1Like, type ProgressRow, type StorageLimits } from './store.ts';

/**
 * The sync API. Each signed-in user has a separate library:
 *   D1   library cards, reading progress, and bookmarks (see store.ts)
 *   KV   users/{user}/file/{book}, users/{user}/cover/{book}, users/{user}/structure/{book}
 * Where two devices race, the newer `updatedAt` wins. Reading settings are intentionally absent:
 * they stay on each device.
 */

export interface Env extends AuthEnv {
  BOOKS: Kv;
  DB: D1Like;
  /** Storage per user in MB. Defaults to 200. */
  USER_STORAGE_MB?: string;
  /** Storage for all users together in MB. Defaults to 900, below the 1 GB of the free KV plan. */
  TOTAL_STORAGE_MB?: string;
}

const MB = 1024 * 1024;
/** KV refuses values above 25 MiB. */
const MAX_FILE_BYTES = 25 * MB;
const MAX_COVER_BYTES = 10 * MB;
const MAX_JSON_BYTES = 2 * MB;
const MAX_CARD_CHARS = 8 * 1024;
/** About 500 bookmarks in one book. */
const MAX_BOOKMARK_BYTES = 100 * 1024;
/** Bookmarks of one user in all books. They are stored in D1, whose free plan has 500 MB for everyone. */
const MAX_USER_BOOKMARK_BYTES = 2 * MB;
/** Deleting an account removes up to three KV keys per book, and one request may use 1,000 KV operations. */
const MAX_BOOKS = 300;
/** Requests per user and day that write to KV. An import needs up to three. */
const MAX_DAILY_WRITES = 300;

const BOOK_ID = /^[0-9a-f]{32}$/;
const COVER_TYPE = /^image\/(avif|bmp|gif|jpeg|png|svg\+xml|webp)$/;

export type Verify = (request: Request, config: AuthConfig) => Promise<User>;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function bytes(buffer: ArrayBuffer, type: string): Response {
  return new Response(buffer, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function limitsOf(env: Env): StorageLimits {
  const mb = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Number(value) : fallback) * MB;
  return { user: mb(env.USER_STORAGE_MB, 200), total: mb(env.TOTAL_STORAGE_MB, 900), books: MAX_BOOKS };
}

async function readBody(request: Request, limit: number): Promise<ArrayBuffer> {
  const tooLarge = () => new HttpError(413, `Uploads here are limited to ${limit / MB} MB`);
  if (Number(request.headers.get('Content-Length') ?? '0') > limit) throw tooLarge();
  // The header can be missing, so the body is also counted while it arrives. This keeps a large
  // upload from filling the Worker's memory.
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

async function readJson(request: Request): Promise<unknown> {
  const buffer = await readBody(request, MAX_JSON_BYTES);
  try {
    return JSON.parse(new TextDecoder().decode(buffer)) as unknown;
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
}

async function readObject(request: Request): Promise<Record<string, unknown>> {
  const value = await readJson(request);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Body must be a JSON object');
  return value as Record<string, unknown>;
}

function toProgressRow(body: Record<string, unknown>, id: string): ProgressRow {
  const row: ProgressRow = {
    bookId: id,
    spine: Number(body.spine),
    offset: Number(body.offset),
    percent: Number(body.percent),
    // A device with a fast clock would otherwise win over every other device until that time arrives.
    updatedAt: Math.min(Number(body.updatedAt), Date.now()),
  };
  if (![row.spine, row.offset, row.percent, row.updatedAt].every(Number.isFinite) || row.updatedAt <= 0) throw new HttpError(400, 'Progress needs spine, offset, percent, and updatedAt');
  if (typeof body.snippet === 'string') row.snippet = body.snippet.slice(0, 200);
  if (typeof body.chapterTitle === 'string') row.chapterTitle = body.chapterTitle.slice(0, 200);
  if (typeof body.device === 'string') row.device = body.device.slice(0, 40);
  return row;
}

const BOOK_FILES = ['file', 'cover', 'structure'] as const;
type BookFile = (typeof BOOK_FILES)[number];

async function route(request: Request, env: Env, config: AuthConfig, user: User, segments: string[]): Promise<Response> {
  const kv = env.BOOKS;
  const store = new UserStore(env.DB, user.id);
  const limits = limitsOf(env);
  const key = (kind: BookFile, id: string) => `users/${user.id}/${kind}/${id}`;
  const [head, id, sub] = segments;
  const route = `${request.method.toUpperCase()} ${[head, id && ':id', sub, ...segments.slice(3)].filter(Boolean).join('/')}`;
  if (id !== undefined && !BOOK_ID.test(id)) throw new HttpError(400, 'Bad book id');

  /** Deletes the files before the records. If that fails, the remaining records still show what is left to delete. */
  const removeBook = async () => {
    for (const kind of BOOK_FILES) await kv.delete(key(kind, id!));
    await store.deleteBook(id!);
  };

  const deleteAccount = async () => {
    await store.closeAccount();
    // A KV listing can miss files from the last minute, so the files of every known book are added.
    const known = (await store.bookIds()).flatMap((book) => BOOK_FILES.map((kind) => key(kind, book)));
    for (const name of new Set([...known, ...(await listAll(kv, `users/${user.id}/`))])) await kv.delete(name);
    await store.deleteEverything();
    await deleteSignIn(config, user.id);
  };

  /**
   * Stores one part of a book. The size is checked again afterwards, because the book or the account
   * can be deleted during the upload.
   */
  const putFile = async (kind: BookFile, buffer: ArrayBuffer, metadata?: { type: string }) => {
    const expected = async () => (await store.sizes(id!))?.[kind] === buffer.byteLength;
    const mismatch = () => new HttpError(409, `The ${kind} does not match the size announced for this book`);
    if (!(await expected())) throw mismatch();
    await kv.put(key(kind, id!), buffer, metadata ? { metadata } : undefined);
    if (!(await expected())) {
      await kv.delete(key(kind, id!));
      throw mismatch();
    }
  };

  const countWrite = async () => {
    if (!(await store.countWrite(MAX_DAILY_WRITES))) throw new HttpError(429, 'You have reached the daily limit for adding and removing books. Try again tomorrow.');
  };

  if (route !== 'DELETE account' && (await store.isClosed())) {
    // The app asks for the status when it opens, which finishes a deletion that was interrupted.
    if (route === 'GET status') await deleteAccount();
    throw new HttpError(401, 'This account was deleted');
  }

  switch (route) {
    case 'GET status':
      return json({ email: user.email, usedBytes: await store.usedBytes(), limitBytes: limits.user });

    case 'DELETE account':
      await deleteAccount();
      return json({ ok: true });

    case 'GET books':
      return json(await store.listBooks());

    case 'GET books/:id': {
      const card = await store.getCard(id!);
      const structure = card ? await kv.get(key('structure', id!), 'json') : null;
      if (!structure) throw new HttpError(404, 'No such book');
      return json({ card, structure });
    }

    // An upload starts here with the book's card and sizes. The file and the cover follow.
    case 'PUT books/:id': {
      const body = await readObject(request);
      const card = body.card as { id?: unknown } | undefined;
      const [file, cover] = [Number(body.fileBytes), Number(body.coverBytes)];
      if (!card || card.id !== id || JSON.stringify(card).length > MAX_CARD_CHARS || !body.structure) throw new HttpError(400, 'Body needs a card for this book and its structure');
      if (!Number.isInteger(file) || file <= 0 || !Number.isInteger(cover) || cover < 0) throw new HttpError(400, 'Body needs fileBytes and coverBytes');
      if (file > MAX_FILE_BYTES || cover > MAX_COVER_BYTES) throw new HttpError(413, `This book is larger than the ${MAX_FILE_BYTES / MB} MB sync limit`);
      await countWrite();
      if (await store.isRemoving(id!)) await removeBook();
      const structure = new TextEncoder().encode(JSON.stringify(body.structure));
      const before = await store.sizes(id!);
      const result = await store.reserveBook(id!, card, { file, cover, structure: structure.byteLength }, limits);
      if (result === 'closed') throw new HttpError(401, 'This account was deleted');
      if (result === 'different-file') throw new HttpError(409, 'The file size does not match this book');
      if (result === 'user-full') throw new HttpError(507, 'Your synced library is full. Remove a book to make room.');
      if (result === 'site-full') throw new HttpError(507, 'This site has no storage left for new books.');
      // An old cover of another size would no longer be counted.
      if (before?.cover && before.cover !== cover) await kv.delete(key('cover', id!));
      await putFile('structure', structure.buffer as ArrayBuffer);
      return json({ ok: true });
    }

    case 'DELETE books/:id':
      if ((await store.sizes(id!)) || (await store.isRemoving(id!))) {
        await countWrite();
        await store.startRemoval(id!);
        await removeBook();
      }
      return json({ ok: true });

    case 'GET books/:id/file':
    case 'GET books/:id/cover': {
      // KV can return a deleted file for up to a minute, so the record decides whether it still exists.
      if (!(await store.sizes(id!))) throw new HttpError(404, 'No such book');
      const { value, metadata } = await kv.getWithMetadata(key(sub as BookFile, id!), 'arrayBuffer');
      if (!value) throw new HttpError(404, `No ${sub} stored`);
      return bytes(value, sub === 'file' ? 'application/epub+zip' : ((metadata as { type?: string } | null)?.type ?? 'image/jpeg'));
    }

    case 'PUT books/:id/cover': {
      const type = request.headers.get('Content-Type') ?? '';
      if (!COVER_TYPE.test(type)) throw new HttpError(415, 'Covers must be images');
      await countWrite();
      await putFile('cover', await readBody(request, MAX_COVER_BYTES), { type });
      return json({ ok: true });
    }

    case 'PUT books/:id/file':
      await countWrite();
      await putFile('file', await readBody(request, MAX_FILE_BYTES));
      await store.markUploaded(id!);
      return json({ ok: true });

    case 'GET progress':
      return json(await store.listProgress());

    case 'GET progress/:id': {
      const row = await store.getProgress(id!);
      if (!row) throw new HttpError(404, 'No progress');
      return json(row);
    }

    case 'PUT progress/:id': {
      const row = await store.putProgress(toProgressRow(await readObject(request), id!));
      if (!row) throw new HttpError(404, 'No such book');
      return json(row);
    }

    case 'GET bookmarks/:id':
      return json(await store.getBookmarks(id!));

    case 'PUT bookmarks/:id': {
      const list = await readJson(request);
      if (!Array.isArray(list)) throw new HttpError(400, 'Body must be a JSON array');
      const data = JSON.stringify(list);
      if (new TextEncoder().encode(data).byteLength > MAX_BOOKMARK_BYTES) throw new HttpError(413, 'This book has too many bookmarks to sync');
      const result = await store.putBookmarks(id!, data, MAX_USER_BOOKMARK_BYTES);
      if (result === 'no-book') throw new HttpError(404, 'No such book');
      if (result === 'full') throw new HttpError(507, 'You have too many bookmarks to sync. Delete some to make room.');
      return json({ ok: true });
    }
  }
  throw new HttpError(404, 'Not found');
}

/** Entry point shared by the Worker, the Pages Function, and the tests. */
export async function handle(request: Request, env: Env, verify: Verify = verifyUser): Promise<Response> {
  const segments = new URL(request.url).pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  try {
    const config = authConfig(env);
    // The browser needs these values before anyone is signed in. The publishable key is public by design.
    if (request.method === 'GET' && segments.join('/') === 'config') {
      return json({ supabaseUrl: config.url, publishableKey: config.publishableKey, contactEmail: config.contactEmail });
    }
    return await route(request, env, config, await verify(request, config), segments);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: 'Something went wrong on the server' }, 500);
  }
}
