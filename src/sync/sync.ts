import { useSyncExternalStore } from 'react';
import type { BookRecord, BookStructure, BookmarkRecord, ProgressRecord } from '../types.ts';
import { db } from '../store/db.ts';

/**
 * Mirrors the local library to the sync API when one is reachable. The app never waits on the
 * network to read or write locally. Every push is best effort, and pulls merge by `updatedAt` so
 * the newest device wins. Without an API (local development, the production preview) the probe
 * sees a 404 and sync stays off.
 */

export type SyncStatus =
  | { state: 'unknown' }
  | { state: 'off' }
  | { state: 'on'; email: string; lastError?: string }
  | { state: 'signed-out' }
  | { state: 'error'; message: string };

let status: SyncStatus = { state: 'unknown' };
const listeners = new Set<() => void>();

function setStatus(next: SyncStatus): void {
  status = next;
  for (const l of listeners) l();
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSyncStatus,
  );
}

export function syncOn(): boolean {
  return status.state === 'on';
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`/api/${path}`, { credentials: 'same-origin', cache: 'no-store', ...init });
  if (res.status === 401 || res.status === 403) setStatus({ state: 'signed-out' });
  return res;
}

function noteError(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (status.state === 'on') setStatus({ ...status, lastError: message });
  console.warn('sync:', message);
}

