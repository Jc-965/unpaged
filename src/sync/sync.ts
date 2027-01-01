import { useSyncExternalStore } from 'react';
import type { BookRecord, BookStructure, BookmarkRecord, ProgressRecord } from '../types.ts';
import { account, chooseAccount, openLibrary } from '../store/account.ts';
import { db, type SettingsRecord } from '../store/db.ts';
import { accessToken, endSession, openSession } from './session.ts';

/**
 * Mirrors the signed-in user's books, reading progress, and bookmarks to the sync API. Settings are
 * per device and never synced. The app never waits on the network to read or write locally. Every
 * push is best effort, and pulls merge by `updatedAt` so the newest device wins. Without an API
 * (local development, a static host) the probe finds nothing and sync stays off.
 */

export type SyncStatus = { contactEmail?: string } & (
  | { state: 'unknown' }
  /** The site has no sync API. */
  | { state: 'off' }
  /** Nobody is signed in. `problem` says why the last attempt failed. */
  | { state: 'available'; problem?: string }
  | { state: 'on'; email: string; usedBytes: number; limitBytes: number; uploading?: string; lastError?: string }
  /** The account's library is on screen, but its session has ended. */
  | { state: 'paused' }
  | { state: 'error'; message: string }
);

let status: SyncStatus = { state: 'unknown' };
const listeners = new Set<() => void>();

function setStatus(next: SyncStatus): void {
  status = status.contactEmail ? { contactEmail: status.contactEmail, ...next } : next;
  for (const l of listeners) l();
}

/** Changes the details of an active session. Does nothing once sync has stopped. */
function updateOn(change: Partial<Extract<SyncStatus, { state: 'on' }>>): void {
  if (status.state === 'on') setStatus({ ...status, ...change });
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getSyncStatus);
}

export function syncOn(): boolean {
  return status.state === 'on';
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function noteError(err: unknown): void {
  updateOn({ lastError: messageOf(err) });
  console.warn('sync:', messageOf(err));
}

/** Sends a request as the signed-in user. Throws the server's message unless the response is ok or listed in `allow`. */
async function api(path: string, init: RequestInit = {}, allow: number[] = []): Promise<Response> {
  const token = await accessToken();
  const res = token
    ? await fetch(`/api/${path}`, { cache: 'no-store', ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } })
    : undefined;
  if (!res || res.status === 401) {
    setStatus({ state: 'paused' });
    throw new Error('Your session has ended');
  }
  if (!res.ok && !allow.includes(res.status)) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `The server answered with status ${res.status}`);
  }
  return res;
}

function putJson(path: string, body: unknown, init: RequestInit = {}, allow: number[] = []): Promise<Response> {
  return api(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...init }, allow);
}

let probe: Promise<void> | undefined;

/** Finds out once whether the site offers sync and who is signed in. Later calls return the same promise. */
export function probeSync(): Promise<void> {
  probe ??= runProbe();
  return probe;
}

