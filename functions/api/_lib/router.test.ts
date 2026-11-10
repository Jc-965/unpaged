// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Identity } from './access.ts';
import { FakeD1 } from './fake-d1.ts';
import { FakeKv } from './fake-kv.ts';
import { handle, type Env } from './router.ts';

const ID_A = 'a'.repeat(32);
const ID_B = 'b'.repeat(32);
const allow = async (): Promise<Identity> => ({ email: 'me@example.com' });

function env(withD1 = false): Env {
  const e: Env = { BOOKS: new FakeKv(), ACCESS_TEAM_DOMAIN: 'team', ACCESS_AUD: 'aud' };
  if (withD1) e.DB = new FakeD1();
  return e;
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`https://reader.pages.dev${path}`, init);
}

const jsonInit = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
// Worker types give Response.json() an unknown result; the tests know the shapes they asked for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = async (res: Response): Promise<any> => res.json();

describe('sync router', () => {
  it('reports status for the signed-in identity', async () => {
    const res = await handle(req('/api/status'), env(), allow);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, email: 'me@example.com' });
  });

  it('stores and lists books, serves files and covers, and deletes everything for a book', async () => {
    const e = env();
    const meta = { card: { id: ID_A, title: 'A', author: 'x', spineCount: 3, totalChars: 10 }, structure: { spine: [], toc: [] } };
    expect((await handle(req(`/api/books/${ID_A}`, jsonInit('PUT', meta)), e, allow)).status).toBe(200);
    const file = new Uint8Array([1, 2, 3, 4]).buffer;
    expect((await handle(req(`/api/books/${ID_A}/file`, { method: 'PUT', body: file, headers: { 'Content-Type': 'application/epub+zip' } }), e, allow)).status).toBe(200);
    expect((await handle(req(`/api/books/${ID_A}/cover`, { method: 'PUT', body: new Uint8Array([9]).buffer, headers: { 'Content-Type': 'image/png' } }), e, allow)).status).toBe(200);
    await handle(req(`/api/progress/${ID_A}`, jsonInit('PUT', { bookId: ID_A, spine: 1, offset: 2, percent: 3, updatedAt: 5 })), e, allow);

    const list = await (await handle(req('/api/books'), e, allow)).json();
    expect(list).toEqual([meta.card]);
    const full = await read(await handle(req(`/api/books/${ID_A}`), e, allow));
    expect(full.card).toEqual(meta.card);
    expect(full.structure).toEqual(meta.structure);

    const fileRes = await handle(req(`/api/books/${ID_A}/file`), e, allow);
    expect(fileRes.headers.get('Content-Type')).toBe('application/epub+zip');
    expect(new Uint8Array(await fileRes.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    const coverRes = await handle(req(`/api/books/${ID_A}/cover`), e, allow);
    expect(coverRes.headers.get('Content-Type')).toBe('image/png');

    expect((await handle(req(`/api/books/${ID_A}`, { method: 'DELETE' }), e, allow)).status).toBe(200);
    expect((await handle(req(`/api/books/${ID_A}`), e, allow)).status).toBe(404);
    expect((await handle(req(`/api/books/${ID_A}/file`), e, allow)).status).toBe(404);
    expect((await handle(req(`/api/progress/${ID_A}`), e, allow)).status).toBe(404);
  });

  it.each([
    ['KV', false],
    ['D1', true],
  ])('keeps the newer progress record when devices race (%s)', async (_name, withD1) => {
    const e = env(withD1 as boolean);
    const newer = { bookId: ID_A, spine: 5, offset: 0, percent: 50, updatedAt: 200 };
    const older = { bookId: ID_A, spine: 2, offset: 0, percent: 20, updatedAt: 100 };
    await handle(req(`/api/progress/${ID_A}`, jsonInit('PUT', newer)), e, allow);
    const res = await handle(req(`/api/progress/${ID_A}`, jsonInit('PUT', older)), e, allow);
    expect(await res.json()).toEqual(newer);
    expect(await (await handle(req(`/api/progress/${ID_A}`), e, allow)).json()).toEqual(newer);
    await handle(req(`/api/progress/${ID_B}`, jsonInit('PUT', { ...older, bookId: ID_B, device: 'phone' })), e, allow);
    const all = await read(await handle(req('/api/progress'), e, allow));
    expect(all.map((r: { bookId: string }) => r.bookId).sort()).toEqual([ID_A, ID_B]);
    expect(all.find((r: { bookId: string }) => r.bookId === ID_B).device).toBe('phone');
    expect((await handle(req(`/api/progress/${ID_A}`, jsonInit('PUT', { ...older, bookId: ID_B })), e, allow)).status).toBe(400);
    expect((await handle(req(`/api/progress/${ID_A}`, jsonInit('PUT', { bookId: ID_A, spine: 'x' })), e, allow)).status).toBe(400);
    // Deleting the book clears its progress in the store.
    await handle(req(`/api/books/${ID_A}`, { method: 'DELETE' }), e, allow);
    expect((await handle(req(`/api/progress/${ID_A}`), e, allow)).status).toBe(404);
  });

  it.each([
    ['KV', false],
    ['D1', true],
  ])('stores bookmarks per book and has no settings routes (%s)', async (_name, withD1) => {
    const e = env(withD1 as boolean);
    await handle(req(`/api/bookmarks/${ID_A}`, jsonInit('PUT', [{ spine: 1, offset: 2, snippet: 's', createdAt: 1 }])), e, allow);
    expect(await (await handle(req(`/api/bookmarks/${ID_A}`), e, allow)).json()).toHaveLength(1);
    expect(await (await handle(req(`/api/bookmarks/${ID_B}`), e, allow)).json()).toEqual([]);
    expect((await handle(req('/api/settings'), e, allow)).status).toBe(404);
  });

  it('moves progress and bookmarks saved under KV into D1 on first read', async () => {
    const e = env(true);
    const legacy = { bookId: ID_A, spine: 9, offset: 9, percent: 9, updatedAt: 500 };
    await e.BOOKS.put(`progress:${ID_A}`, JSON.stringify(legacy));
    await e.BOOKS.put(`bookmarks:${ID_A}`, JSON.stringify([{ spine: 1, offset: 1, snippet: 'old', createdAt: 1 }]));
    expect(await read(await handle(req(`/api/progress/${ID_A}`), e, allow))).toEqual(legacy);
    expect(await e.BOOKS.get(`progress:${ID_A}`, 'json')).toBeNull();
    // A push older than the legacy row must not win over it.
    const older = { bookId: ID_A, spine: 1, offset: 1, percent: 1, updatedAt: 100 };
    await e.BOOKS.put(`progress:${ID_B}`, JSON.stringify({ ...legacy, bookId: ID_B }));
    expect(await read(await handle(req(`/api/progress/${ID_B}`, jsonInit('PUT', { ...older, bookId: ID_B })), e, allow))).toMatchObject({ spine: 9 });
    expect((await read(await handle(req('/api/progress'), e, allow))).length).toBe(2);
    expect(await read(await handle(req(`/api/bookmarks/${ID_A}`), e, allow))).toHaveLength(1);
    expect(await e.BOOKS.get(`bookmarks:${ID_A}`, 'json')).toBeNull();
  });

  it('rejects bad ids, unknown routes, wrong methods, and oversized uploads', async () => {
    const e = env();
    expect((await handle(req('/api/books/not-an-id'), e, allow)).status).toBe(400);
    expect((await handle(req('/api/nothing'), e, allow)).status).toBe(404);
    expect((await handle(req('/api/status', { method: 'POST' }), e, allow)).status).toBe(405);
    const big = req(`/api/books/${ID_A}/file`, { method: 'PUT', body: new Uint8Array(8).buffer, headers: { 'Content-Length': String(30 * 1024 * 1024) } });
    expect((await handle(big, e, allow)).status).toBe(413);
  });

  it('turns access failures into their HTTP status and refuses when unconfigured', async () => {
    const e = env();
    const denied = await handle(req('/api/status'), e, async () => {
      const { AccessError } = await import('./access.ts');
      throw new AccessError(401, 'Not signed in');
    });
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: 'Not signed in' });
    const unconfigured = await handle(req('/api/status'), { BOOKS: new FakeKv() });
    expect(unconfigured.status).toBe(503);
  });
});
