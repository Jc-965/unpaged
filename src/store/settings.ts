import { useSyncExternalStore } from 'react';
import { db } from './db.ts';
import { pushSettings, type RemoteSettings } from '../sync/sync.ts';

export type Theme = 'light' | 'dark' | 'sepia' | 'custom';

export interface ReaderSettings {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number;
  wordSpacing: number;
  paragraphSpacing: number;
  textIndent: number;
  textAlign: 'left' | 'justify';
  hyphenate: boolean;
  /** Multiplier on heading sizes. 1 keeps the reader's defaults. */
  headingScale: number;
  /** Extra spacing between words at line ends is not a setting; this caps paragraph width in characters, 0 disables. */
  maxLineChars: number;
  columnWidth: number;
  sideMargin: number;
  verticalPadding: number;
  chapterSpacing: number;
  theme: Theme;
  customBackground: string;
  customText: string;
  accent: string;
  showChapterHeadings: boolean;
  showProgress: boolean;
  keyboardNavigation: boolean;
  readingSpeedWpm: number;
  /** Hides the page scrollbar for a distraction-free view. Scrolling still works. */
  hideScrollbar: boolean;
  /** Dims images in dark themes so they do not glare. 0 to 1. */
  imageDim: number;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  fontFamily: 'Verdana, Geneva, sans-serif',
  fontSize: 18,
  fontWeight: 400,
  lineHeight: 1.65,
  letterSpacing: 0,
  wordSpacing: 0,
  paragraphSpacing: 0.9,
  textIndent: 0,
  textAlign: 'left',
  hyphenate: false,
  headingScale: 1,
  maxLineChars: 0,
  columnWidth: 720,
  sideMargin: 24,
  verticalPadding: 64,
  chapterSpacing: 96,
  theme: 'light',
  customBackground: '#f8f5ef',
  customText: '#2b2622',
  accent: '#c2410c',
  showChapterHeadings: true,
  showProgress: true,
  keyboardNavigation: true,
  readingSpeedWpm: 250,
  hideScrollbar: false,
  imageDim: 0,
};

/** Quick background choices. Text colors are picked for contrast against each background. */
export const BACKGROUND_PRESETS: { label: string; background: string; text: string }[] = [
  { label: 'Paper', background: '#fafaf9', text: '#1c1917' },
  { label: 'Cream', background: '#f6efe0', text: '#2b2520' },
  { label: 'Sepia', background: '#f4ecd8', text: '#5b4636' },
  { label: 'Mint', background: '#e9f0e8', text: '#1f2a22' },
  { label: 'Slate', background: '#e2e8f0', text: '#1e293b' },
  { label: 'Dusk', background: '#2a2a33', text: '#d6d3e0' },
  { label: 'Charcoal', background: '#1e1e1e', text: '#d6d3d1' },
  { label: 'Black', background: '#000000', text: '#c9c7c2' },
];

export const FONT_PRESETS: { label: string; value: string }[] = [
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Helvetica', value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Inter', value: 'Inter, system-ui, sans-serif' },
  { label: 'System UI', value: 'system-ui, -apple-system, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
];

export interface ThemeColors {
  background: string;
  text: string;
  accent: string;
  muted: string;
  surface: string;
  border: string;
  scheme: 'light' | 'dark';
}

export function themeColors(s: ReaderSettings): ThemeColors {
  switch (s.theme) {
    case 'dark':
      return { background: '#121212', text: '#d6d3d1', accent: s.accent, muted: '#8a8580', surface: '#1c1c1c', border: '#2a2a2a', scheme: 'dark' };
    case 'sepia':
      return { background: '#f4ecd8', text: '#5b4636', accent: s.accent, muted: '#8c7a66', surface: '#efe4cc', border: '#e0d3b8', scheme: 'light' };
    case 'custom': {
      const dark = luminance(s.customBackground) < 0.4;
      return {
        background: s.customBackground,
        text: s.customText,
        accent: s.accent,
        muted: mix(s.customText, s.customBackground, 0.55),
        surface: mix(s.customBackground, s.customText, 0.06),
        border: mix(s.customBackground, s.customText, 0.14),
        scheme: dark ? 'dark' : 'light',
      };
    }
    default:
      return { background: '#fafaf9', text: '#1c1917', accent: s.accent, muted: '#78716c', surface: '#f2f1ef', border: '#e5e3df', scheme: 'light' };
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i]! - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/* Store */

type Partials = Partial<ReaderSettings>;

interface State {
  loaded: boolean;
  global: Partials;
  bookId: string | undefined;
  book: Partials;
}

let state: State = { loaded: false, global: {}, bookId: undefined, book: {} };
/** Last write time per settings key, so a remote copy is applied only when it is newer. */
const stamps = new Map<string, number>();
const listeners = new Set<() => void>();
let resolvedCache: { key: State; value: ReaderSettings } | undefined;

function emit() {
  for (const l of listeners) l();
}

function set(next: State) {
  state = next;
  emit();
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSettingsState(): State {
  return state;
}

export function resolveSettings(s: State = state): ReaderSettings {
  if (resolvedCache && resolvedCache.key === s) return resolvedCache.value;
  const value = { ...DEFAULT_SETTINGS, ...s.global, ...s.book } as ReaderSettings;
  resolvedCache = { key: s, value };
  return value;
}

function sanitize(value: unknown): Partials {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k in DEFAULT_SETTINGS && typeof v === typeof DEFAULT_SETTINGS[k as keyof ReaderSettings]) out[k] = v;
  }
  return out as Partials;
}