async function runProbe(): Promise<void> {
  try {
    const res = await fetch('/api/config', { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (res.status === 404 || !(res.headers.get('Content-Type') ?? '').includes('application/json')) return setStatus({ state: 'off' });
    const config = (await res.json()) as { supabaseUrl: string; publishableKey: string; contactEmail: string; error?: string };
    if (!res.ok) return setStatus({ state: 'error', message: config.error ?? 'Sync is not available' });
    status = { ...status, contactEmail: config.contactEmail };

    const { user, error } = await openSession(config.supabaseUrl, config.publishableKey);
    // The library on screen must belong to the person who is signed in.
    if (user && user.id !== account) {
      chooseAccount(user.id);
      return openLibrary();
    }
    if (!user) return setStatus(account ? { state: 'paused' } : { state: 'available', ...(error ? { problem: error } : {}) });
    setStatus({ state: 'on', email: user.email, usedBytes: 0, limitBytes: 0 });
    await refreshUsage();
  } catch (err) {
    // Offline, or the service is down. The local library keeps working either way.
    if (status.state === 'on') noteError(err);
    else setStatus(account ? { state: 'error', message: messageOf(err) } : { state: 'off' });
  }
}

async function refreshUsage(): Promise<void> {
  const { usedBytes, limitBytes } = (await (await api('status')).json()) as { usedBytes: number; limitBytes: number };
  updateOn({ usedBytes, limitBytes });
}

/* ---------- books ---------- */

/** Covers in EPUB files sometimes have a type that no standard defines. */
const COVER_TYPES: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-png': 'image/png', 'image/svg': 'image/svg+xml' };
const SYNCED_COVERS = /^image\/(avif|bmp|gif|jpeg|png|svg\+xml|webp)$/;

/** The cover as the server accepts it, or undefined when the book syncs without one. */
function coverForUpload(book: BookRecord): BookRecord['cover'] {
  if (!book.cover) return undefined;
  const given = book.cover.type.toLowerCase();
  const type = COVER_TYPES[given] ?? given;
  return SYNCED_COVERS.test(type) && book.cover.data.byteLength <= 10 * 1024 * 1024 ? { data: book.cover.data, type } : undefined;
}

/** Uploads a stored book and marks it as synced. Returns false when it stays on this device only. */
export async function uploadBook(id: string): Promise<boolean> {
  if (!syncOn()) return false;
  const [book, structure, file] = await Promise.all([db.books.get(id), db.structure.get(id), db.files.get(id)]);
  if (!book || !structure || !file) return false;
  updateOn({ uploading: id });
  try {
    const { cover: _cover, synced: _synced, removedElsewhere: _removed, bookmarksPending: _pending, ...card } = book;
    const cover = coverForUpload(book);
    await putJson(`books/${id}`, {
      card,
      structure: { spine: structure.spine, toc: structure.toc },
      fileBytes: file.data.byteLength,
      coverBytes: cover?.data.byteLength ?? 0,
    });
    if (cover) await api(`books/${id}/cover`, { method: 'PUT', headers: { 'Content-Type': cover.type }, body: cover.data });
    await api(`books/${id}/file`, { method: 'PUT', headers: { 'Content-Type': 'application/epub+zip' }, body: file.data });
    // The server only accepts bookmarks for a stored book, so any that exist are sent next.
    await db.books.update(id, { synced: true, removedElsewhere: false, bookmarksPending: true });
    await refreshUsage();
    return true;
  } catch (err) {
    noteError(err);
    return false;
  } finally {
    updateOn({ uploading: undefined });
  }
}

/**
 * Removals are kept in the account's database until the server has confirmed them. Otherwise a book
 * that was removed while offline would be downloaded again.
 */
const REMOVED = 'removed:';

export function removalRecord(id: string): SettingsRecord {
  return { key: REMOVED + id, value: {} };
}

export async function cancelRemoval(id: string): Promise<void> {
  if (account) await db.settings.delete(REMOVED + id);
}

async function pendingRemovals(): Promise<string[]> {
  const keys = (await db.settings.where('key').startsWith(REMOVED).primaryKeys()) as string[];
  return keys.map((key) => key.slice(REMOVED.length));
}

/** Tells the server about removed books. Those that fail are sent again with the next sync. */
export async function sendRemovals(): Promise<void> {
  if (!syncOn()) return;
  try {
    for (const id of await pendingRemovals()) {
      await api(`books/${id}`, { method: 'DELETE' });
      await cancelRemoval(id);
    }
    await refreshUsage();
  } catch (err) {
    noteError(err);
  }
}

async function downloadCard(id: string): Promise<void> {
  const res = await api(`books/${id}`, {}, [404]);
  if (!res.ok) return;
  const { card, structure } = (await res.json()) as { card: BookRecord; structure: Pick<BookStructure, 'spine' | 'toc'> };
  const record: BookRecord = { ...card, synced: true };
  const cover = await api(`books/${id}/cover`, {}, [404]);
  if (cover.ok) record.cover = { data: await cover.arrayBuffer(), type: cover.headers.get('Content-Type') ?? 'image/jpeg' };
  await db.transaction('rw', db.books, db.structure, async () => {
    await db.books.put(record);
    await db.structure.put({ bookId: id, spine: structure.spine, toc: structure.toc });
  });
}

let syncing: Promise<void> | undefined;

/**
 * Brings the local library and the account together: cards for books from other devices are
 * downloaded, books that never reached the server are uploaded, and the newer progress wins. A
 * book's file is downloaded when it is opened (see `ensureBookFile`).
 */
export function syncLibrary(): Promise<void> {
  syncing ??= runSyncLibrary()
    .catch(noteError)
    .finally(() => {
      syncing = undefined;
    });
  return syncing;
}

/** Like `syncLibrary`, but starts again when a sync is already running, so that it includes the latest changes. */
export async function syncLatest(): Promise<void> {
  await syncing;
  await syncLibrary();
}

async function runSyncLibrary(): Promise<void> {
  if (!syncOn()) return;
  await sendRemovals();
  const removed = new Set(await pendingRemovals());
  // Read before asking the server. A book that finishes uploading in between is not in its answer.
  const syncedBefore = new Set((await db.books.toArray()).filter((b) => b.synced).map((b) => b.id));
  const cards = (await (await api('books')).json()) as BookRecord[];
  const remote = new Set(cards.map((c) => c.id).filter((id) => !removed.has(id)));
  for (const id of remote) {
    const local = await db.books.get(id);
    if (!local) await downloadCard(id);
    else if (!local.synced) await db.books.update(id, { synced: true, removedElsewhere: false });
  }
  for (const book of await db.books.toArray()) {
    if (remote.has(book.id)) continue;
    if (syncedBefore.has(book.id)) await db.books.update(book.id, { synced: false, removedElsewhere: true });
    else if (!book.synced && !book.removedElsewhere) await uploadBook(book.id);
  }
  for (const book of await db.books.toArray()) {
    if (book.synced && book.bookmarksPending) await syncBookmarks(book.id);
  }
  await syncProgress();
}

/** Downloads and stores the EPUB for a book that was imported on another device. */
export async function ensureBookFile(id: string): Promise<ArrayBuffer | undefined> {
  const existing = await db.files.get(id);
  if (existing) return existing.data;
  await probeSync();
  if (!syncOn()) return undefined;
  const res = await api(`books/${id}/file`, {}, [404]);
  if (!res.ok) return undefined;
  const data = await res.arrayBuffer();
  await db.files.put({ bookId: id, data });
  return data;
}

/* ---------- progress ---------- */

/**
 * Push policy: a chapter change is pushed at once, otherwise at most one push per interval
 * with the latest record winning, plus an immediate push when the page hides or the reader
 * leaves. A push that fails is kept and retried on the next opportunity.
 */
const PROGRESS_INTERVAL_MS = 20_000;
let pendingProgress: ProgressRecord | undefined;
let progressTimer: ReturnType<typeof setTimeout> | undefined;
let lastProgressPush = 0;
let lastPushed: { bookId: string; spine: number } | undefined;

async function sendProgress(record: ProgressRecord, keepalive = false): Promise<void> {
  try {
    // The server answers 404 for a book that is not in the account. Its position stays in this browser.
    const res = await putJson(`progress/${record.bookId}`, record, { keepalive }, [404]);
    lastProgressPush = Date.now();
    lastPushed = { bookId: record.bookId, spine: record.spine };
    if (!res.ok) return;
    updateOn({ lastError: undefined });
    await db.progress.where({ bookId: record.bookId }).modify((row) => {
      if (row.updatedAt === record.updatedAt) row.sent = true;
    });
  } catch (err) {
    // Keep the record so the next push or flush retries it.
    if (!pendingProgress || pendingProgress.updatedAt <= record.updatedAt) pendingProgress = record;
    noteError(err);
  }
}

export function pushProgress(record: ProgressRecord, immediate = false): void {
  if (!syncOn()) return;
  pendingProgress = record;
  if (progressTimer) {
    clearTimeout(progressTimer);
    progressTimer = undefined;
  }
  const chapterChanged = !lastPushed || lastPushed.bookId !== record.bookId || lastPushed.spine !== record.spine;
  const due = lastProgressPush + PROGRESS_INTERVAL_MS - Date.now();
  if (immediate || chapterChanged || due <= 0) {
    pendingProgress = undefined;
    void sendProgress(record, immediate);
    return;
  }
  progressTimer = setTimeout(() => {
    progressTimer = undefined;
    const next = pendingProgress;
    pendingProgress = undefined;
    if (next) void sendProgress(next);
  }, due);
}

/** Sends any held progress record now. Used when the page hides. */
export function flushSyncNow(): void {
  if (!pendingProgress) return;
  const next = pendingProgress;
  pendingProgress = undefined;
  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = undefined;
  void sendProgress(next, true);
}

export async function pullProgress(id: string): Promise<ProgressRecord | undefined> {
  if (!syncOn()) return undefined;
  try {
    const res = await api(`progress/${id}`, {}, [404]);
    return res.ok ? { ...((await res.json()) as ProgressRecord), sent: true } : undefined;
  } catch (err) {
    noteError(err);
    return undefined;
  }
}

/** Stores every remote position that is newer than the local one, and sends those that are newer here. */
export async function syncProgress(): Promise<void> {
  if (!syncOn()) return;
  const rows = (await (await api('progress')).json()) as ProgressRecord[];
  const remote = new Map(rows.map((row) => [row.bookId, row]));
  for (const row of rows) {
    const local = await db.progress.get(row.bookId);
    // An equal time means that the server has this position, even if the page closed before noting it.
    if (!local || local.updatedAt <= row.updatedAt) await db.progress.put({ ...row, sent: true });
  }
  const synced = new Set((await db.books.toArray()).filter((b) => b.synced).map((b) => b.id));
  for (const local of await db.progress.toArray()) {
    if (!local.sent && synced.has(local.bookId) && local.updatedAt > (remote.get(local.bookId)?.updatedAt ?? 0)) await sendProgress(local);
  }
}

/* ---------- bookmarks ---------- */

/** Replaces the server's bookmarks of a book with the local ones. */
export async function pushBookmarks(id: string): Promise<void> {
  if (!syncOn()) return;
  try {
    const list = await db.bookmarks.where('bookId').equals(id).toArray();
    const res = await putJson(`bookmarks/${id}`, list.map(({ id: _id, ...rest }) => rest), {}, [404]);
    if (res.ok) await db.books.update(id, { bookmarksPending: false });
  } catch (err) {
    noteError(err);
  }
}

/**
 * Adds the server's bookmarks to the local ones, and sends the result when there are unsent changes.
 * A bookmark that was deleted while offline can come back this way, but none is lost.
 */
export async function syncBookmarks(id: string): Promise<void> {
  if (!syncOn()) return;
  try {
    const remote = (await (await api(`bookmarks/${id}`)).json()) as Omit<BookmarkRecord, 'id'>[];
    const local = await db.bookmarks.where('bookId').equals(id).toArray();
    const seen = new Set(local.map((b) => `${b.spine}:${b.offset}`));
    const missing = remote.filter((b) => b && typeof b.spine === 'number' && !seen.has(`${b.spine}:${b.offset}`));
    if (missing.length > 0) await db.bookmarks.bulkAdd(missing.map((b) => ({ ...b, bookId: id })));
  } catch (err) {
    return noteError(err);
  }
  if ((await db.books.get(id))?.bookmarksPending) await pushBookmarks(id);
}

/* ---------- account ---------- */

/** What would be lost with this browser's copy of the library, as book titles. */
export interface UnsyncedWork {
  /** Books that are only on this device. */
  books: string[];
  /** Books with progress or bookmarks that the server does not have yet. */
  changes: string[];
}

/** Tries to sync everything once more and returns what is still missing on the server. */
export async function finishSync(): Promise<UnsyncedWork> {
  flushSyncNow();
  await syncLatest();
  const unsent = new Set((await db.progress.toArray()).filter((p) => !p.sent).map((p) => p.bookId));
  const books = await db.books.toArray();
  return {
    books: books.filter((b) => !b.synced).map((b) => b.title),
    changes: books.filter((b) => b.synced && (b.bookmarksPending || unsent.has(b.id))).map((b) => b.title),
  };
}

/** Ends the session and removes the account's library from this browser. */
export async function signOut(): Promise<void> {
  await endSession();
  // Other tabs close the library as soon as the choice changes, so none of them writes to it again.
  chooseAccount(undefined);
  await db.delete();
  openLibrary();
}

/** Deletes the account and everything stored for it, on the server and in this browser. */
export async function deleteAccount(): Promise<void> {
  await api('account', { method: 'DELETE' });
  await signOut();
}
