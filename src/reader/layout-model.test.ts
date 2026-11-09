import { describe, expect, it } from 'vitest';
import { LayoutModel } from './layout-model.ts';

const chars = [1000, 2000, 500, 4000, 0];
const opts = { chars, base: 100, pxPerChar: 0.5, minHeight: 50, windowRadius: 100, compressedHeight: 40 };

describe('LayoutModel', () => {
  it('starts with estimates and builds prefix sums', () => {
    const m = new LayoutModel(opts);
    expect(m.height(0)).toBe(600);
    expect(m.height(1)).toBe(1100);
    expect(m.height(4)).toBe(100);
    expect(m.top(1)).toBe(600);
    expect(m.top(2)).toBe(1700);
    expect(m.totalHeight()).toBe(600 + 1100 + 350 + 2100 + 100);
  });

  it('finds the section at a y position', () => {
    const m = new LayoutModel(opts);
    expect(m.indexAtY(-10)).toBe(0);
    expect(m.indexAtY(599)).toBe(0);
    expect(m.indexAtY(600)).toBe(1);
    expect(m.indexAtY(1_000_000)).toBe(4);
  });

  it('learns pxPerChar from measurements and re-estimates the rest', () => {
    const m = new LayoutModel(opts);
    m.setContent(0, true, 0);
    expect(m.setMeasured(0, 900)).toBe(300);
    expect(m.pxPerChar).toBeCloseTo(0.8);
    expect(m.isMeasured(0)).toBe(true);
    const changed = m.reestimate();
    expect(changed.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(m.height(1)).toBeCloseTo(100 + 2000 * 0.8);
    m.setMeasured(0, 700);
    expect(m.pxPerChar).toBeCloseTo(0.6);
    m.setContent(4, true, 0);
    m.setMeasured(4, 400);
    expect(m.pxPerChar).toBeCloseTo(0.6);
  });

  it('computes compensation only for sections fully above the viewport', () => {
    const m = new LayoutModel(opts);
    for (let i = 0; i < 4; i++) m.setContent(i, true, 0);
    // tops: 0, 600, 1700, 2050, 4150. Viewport top at 1800 is inside section 2.
    expect(
      m.compensation(
        [
          { index: 0, height: 700 },
          { index: 1, height: 1000 },
          { index: 2, height: 900 },
          { index: 3, height: 5000 },
        ],
        1800,
      ),
    ).toBe(0);
    expect(m.compensation([{ index: 0, height: 1000 }], 1800)).toBe(400);
    expect(m.compensation([{ index: 0, height: 650 }], 600)).toBe(50);
  });

  it('compresses placeholders outside the focus window and compensates when the window moves', () => {
    const many = new LayoutModel({ chars: new Array(50).fill(1000), base: 0, pxPerChar: 1, minHeight: 10, windowRadius: 2, compressedHeight: 100 });
    // Focus 0: sections 0..2 true (1000), 3..49 compressed (100).
    expect(many.height(2)).toBe(1000);
    expect(many.height(3)).toBe(100);
    expect(many.totalHeight()).toBe(3 * 1000 + 47 * 100);
    // Move focus to 10 with the viewport at section 10's top: sections 0..2 shrink above, 8..12 grow.
    const scrollY = many.top(10);
    const { changes, delta } = many.setFocus(10, scrollY);
    expect(changes.map((c) => c.index).sort((a, b) => a - b)).toEqual([0, 1, 2, 8, 9, 10, 11, 12]);
    // Above the viewport: 0,1,2 lose 900 each, 8 and 9 gain 900 each.
    expect(delta).toBe(-3 * 900 + 2 * 900);
    expect(many.height(10)).toBe(1000);
    expect(many.height(0)).toBe(100);
  });

  it('keeps true height for sections with content outside the window, and releases on unmount', () => {
    const many = new LayoutModel({ chars: new Array(50).fill(1000), base: 0, pxPerChar: 1, minHeight: 10, windowRadius: 2, compressedHeight: 100 });
    many.setContent(30, true, 0);
    many.setMeasured(30, 1200);
    expect(many.height(30)).toBe(1200);
    const released = many.setContent(30, false, 1_000_000);
    expect(released.height).toBe(100);
    expect(released.delta).toBe(100 - 1200);
    expect(many.trueHeight(30)).toBe(1200);
  });

  it('invalidates measurements on typography change but keeps heights', () => {
    const m = new LayoutModel(opts);
    m.setContent(1, true, 0);
    m.setMeasured(1, 2100);
    expect(m.pxPerChar).toBe(1);
    m.invalidateMeasurements();
    expect(m.isMeasured(1)).toBe(false);
    expect(m.height(1)).toBe(2100);
    m.setContent(3, true, 0);
    m.setMeasured(3, 100 + 4000 * 0.25);
    expect(m.pxPerChar).toBeCloseTo(0.25);
    m.reestimate();
    expect(m.height(2)).toBeCloseTo(100 + 500 * 0.25);
  });
});
