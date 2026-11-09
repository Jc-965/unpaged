import { describe, expect, it } from 'vitest';
import type { BookmarkRecord, SpineItem } from '../../types.ts';
import { formatRelativeDate, groupBookmarks } from './bookmarks-format.ts';

const DAY = 86_400_000;
// A Wednesday at 3:00 PM local time, in the middle of a year so month and year boundaries are explicit.
const now = new Date(2026, 5, 10, 15, 0).getTime();

describe('formatRelativeDate', () => {
  it('uses calendar days, not elapsed hours', () => {
    expect(formatRelativeDate(now, now, 'en-US')).toBe('today');
    expect(formatRelativeDate(new Date(2026, 5, 10, 0, 1).getTime(), now, 'en-US')).toBe('today');
    expect(formatRelativeDate(new Date(2026, 5, 9, 23, 59).getTime(), now, 'en-US')).toBe('yesterday');
    expect(formatRelativeDate(now + 2 * DAY, now, 'en-US')).toBe('today');
  });

  it('counts days under a week and weeks under four', () => {
    expect(formatRelativeDate(now - 2 * DAY, now, 'en-US')).toBe('2 days ago');
    expect(formatRelativeDate(now - 6 * DAY, now, 'en-US')).toBe('6 days ago');
    expect(formatRelativeDate(now - 7 * DAY, now, 'en-US')).toBe('last week');
    expect(formatRelativeDate(now - 13 * DAY, now, 'en-US')).toBe('last week');
    expect(formatRelativeDate(now - 14 * DAY, now, 'en-US')).toBe('2 weeks ago');
    expect(formatRelativeDate(now - 27 * DAY, now, 'en-US')).toBe('3 weeks ago');
  });

  it('falls back to a short date, with the year only when it differs', () => {
    expect(formatRelativeDate(new Date(2026, 4, 1).getTime(), now, 'en-US')).toBe('May 1');
    expect(formatRelativeDate(new Date(2025, 11, 25).getTime(), now, 'en-US')).toBe('Dec 25, 2025');
  });
});

describe('groupBookmarks', () => {
  const spine: SpineItem[] = [
    { idref: 'a', href: 'a.xhtml', mediaType: 'application/xhtml+xml', chars: 10, linear: true, title: 'One' },
    { idref: 'b', href: 'b.xhtml', mediaType: 'application/xhtml+xml', chars: 10, linear: true },
  ];
  const row = (id: number, s: number, offset: number): BookmarkRecord => ({ id, bookId: 'book', spine: s, offset, snippet: `s${id}`, createdAt: now });

  it('keeps reading order and labels untitled chapters by number', () => {
    const groups = groupBookmarks([row(1, 0, 5), row(2, 0, 50), row(3, 1, 0), row(4, 2, 0)], spine);
    expect(groups.map((g) => g.title)).toEqual(['One', 'Section 2', 'Section 3']);
    expect(groups[0]?.items.map((b) => b.id)).toEqual([1, 2]);
    expect(groups[1]?.items.map((b) => b.id)).toEqual([3]);
  });

  it('returns no groups for no bookmarks', () => {
    expect(groupBookmarks([], spine)).toEqual([]);
  });
});
