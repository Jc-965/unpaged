import { describe, expect, it } from 'vitest';
import { describeLastRead } from './BookCard.tsx';

describe('describeLastRead', () => {
  const now = Date.UTC(2026, 10, 9, 12);
  it('describes recent reads relatively and old ones by date', () => {
    expect(describeLastRead(now - 3_600_000, now)).toBe('today');
    expect(describeLastRead(now - 86_400_000, now)).toBe('yesterday');
    expect(describeLastRead(now - 3 * 86_400_000, now)).toBe('3 days ago');
    expect(describeLastRead(now - 30 * 86_400_000, now)).toMatch(/Oct/);
  });
});
