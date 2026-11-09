import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db.ts';
import { flushProgress, loadProgress, percentForLocation, resetProgressForTests, saveProgress } from './progress.ts';

const book = { id: 'b', totalChars: 1000, spine: [{ chars: 100, linear: true }, { chars: 400, linear: true, title: 'Two' }, { chars: 500, linear: true }] };

describe('progress', () => {
  beforeEach(async () => {
    resetProgressForTests();
    await db.delete();
    await db.open();
  });

  it('computes percent from chapter character counts', () => {
    expect(percentForLocation(book, { spine: 0, offset: 0 })).toBe(0);
    expect(percentForLocation(book, { spine: 1, offset: 200 })).toBe(30);
    expect(percentForLocation(book, { spine: 2, offset: 9999 })).toBe(100);
    expect(percentForLocation({ spine: [], totalChars: 0 }, { spine: 0, offset: 0 })).toBe(0);
    // Rendered text twice as long as the estimate: offset 400 of 800 is half the chapter.
    expect(percentForLocation(book, { spine: 1, offset: 400 }, 800)).toBe(30);
    // Non-linear items do not count.
    const withCover = { totalChars: 900, spine: [{ chars: 100, linear: false }, { chars: 400, linear: true }, { chars: 500, linear: true }] };
    expect(percentForLocation(withCover, { spine: 0, offset: 50 })).toBe(0);
    expect(percentForLocation(withCover, { spine: 1, offset: 0 })).toBe(0);
  });

  it('debounces writes, serves the pending record, and flushes', async () => {
    saveProgress(book, { spine: 1, offset: 10 });
    saveProgress(book, { spine: 1, offset: 20 }, { snippet: 'hello' });
    expect(await db.progress.get('b')).toBeUndefined();
    expect((await loadProgress('b'))?.offset).toBe(20);
    await flushProgress();
    const row = await db.progress.get('b');
    expect(row?.offset).toBe(20);
    expect(row?.percent).toBe(12);
    expect(row?.snippet).toBe('hello');
    expect(row?.chapterTitle).toBe('Two');
    await new Promise((r) => setTimeout(r, 600));
    expect((await db.progress.get('b'))?.offset).toBe(20);
  });

  it('writes after the debounce without a flush', async () => {
    saveProgress(book, { spine: 2, offset: 5 });
    await new Promise((r) => setTimeout(r, 650));
    expect((await db.progress.get('b'))?.spine).toBe(2);
  });
});
