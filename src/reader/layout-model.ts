/**
 * Heights of every spine section with prefix sums for section tops. Pure: no DOM access.
 *
 * Two heights exist per section. The true height is measured for sections that have content and
 * estimated (`base + chars * pxPerChar`) otherwise. The display height is what the DOM placeholder
 * gets: the true height inside a window of `windowRadius` sections around the focus, and a small
 * constant outside it. Compressing far placeholders keeps the scroll surface well under the engine
 * limits (about 17.9 million px in Firefox) and the 8 million px precision cliff for 1000+ chapter
 * books. Sections that hold content always display their true height.
 */

export interface LayoutModelOptions {
  chars: number[];
  base?: number;
  pxPerChar?: number;
  minHeight?: number;
  windowRadius?: number;
  compressedHeight?: number;
}

export interface HeightChange {
  index: number;
  /** New display height. */
  height: number;
}

export const DEFAULT_BASE = 160;
export const DEFAULT_PX_PER_CHAR = 0.5;
export const DEFAULT_MIN_HEIGHT = 120;
export const DEFAULT_WINDOW_RADIUS = 40;
export const DEFAULT_COMPRESSED_HEIGHT = 600;

export class LayoutModel {
  readonly count: number;
  private readonly chars: number[];
  private readonly base: number;
  private readonly minHeight: number;
  private readonly radius: number;
  private readonly compressed: number;
  private trueHeights: Float64Array;
  private display: Float64Array;
  private measured: Uint8Array;
  private content: Uint8Array;
  private tops: Float64Array;
  private topsDirty = true;
  private focus = 0;
  private sumPx = 0;
  private sumChars = 0;
  pxPerChar: number;

  constructor(opts: LayoutModelOptions) {
    this.chars = opts.chars;
    this.count = opts.chars.length;
    this.base = opts.base ?? DEFAULT_BASE;
    this.minHeight = opts.minHeight ?? DEFAULT_MIN_HEIGHT;
    this.radius = opts.windowRadius ?? DEFAULT_WINDOW_RADIUS;
    this.compressed = opts.compressedHeight ?? DEFAULT_COMPRESSED_HEIGHT;
    this.pxPerChar = opts.pxPerChar ?? DEFAULT_PX_PER_CHAR;
    this.trueHeights = new Float64Array(this.count);
    this.display = new Float64Array(this.count);
    this.measured = new Uint8Array(this.count);
    this.content = new Uint8Array(this.count);
    this.tops = new Float64Array(this.count + 1);
    for (let i = 0; i < this.count; i++) {
      this.trueHeights[i] = this.estimate(i);
      this.display[i] = this.displayFor(i);
    }
  }

  estimate(i: number): number {
    return Math.max(this.minHeight, this.base + (this.chars[i] ?? 0) * this.pxPerChar);
  }

  private inWindow(i: number): boolean {
    return Math.abs(i - this.focus) <= this.radius;
  }

  private displayFor(i: number): number {
    return this.content[i] === 1 || this.inWindow(i) ? this.trueHeights[i]! : this.compressed;
  }

  /** Display height: what the section's box measures in the document. */
  height(i: number): number {
    return this.display[i] ?? 0;
  }

  trueHeight(i: number): number {
    return this.trueHeights[i] ?? 0;
  }

  isMeasured(i: number): boolean {
    return this.measured[i] === 1;
  }

  hasContent(i: number): boolean {
    return this.content[i] === 1;
  }

  private rebuildTops(): void {
    if (!this.topsDirty) return;
    let acc = 0;
    for (let i = 0; i < this.count; i++) {
      this.tops[i] = acc;
      acc += this.display[i]!;
    }
    this.tops[this.count] = acc;
    this.topsDirty = false;
  }

  top(i: number): number {
    this.rebuildTops();
    return this.tops[Math.max(0, Math.min(this.count, i))] ?? 0;
  }

  bottom(i: number): number {
    return this.top(i) + this.height(i);
  }

  totalHeight(): number {
    this.rebuildTops();
    return this.tops[this.count] ?? 0;
  }

