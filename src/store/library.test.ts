import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { hasFixture } from '../test/fixtures.ts';
import { db } from './db.ts';
import { getBookStructure, importEpub, listBooks, listProgress, removeBook } from './library.ts';

const file = () => new Blob([readFileSync(resolve(process.cwd(), 'fixtures', 'authors-pov.epub'))]);

describe.skipIf(!hasFixture('authors-pov.epub'))('library', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('imports a book, computes a stable id, and detects duplicates', async () => {
    const first = await importEpub(file());
    expect(first.duplicate).toBe(false);
    expect(first.book.id).toMatch(/^[0-9a-f]{32}$/);
    expect(first.book.title).toBe("The Author's POV");
    expect(first.book.spineCount).toBeGreaterThan(800);
    expect(first.book.totalChars).toBeGreaterThan(1_000_000);
    expect(first.book.cover?.type).toBe('image/jpeg');
    expect(first.book.cover?.data.byteLength).toBeGreaterThan(1000);
    const structure = (await getBookStructure(first.book.id))!;
    expect(structure.spine.length).toBe(first.book.spineCount);
    expect(structure.spine[400]!.title).toMatch(/Chapter 399/);
    expect(structure.toc.length).toBeGreaterThan(0);

    const second = await importEpub(file());
    expect(second.duplicate).toBe(true);
    expect(second.book.id).toBe(first.book.id);
    expect((await listBooks()).length).toBe(1);
    expect((await db.files.get(first.book.id))!.data.byteLength).toBe(4607122);
  }, 30_000);

  it('stores the file for a book that exists without one, as after a pull from another device', async () => {
    const { book } = await importEpub(file());
    await db.files.delete(book.id);
    expect(await db.files.get(book.id)).toBeUndefined();
    const again = await importEpub(file());
    expect(again.duplicate).toBe(true);
    expect((await db.files.get(book.id))!.data.byteLength).toBe(4607122);
  }, 30_000);

  it('removes a book and its dependents', async () => {
    const { book } = await importEpub(file());
    await db.progress.put({ bookId: book.id, spine: 3, offset: 10, percent: 1, updatedAt: 1 });
    await db.bookmarks.add({ bookId: book.id, spine: 3, offset: 10, snippet: 's', createdAt: 1 });
    await db.settings.put({ key: `book:${book.id}`, value: { fontSize: 20 } });
    await removeBook(book.id);
    expect(await listBooks()).toEqual([]);
    expect(await db.files.get(book.id)).toBeUndefined();
    expect(await getBookStructure(book.id)).toBeUndefined();
    expect((await listProgress()).size).toBe(0);
    expect(await db.bookmarks.count()).toBe(0);
    expect(await db.settings.get(`book:${book.id}`)).toBeUndefined();
  }, 30_000);
});
