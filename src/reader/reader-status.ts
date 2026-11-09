import { useSyncExternalStore } from 'react';
import type { Location } from '../types.ts';

/**
 * Lightweight status published by the Reader for the chrome (status bar, toolbar, panels).
 * Updates are coarse: chapter changes, scroll-end anchors, and a throttled chapter fraction.
 */
export interface ReaderStatus {
  spine: number;
  /** 0..1 through the current chapter, from scroll position. */
  chapterFraction: number;
  /** Last captured anchor, undefined until the first restoration completes. */
  location: Location | undefined;
  percent: number;
  /** Set after a jump so the chrome can offer a way back. */
  returnPoint: Location | undefined;
  restored: boolean;
}

const initial: ReaderStatus = { spine: 0, chapterFraction: 0, location: undefined, percent: 0, returnPoint: undefined, restored: false };
let status: ReaderStatus = initial;
const listeners = new Set<() => void>();

export function publishStatus(patch: Partial<ReaderStatus>): void {
  let changed = false;
  for (const key of Object.keys(patch) as (keyof ReaderStatus)[]) {
    if (status[key] !== patch[key]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  status = { ...status, ...patch };
  for (const l of listeners) l();
}

export function resetStatus(): void {
  status = initial;
  for (const l of listeners) l();
}

export function getStatus(): ReaderStatus {
  return status;
}

export function useReaderStatus(): ReaderStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getStatus,
  );
}
