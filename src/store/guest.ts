import { db, deviceDb } from './db.ts';

/**
 * Ids of the books that were imported in this browser before signing in and can move to the account.
 * A book without its file cannot be uploaded, so it only counts when the account already has it.
 */
async function movableIds(): Promise<string[]> {
  if (db === deviceDb) return [];
  const ids = (await deviceDb.books.toCollection().primaryKeys()) as string[];
  const withFile = new Set((await deviceDb.files.toCollection().primaryKeys()) as string[]);
  const inAccount = new Set((await db.books.toCollection().primaryKeys()) as string[]);
  return ids.filter((id) => withFile.has(id) || inAccount.has(id));
}

export async function guestBookCount(): Promise<number> {
  return (await movableIds()).length;
}

/**
 * Moves the library that was built before signing in to the account's library. A book that the
 * account already has keeps the newer progress and all bookmarks. The next sync uploads the rest.
 */
export async function moveGuestLibrary(): Promise<void> {
  for (const id of await movableIds()) {
    const [book, structure, file, progress, bookmarks] = await Promise.all([
      deviceDb.books.get(id),
      deviceDb.structure.get(id),
      deviceDb.files.get(id),
      deviceDb.progress.get(id),
      deviceDb.bookmarks.where('bookId').equals(id).toArray(),
    ]);
    if (!book) continue;
    await db.transaction('rw', [db.books, db.structure, db.files, db.progress, db.bookmarks], async () => {
      if (!(await db.books.get(id))) {
        await db.books.put(book);
        if (structure) await db.structure.put(structure);
      }
      if (file && !(await db.files.get(id))) await db.files.put(file);
      const current = await db.progress.get(id);
      if (progress && (!current || current.updatedAt < progress.updatedAt)) await db.progress.put(progress);
      const known = new Set((await db.bookmarks.where('bookId').equals(id).toArray()).map((b) => `${b.spine}:${b.offset}`));
      await db.bookmarks.bulkAdd(bookmarks.filter((b) => !known.has(`${b.spine}:${b.offset}`)).map(({ id: _id, ...rest }) => rest));
      await db.books.update(id, { bookmarksPending: true });
    });
    // The original is deleted only after its copy is complete.
    await deviceDb.transaction('rw', [deviceDb.books, deviceDb.structure, deviceDb.files, deviceDb.progress, deviceDb.bookmarks], async () => {
      await deviceDb.books.delete(id);
      await deviceDb.structure.delete(id);
      await deviceDb.files.delete(id);
      await deviceDb.progress.delete(id);
      await deviceDb.bookmarks.where('bookId').equals(id).delete();
    });
  }
}