/** Loads global settings once. Safe to call repeatedly. */
export async function loadSettings(): Promise<void> {
  if (state.loaded) return;
  const row = await db.settings.get('global');
  if (row?.updatedAt) stamps.set('global', row.updatedAt);
  set({ ...state, loaded: true, global: sanitize(row?.value) });
}

/** Switches the per-book layer. Pass undefined when leaving the reader. */
export async function setSettingsBook(bookId: string | undefined): Promise<void> {
  if (bookId === state.bookId) return;
  if (!bookId) {
    set({ ...state, bookId: undefined, book: {} });
    return;
  }
  const row = await db.settings.get(`book:${bookId}`);
  if (row?.updatedAt) stamps.set(`book:${bookId}`, row.updatedAt);
  set({ ...state, bookId, book: sanitize(row?.value) });
}

const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();

function write(key: string, value: Partials): Promise<unknown> {
  const updatedAt = Date.now();
  stamps.set(key, updatedAt);
  void pushSettings(key, value as Record<string, unknown>, updatedAt);
  return db.settings.put({ key, value: value as Record<string, unknown>, updatedAt });
}

function persist(key: string, value: Partials) {
  const existing = pendingWrites.get(key);
  if (existing) clearTimeout(existing);
  pendingWrites.set(
    key,
    setTimeout(() => {
      pendingWrites.delete(key);
      void write(key, value);
    }, 300),
  );
}

/**
 * Applies settings pulled from the sync API where they are newer than the local copy. Writes
 * local storage without pushing back.
 */
export async function applyRemoteSettings(remote: RemoteSettings | undefined): Promise<void> {
  if (!remote) return;
  for (const [key, row] of Object.entries(remote)) {
    if (!row || typeof row.updatedAt !== 'number') continue;
    if ((stamps.get(key) ?? 0) >= row.updatedAt) continue;
    const value = sanitize(row.value);
    stamps.set(key, row.updatedAt);
    await db.settings.put({ key, value: value as Record<string, unknown>, updatedAt: row.updatedAt });
    if (key === 'global') set({ ...state, global: value });
    else if (state.bookId && key === `book:${state.bookId}`) set({ ...state, book: value });
  }
}

/** Applies a patch to one layer. Book-scoped updates need an open book. */
export function updateSettings(patch: Partials, scope: 'global' | 'book' = 'global'): void {
  if (scope === 'book') {
    if (!state.bookId) return;
    const book = { ...state.book, ...patch };
    set({ ...state, book });
    persist(`book:${state.bookId}`, book);
  } else {
    const global = { ...state.global, ...patch };
    set({ ...state, global });
    persist('global', global);
  }
}

/** Removes keys from the per-book layer so the global value shows through again. */
export function clearBookOverrides(keys?: (keyof ReaderSettings)[]): void {
  if (!state.bookId) return;
  const book: Partials = keys ? { ...state.book } : {};
  if (keys) for (const k of keys) delete book[k];
  set({ ...state, book });
  persist(`book:${state.bookId}`, book);
}

export function resetGlobalSettings(): void {
  set({ ...state, global: {} });
  persist('global', {});
}

/** Flushes debounced writes. Called on pagehide and before switching books. */
export function flushSettings(): Promise<void> {
  const writes: Promise<unknown>[] = [];
  for (const [key, timer] of pendingWrites) {
    clearTimeout(timer);
    pendingWrites.delete(key);
    const value = key === 'global' ? state.global : state.book;
    writes.push(write(key, value));
  }
  return Promise.all(writes).then(() => undefined);
}

export function useSettings(): ReaderSettings {
  return useSyncExternalStore(subscribeSettings, () => resolveSettings(state));
}

export function useSettingsState(): State {
  return useSyncExternalStore(subscribeSettings, getSettingsState);
}

/** Test hook: resets in-memory state without touching the database. */
export function resetSettingsForTests(): void {
  for (const t of pendingWrites.values()) clearTimeout(t);
  pendingWrites.clear();
  state = { loaded: false, global: {}, bookId: undefined, book: {} };
  stamps.clear();
  resolvedCache = undefined;
  emit();
}
