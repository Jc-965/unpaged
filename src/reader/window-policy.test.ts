import { describe, expect, it } from 'vitest';
import { WindowPolicy } from './window-policy.ts';

const sorted = (w: WindowPolicy) => [...w.mounted()].sort((a, b) => a - b);

describe('WindowPolicy', () => {
  it('mounts on near entry and unmounts only on far exit', () => {
    const w = new WindowPolicy({ count: 100 });
    w.observeNear(5, true);
    w.observeFar(5, true);
    w.observeFar(6, true);
    expect(w.recompute()).toBe(true);
    expect(sorted(w)).toEqual([5]);
    // Leaving the near band but staying in the far band keeps the section.
    w.observeNear(5, false);
    expect(w.recompute()).toBe(false);
    expect(sorted(w)).toEqual([5]);
    w.observeFar(5, false);
    expect(w.recompute()).toBe(true);
    expect(sorted(w)).toEqual([]);
    w.observeNear(-1, true);
    w.observeNear(100, true);
    expect(w.recompute()).toBe(false);
  });

  it('jumpTo pins a triple and keeps sections the observers still report', () => {
    const w = new WindowPolicy({ count: 100 });
    w.observeNear(1, true);
    w.observeFar(1, true);
    w.recompute();
    expect(w.jumpTo(50)).toBe(true);
    expect(sorted(w)).toEqual([1, 49, 50, 51]);
    // The observers report the old region gone after the scroll lands.
    w.observeNear(1, false);
    w.observeFar(1, false);
    w.observeNear(50, true);
    w.observeFar(49, true);
    w.observeFar(50, true);
    w.observeFar(51, true);
    w.recompute();
    expect(sorted(w)).toEqual([49, 50, 51]);
    expect(w.clearPinned()).toBe(false);
    expect(sorted(w)).toEqual([49, 50, 51]);
    expect(w.jumpTo(0)).toBe(true);
    expect(sorted(w)).toEqual([0, 1, 49, 50, 51]);
  });

  it('does not strand a section that stays inside the near band across a jump', () => {
    const w = new WindowPolicy({ count: 100 });
    for (const i of [3, 4, 5]) {
      w.observeNear(i, true);
      w.observeFar(i, true);
    }
    w.recompute();
    w.jumpTo(6);
    // 3 is still inside the near band with no new callback: it must remain mounted.
    expect(sorted(w)).toEqual([3, 4, 5, 6, 7]);
  });

  it('caps the set by evicting unprotected sections farthest from focus', () => {
    const w = new WindowPolicy({ count: 100, cap: 4 });
    w.setFocus(10);
    for (const i of [8, 9, 10, 11, 12]) {
      w.observeNear(i, true);
      w.observeFar(i, true);
    }
    w.recompute();
    // All five are inside the far band, so the cap cannot evict any of them.
    expect(w.mounted().size).toBe(5);
    for (const i of [8, 9, 12]) {
      w.observeNear(i, false);
      w.observeFar(i, false);
    }
    w.observeNear(40, true);
    w.recompute();
    expect(sorted(w)).toEqual([10, 11, 40]);
  });
});