/** Checks once whether the API exists and who is signed in. */
export async function probeSync(): Promise<SyncStatus> {
  try {
    const res = await fetch('/api/status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (res.status === 404) return finish({ state: 'off' });
    if (res.status === 401 || res.status === 403) return finish({ state: 'signed-out' });
    if (res.status === 503) return finish({ state: 'error', message: (await res.json().catch(() => ({}))).error ?? 'Sync is not configured' });
    const type = res.headers.get('Content-Type') ?? '';
    if (!res.ok || !type.includes('application/json')) return finish({ state: 'signed-out' });
    const body = (await res.json()) as { ok?: boolean; email?: string };
    return finish(body.ok ? { state: 'on', email: body.email ?? '' } : { state: 'error', message: 'Unexpected status response' });
  } catch {
    return finish({ state: 'off' });
  }
}

function finish(next: SyncStatus): SyncStatus {
  setStatus(next);
  return next;
}

/* ---------- books ---------- */

function cardWithoutCover(book: BookRecord): Omit<BookRecord, 'cover'> {
  const { cover: _cover, ...rest } = book;
  return rest;
}

/** Uploads a freshly imported book: metadata, cover, and the file. */
export async function pushBook(book: BookRecord, structure: BookStructure, file: ArrayBuffer): Promise<void> {
  if (!syncOn()) return;
  try {
    const meta = await api(`books/${book.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card: cardWithoutCover(book), structure: { spine: structure.spine, toc: structure.toc } }),
    });
    if (!meta.ok) throw new Error(`metadata upload failed (${meta.status})`);
    if (book.cover) {
      await api(`books/${book.id}/cover`, { method: 'PUT', headers: { 'Content-Type': book.cover.type }, body: book.cover.data });
    }
    const res = await api(`books/${book.id}/file`, { method: 'PUT', headers: { 'Content-Type': 'application/epub+zip' }, body: file });
    if (!res.ok) throw new Error(res.status === 413 ? 'The file is larger than the 25 MB sync limit, so it stays on this device only' : `file upload failed (${res.status})`);
  } catch (err) {
    noteError(err);
  }
}

export async function deleteRemoteBook(id: string): Promise<void> {
  if (!syncOn()) return;
  try {
    await api(`books/${id}`, { method: 'DELETE' });
  } catch (err) {
    noteError(err);
  }
}

/**
 * Brings books, progress, and bookmarks from the server into the local database. Files are not
 * downloaded here; `ensureBookFile` fetches one when a book is opened.
 */
export async function pullLibrary(): Promise<void> {
  if (!syncOn()) return;
  try {
    const res = await api('books');
    if (!res.ok) throw new Error(`listing books failed (${res.status})`);
    const cards = (await res.json()) as Omit<BookRecord, 'cover'>[];
    const local = new Set((await db.books.toCollection().primaryKeys()) as string[]);
    for (const card of cards) {
      if (!card || typeof card.id !== 'string' || local.has(card.id)) continue;
      const full = await api(`books/${card.id}`);
      if (!full.ok) continue;
      const meta = (await full.json()) as { card: Omit<BookRecord, 'cover'>; structure: Pick<BookStructure, 'spine' | 'toc'> };
      const record: BookRecord = { ...meta.card };
      const cover = await api(`books/${card.id}/cover`);
      if (cover.ok) record.cover = { data: await cover.arrayBuffer(), type: cover.headers.get('Content-Type') ?? 'image/jpeg' };
      await db.transaction('rw', db.books, db.structure, async () => {
        await db.books.put(record);
        await db.structure.put({ bookId: card.id, spine: meta.structure.spine, toc: meta.structure.toc });
      });
    }
    // Books deleted on another device disappear here too, but their files are kept until the user removes them.
    await pullAllProgress();
  } catch (err) {
    noteError(err);
  }
}

/** True when the book's bytes are stored locally. */
export async function hasLocalFile(id: string): Promise<boolean> {
  return (await db.files.where('bookId').equals(id).count()) > 0;
}

/** Downloads and stores the EPUB for a book pulled from another device. */
export async function ensureBookFile(id: string): Promise<ArrayBuffer | undefined> {
  const existing = await db.files.get(id);
  if (existing) return existing.data;
  if (!syncOn()) return undefined;
  const res = await api(`books/${id}/file`);
  if (!res.ok) return undefined;
  const data = await res.arrayBuffer();
  await db.files.put({ bookId: id, data });
  return data;
}

/* ---------- progress ---------- */

const PROGRESS_INTERVAL_MS = 30_000;
let pendingProgress: ProgressRecord | undefined;
let progressTimer: ReturnType<typeof setTimeout> | undefined;
let lastProgressPush = 0;

async function sendProgress(record: ProgressRecord, keepalive = false): Promise<void> {
  try {
    const res = await api(`progress/${record.bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
      keepalive,
    });
    if (!res.ok) throw new Error(`progress upload failed (${res.status})`);
    lastProgressPush = Date.now();
  } catch (err) {
    noteError(err);
  }
}

/** Pushes at most one progress record per interval per device, with the latest record winning. */
export function pushProgress(record: ProgressRecord, immediate = false): void {
  if (!syncOn()) return;
  pendingProgress = record;
  if (progressTimer) {
    clearTimeout(progressTimer);
    progressTimer = undefined;
  }
  const due = lastProgressPush + PROGRESS_INTERVAL_MS - Date.now();
  if (immediate || due <= 0) {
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
    const res = await api(`progress/${id}`);
    if (!res.ok) return undefined;
    return (await res.json()) as ProgressRecord;
  } catch (err) {
    noteError(err);
    return undefined;
  }
}

/** Writes every remote progress record that is newer than the local one. */
export async function pullAllProgress(): Promise<void> {
  if (!syncOn()) return;
  const res = await api('progress');
  if (!res.ok) return;
  const rows = (await res.json()) as ProgressRecord[];
  for (const row of rows) {
    if (!row || typeof row.bookId !== 'string') continue;
    const local = await db.progress.get(row.bookId);
    if (!local || local.updatedAt < row.updatedAt) await db.progress.put(row);
  }
}

/* ---------- bookmarks ---------- */

export async function pushBookmarks(id: string, list: BookmarkRecord[]): Promise<void> {
  if (!syncOn()) return;
  try {
    await api(`bookmarks/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(list.map(({ id: _id, ...rest }) => rest)) });
  } catch (err) {
    noteError(err);
  }
}

/** Unions remote bookmarks into the local table, keyed by position. */
export async function pullBookmarks(id: string): Promise<void> {
  if (!syncOn()) return;
  try {
    const res = await api(`bookmarks/${id}`);
    if (!res.ok) return;
    const remote = (await res.json()) as Omit<BookmarkRecord, 'id'>[];
    const local = await db.bookmarks.where('bookId').equals(id).toArray();
    const seen = new Set(local.map((b) => `${b.spine}:${b.offset}`));
    const missing = remote.filter((b) => b && typeof b.spine === 'number' && !seen.has(`${b.spine}:${b.offset}`));
    if (missing.length > 0) await db.bookmarks.bulkAdd(missing.map((b) => ({ ...b, bookId: id })));
  } catch (err) {
    noteError(err);
  }
}

/* ---------- settings ---------- */

export interface RemoteSettings {
  [key: string]: { value: Record<string, unknown>; updatedAt: number } | null;
}

export async function pushSettings(key: string, value: Record<string, unknown>, updatedAt: number): Promise<void> {
  if (!syncOn()) return;
  try {
    const path = key === 'global' ? 'settings/global' : `settings/${key.replace(':', '/')}`;
    await api(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value, updatedAt }) });
  } catch (err) {
    noteError(err);
  }
}

export async function pullSettings(): Promise<RemoteSettings | undefined> {
  if (!syncOn()) return undefined;
  try {
    const res = await api('settings');
    if (!res.ok) return undefined;
    return (await res.json()) as RemoteSettings;
  } catch (err) {
    noteError(err);
    return undefined;
  }
}

/** Test hook. */
export function resetSyncForTests(): void {
  status = { state: 'unknown' };
  pendingProgress = undefined;
  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = undefined;
  lastProgressPush = 0;
}
