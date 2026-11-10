import { AccessError, verifyAccess, type AccessEnv, type Identity } from './access.ts';
import { listAll, type Kv } from './kv.ts';
import { D1SyncStore, KvSyncStore, type D1Like, type ProgressRow, type SyncStore } from './store.ts';

/**
 * The sync API. Books live in KV, one key per value:
 *   meta:{id}       book card (without cover bytes) and structure
 *   cover:{id}      cover bytes, content type in metadata
 *   file:{id}       the EPUB bytes
 * Progress and bookmarks go through a SyncStore: D1 when the DB binding exists (strongly
 * consistent, so a position saved on one device is visible on the next read anywhere), else KV.
 * Where two devices race, the newer `updatedAt` wins. Reading settings are intentionally absent:
 * they stay on each device.
 */

export interface Env extends AccessEnv {
  BOOKS: Kv;
  DB?: D1Like;
}

function storeFor(env: Env): SyncStore {
  return env.DB ? new D1SyncStore(env.DB, env.BOOKS) : new KvSyncStore(env.BOOKS);
}

/** KV refuses values above 25 MiB. */
const MAX_BYTES = 25 * 1024 * 1024;
const ID = /^[0-9a-f]{32}$/;

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function error(status: number, message: string): Response {
  return json({ error: message }, status);
}

function bytes(buffer: ArrayBuffer, type: string): Response {
  return new Response(buffer, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });
}

async function readBody(request: Request): Promise<ArrayBuffer> {
  const length = Number(request.headers.get('Content-Length') ?? '0');
  if (length > MAX_BYTES) throw new AccessError(413, 'File is larger than the 25 MB storage limit');
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) throw new AccessError(413, 'File is larger than the 25 MB storage limit');
  return buffer;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = (await request.json()) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new AccessError(400, 'Body must be a JSON object');
  }
}

async function readJsonArray(request: Request): Promise<unknown[]> {
  try {
    const value = (await request.json()) as unknown;
    if (!Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new AccessError(400, 'Body must be a JSON array');
  }
}

function stamp(record: Record<string, unknown>): number {
  return typeof record.updatedAt === 'number' ? record.updatedAt : 0;
}

function toProgressRow(body: Record<string, unknown>, id: string): ProgressRow {
  const row: ProgressRow = {
    bookId: id,
    spine: Number(body.spine),
    offset: Number(body.offset),
    percent: Number(body.percent),
    updatedAt: stamp(body),
  };
  if (![row.spine, row.offset, row.percent].every(Number.isFinite) || row.updatedAt <= 0) throw new AccessError(400, 'Progress needs spine, offset, percent, and updatedAt');
  if (typeof body.snippet === 'string') row.snippet = body.snippet.slice(0, 200);
  if (typeof body.chapterTitle === 'string') row.chapterTitle = body.chapterTitle.slice(0, 200);
  if (typeof body.device === 'string') row.device = body.device.slice(0, 40);
  return row;
}

async function route(request: Request, env: Env, who: Identity, segments: string[]): Promise<Response> {
  const kv = env.BOOKS;
  const store = storeFor(env);
  const method = request.method.toUpperCase();
  const [head, id, sub] = segments;

  if (head === 'status' && segments.length === 1) {
    if (method !== 'GET') return error(405, 'Method not allowed');
    return json({ ok: true, email: who.email });
  }

  if (head === 'books') {
    if (segments.length === 1) {
      if (method !== 'GET') return error(405, 'Method not allowed');
      const keys = await listAll(kv, 'meta:');
      const metas = await Promise.all(keys.map((k) => kv.get(k, 'json') as Promise<Record<string, unknown> | null>));
      return json(metas.filter((m): m is Record<string, unknown> => !!m).map((m) => m.card));
    }
    if (!id || !ID.test(id)) return error(400, 'Bad book id');
    if (segments.length === 2) {
      if (method === 'GET') {
        const meta = await kv.get(`meta:${id}`, 'json');
        return meta ? json(meta) : error(404, 'No such book');
      }
      if (method === 'PUT') {
        const body = await readJson(request);
        if (!body.card || !body.structure) return error(400, 'Body needs card and structure');
        await kv.put(`meta:${id}`, JSON.stringify({ card: body.card, structure: body.structure, updatedAt: Date.now() }));
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        await Promise.all([...[`meta:${id}`, `cover:${id}`, `file:${id}`].map((k) => kv.delete(k)), store.deleteBook(id)]);
        return json({ ok: true });
      }
      return error(405, 'Method not allowed');
    }
    if (segments.length === 3 && (sub === 'file' || sub === 'cover')) {
      const key = `${sub}:${id}`;
      if (method === 'GET') {
        const { value, metadata } = await kv.getWithMetadata(key, 'arrayBuffer');
        if (!value) return error(404, `No ${sub} stored`);
        const type = (metadata as { type?: string } | null)?.type ?? (sub === 'file' ? 'application/epub+zip' : 'image/jpeg');
        return bytes(value, type);
      }
      if (method === 'PUT') {
        const buffer = await readBody(request);
        const type = request.headers.get('Content-Type') ?? (sub === 'file' ? 'application/epub+zip' : 'application/octet-stream');
        await kv.put(key, buffer, { metadata: { type } });
        return json({ ok: true, bytes: buffer.byteLength });
      }
      return error(405, 'Method not allowed');
    }
    return error(404, 'Not found');
  }

  if (head === 'progress') {
    if (segments.length === 1) {
      if (method !== 'GET') return error(405, 'Method not allowed');
      return json(await store.listProgress());
    }
    if (!id || !ID.test(id) || segments.length !== 2) return error(400, 'Bad book id');
    if (method === 'GET') {
      const row = await store.getProgress(id);
      return row ? json(row) : error(404, 'No progress');
    }
    if (method === 'PUT') {
      const body = await readJson(request);
      if (body.bookId !== id) return error(400, 'bookId does not match the path');
      return json(await store.putProgress(toProgressRow(body, id)));
    }
    return error(405, 'Method not allowed');
  }

  if (head === 'bookmarks') {
    if (!id || !ID.test(id) || segments.length !== 2) return error(400, 'Bad book id');
    if (method === 'GET') return json(await store.getBookmarks(id));
    if (method === 'PUT') {
      const list = await readJsonArray(request);
      await store.putBookmarks(id, list);
      return json({ ok: true, count: list.length });
    }
    return error(405, 'Method not allowed');
  }

  return error(404, 'Not found');
}

/** Entry point shared by the Pages Function and the tests. */
export async function handle(request: Request, env: Env, verify: typeof verifyAccess = verifyAccess): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  try {
    const who = await verify(request, env);
    return await route(request, env, who, segments);
  } catch (err) {
    if (err instanceof AccessError) return error(err.status, err.message);
    return error(500, err instanceof Error ? err.message : 'Internal error');
  }
}