  /** Index of the section containing document y (relative to section 0's top). Clamped. */
  indexAtY(y: number): number {
    this.rebuildTops();
    if (this.count === 0) return 0;
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.tops[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Sum of display deltas for sections lying entirely above `scrollY`, against current tops. */
  private deltaAbove(changes: { index: number; next: number }[], scrollY: number): number {
    this.rebuildTops();
    let total = 0;
    for (const c of changes) {
      if (this.tops[c.index]! + this.display[c.index]! <= scrollY) total += c.next - this.display[c.index]!;
    }
    return total;
  }

  /**
   * Records a real height for a section that has content. Returns the display delta. Updates
   * pxPerChar from all measured sections with enough text to be informative.
   */
  setMeasured(i: number, height: number): number {
    const h = Math.max(this.minHeight, height);
    const chars = this.chars[i] ?? 0;
    if (chars >= 200) {
      if (this.measured[i] === 1) this.sumPx -= this.trueHeights[i]! - this.base;
      else this.sumChars += chars;
      this.sumPx += h - this.base;
      if (this.sumChars > 0 && this.sumPx > 0) this.pxPerChar = this.sumPx / this.sumChars;
    }
    this.trueHeights[i] = h;
    this.measured[i] = 1;
    const next = this.displayFor(i);
    const delta = next - this.display[i]!;
    if (delta !== 0) {
      this.display[i] = next;
      this.topsDirty = true;
    }
    return delta;
  }

  /**
   * Scroll compensation for measurements about to be applied: the summed display change of the
   * affected sections that sit entirely above `scrollY`. Call before `setMeasured`.
   */
  compensation(changes: HeightChange[], scrollY: number): number {
    return this.deltaAbove(
      changes.map((c) => ({ index: c.index, next: this.content[c.index] === 1 || this.inWindow(c.index) ? Math.max(this.minHeight, c.height) : this.compressed })),
      scrollY,
    );
  }

  /**
   * Marks a section as holding content (display height is its true height) or releasing it.
   * Returns the display change and the scroll compensation needed if the section is above `scrollY`.
   */
  setContent(i: number, has: boolean, scrollY: number): { height: number; delta: number } {
    this.content[i] = has ? 1 : 0;
    const next = this.displayFor(i);
    const delta = this.deltaAbove([{ index: i, next }], scrollY);
    if (next !== this.display[i]) {
      this.display[i] = next;
      this.topsDirty = true;
    }
    return { height: next, delta };
  }

  /**
   * Moves the compression window. Returns the placeholders whose display height changed and the
   * scroll compensation for those above `scrollY`.
   */
  setFocus(i: number, scrollY: number): { changes: HeightChange[]; delta: number } {
    const focus = Math.max(0, Math.min(this.count - 1, i));
    if (focus === this.focus) return { changes: [], delta: 0 };
    const lo = Math.min(this.focus, focus) - this.radius;
    const hi = Math.max(this.focus, focus) + this.radius;
    this.focus = focus;
    const pending: { index: number; next: number }[] = [];
    for (let k = Math.max(0, lo); k <= Math.min(this.count - 1, hi); k++) {
      const next = this.displayFor(k);
      if (next !== this.display[k]) pending.push({ index: k, next });
    }
    const delta = this.deltaAbove(pending, scrollY);
    for (const p of pending) this.display[p.index] = p.next;
    if (pending.length > 0) this.topsDirty = true;
    return { changes: pending.map((p) => ({ index: p.index, height: p.next })), delta };
  }

  /** Typography changed: measurements no longer describe the layout. Heights stay as estimates. */
  invalidateMeasurements(): void {
    this.measured.fill(0);
    this.sumPx = 0;
    this.sumChars = 0;
  }

  /**
   * Re-estimates unmeasured sections from `fromIndex` with the current pxPerChar. Returns the
   * sections whose display height changed by more than `threshold` pixels.
   */
  reestimate(threshold = 1, fromIndex = 0): HeightChange[] {
    const changed: HeightChange[] = [];
    for (let i = Math.max(0, fromIndex); i < this.count; i++) {
      if (this.measured[i] === 1 || this.content[i] === 1) continue;
      this.trueHeights[i] = this.estimate(i);
      const next = this.displayFor(i);
      if (Math.abs(next - this.display[i]!) > threshold) {
        this.display[i] = next;
        changed.push({ index: i, height: next });
      }
    }
    if (changed.length > 0) this.topsDirty = true;
    return changed;
  }
}
