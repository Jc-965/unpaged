/** Pure helpers for the bookmarks panel: relative dates and grouping rows under their chapter. */
import type { BookmarkRecord, SpineItem } from '../../types.ts';

const DAY_MS = 86_400_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Formats `timestamp` relative to `now`: "today", "yesterday", "3 days ago", "2 weeks ago", and a
 * short date past four weeks. The distance counts local calendar days, so 11:59 PM followed by
 * 12:01 AM is "yesterday". A timestamp after `now` reads "today". `locale` defaults to the browser's.
 */
export function formatRelativeDate(timestamp: number, now: number, locale?: string): string {
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY_MS);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (days <= 0) return relative.format(0, 'day');
  if (days < 7) return relative.format(-days, 'day');
  if (days < 28) return relative.format(-Math.floor(days / 7), 'week');
  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export interface BookmarkGroup {
  spine: number;
  title: string;
  items: BookmarkRecord[];
}

/** Groups bookmarks already sorted by spine and offset under their chapter title, in reading order. */
export function groupBookmarks(bookmarks: readonly BookmarkRecord[], spine: readonly SpineItem[]): BookmarkGroup[] {
  const groups: BookmarkGroup[] = [];
  for (const bookmark of bookmarks) {
    const last = groups[groups.length - 1];
    if (last && last.spine === bookmark.spine) {
      last.items.push(bookmark);
    } else {
      groups.push({ spine: bookmark.spine, title: spine[bookmark.spine]?.title ?? `Section ${bookmark.spine + 1}`, items: [bookmark] });
    }
  }
  return groups;
}
