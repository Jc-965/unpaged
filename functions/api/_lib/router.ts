import { AccessError, verifyAccess, type AccessEnv, type Identity } from './access.ts';
import { listAll, type Kv } from './kv.ts';

/**
 * The sync API. Every value is one KV key, so devices overwrite whole records and the newer
 * `updatedAt` wins where two devices race. Keys:
 *   meta:{id}       book card (without cover bytes) and structure
 *   cover:{id}      cover bytes, content type in metadata
 *   file:{id}       the EPUB bytes
 *   progress:{id}   ProgressRecord
 *   bookmarks:{id}  BookmarkRecord[]
 *   settings:{key}  { value, updatedAt } for "global" or "book:{id}"
 */

export interface Env extends AccessEnv {
  BOOKS: Kv;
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

/** Stores `incoming` under `key` unless the stored record is newer. Returns the winner. */
async function putNewer(kv: Kv, key: string, incoming: Record<string, unknown>): Promise<Record<string, unknown>> {
  const current = (await kv.get(key, 'json')) as Record<string, unknown> | null;
  if (current && stamp(current) > stamp(incoming)) return current;
  await kv.put(key, JSON.stringify(incoming));
  return incoming;
}

async function route(request: Request, env: Env, who: Identity, segments: string[]): Promise<Response> {
  const kv = env.BOOKS;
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
        await Promise.all([`meta:${id}`, `cover:${id}`, `file:${id}`, `progress:${id}`, `bookmarks:${id}`, `settings:book:${id}`].map((k) => kv.delete(k)));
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
      const keys = await listAll(kv, 'progress:');
      const rows = await Promise.all(keys.map((k) => kv.get(k, 'json')));
      return json(rows.filter(Boolean));
    }
    if (!id || !ID.test(id) || segments.length !== 2) return error(400, 'Bad book id');
    if (method === 'GET') {
      const row = await kv.get(`progress:${id}`, 'json');
      return row ? json(row) : error(404, 'No progress');
    }
    if (method === 'PUT') {
      const body = await readJson(request);
      if (body.bookId !== id) return error(400, 'bookId does not match the path');
      return json(await putNewer(kv, `progress:${id}`, body));
    }
    return error(405, 'Method not allowed');
  }

  if (head === 'bookmarks') {
    if (!id || !ID.test(id) || segments.length !== 2) return error(400, 'Bad book id');
    if (method === 'GET') return json((await kv.get(`bookmarks:${id}`, 'json')) ?? []);
    if (method === 'PUT') {
      const list = await readJsonArray(request);
      await kv.put(`bookmarks:${id}`, JSON.stringify(list));
      return json({ ok: true, count: list.length });
    }
    return error(405, 'Method not allowed');
  }

  if (head === 'settings') {
    if (segments.length === 1) {
      if (method !== 'GET') return error(405, 'Method not allowed');
      const keys = await listAll(kv, 'settings:');
      const out: Record<string, unknown> = {};
      await Promise.all(
        keys.map(async (k) => {
          out[k.slice('settings:'.length)] = await kv.get(k, 'json');
        }),
      );
      return json(out);
    }
    // Keys are "global" or "book:{id}", so the path has two or three segments.
    const key = segments.slice(1).join(':');
    if (key !== 'global' && !/^book:[0-9a-f]{32}$/.test(key)) return error(400, 'Bad settings key');
    if (method === 'GET') {
      const row = await kv.get(`settings:${key}`, 'json');
      return row ? json(row) : error(404, 'No settings');
    }
    if (method === 'PUT') {
      const body = await readJson(request);
      if (!body.value || typeof body.value !== 'object') return error(400, 'Body needs value');
      return json(await putNewer(kv, `settings:${key}`, { value: body.value, updatedAt: stamp(body) || Date.now() }));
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
