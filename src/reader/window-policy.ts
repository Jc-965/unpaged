/**
 * Decides which spine sections hold content. Pure and level-triggered: it keeps the current
 * intersection state of every section (near band, far band) as reported by the observers and
 * derives the mounted set from that state, so a jump that replaces the set cannot strand a section
 * that is still inside a band without a fresh observer callback.
 *
 * mounted = inNear ∪ (mounted ∩ inFar) ∪ pinned, capped by evicting the sections farthest from
 * the focus that are outside the far band and not pinned.
 */

export interface WindowPolicyOptions {
  count: number;
  cap?: number;
}

export class WindowPolicy {
  readonly count: number;
  private readonly cap: number;
  private readonly inNear = new Set<number>();
  private readonly inFar = new Set<number>();
  private readonly set = new Set<number>();
  private readonly pinned = new Set<number>();
  private focus = 0;

  constructor(opts: WindowPolicyOptions) {
    this.count = opts.count;
    this.cap = opts.cap ?? 16;
  }

  mounted(): ReadonlySet<number> {
    return this.set;
  }

  has(i: number): boolean {
    return this.set.has(i);
  }

  setFocus(i: number): void {
    this.focus = i;
  }

  private valid(i: number): boolean {
    return Number.isInteger(i) && i >= 0 && i < this.count;
  }

  /** Records a near-band observation. Does not recompute. */
  observeNear(i: number, intersecting: boolean): void {
    if (!this.valid(i)) return;
    if (intersecting) this.inNear.add(i);
    else this.inNear.delete(i);
  }

  /** Records a far-band observation. Does not recompute. */
  observeFar(i: number, intersecting: boolean): void {
    if (!this.valid(i)) return;
    if (intersecting) this.inFar.add(i);
    else this.inFar.delete(i);
  }

  /** Pins `i` and its neighbours for a navigation. Recomputes. */
  jumpTo(i: number): boolean {
    if (!this.valid(i)) return false;
    this.focus = i;
    this.pinned.clear();
    for (const n of [i - 1, i, i + 1]) if (this.valid(n)) this.pinned.add(n);
    return this.recompute();
  }

  /** Drops the navigation pins once the observers describe the new region. Recomputes. */
  clearPinned(): boolean {
    if (this.pinned.size === 0) return false;
    this.pinned.clear();
    return this.recompute();
  }

  /** Derives the mounted set from the recorded state. Returns true when the set changed. */
  recompute(): boolean {
    const next = new Set<number>(this.inNear);
    for (const i of this.set) if (this.inFar.has(i)) next.add(i);
    for (const i of this.pinned) next.add(i);
    if (next.size > this.cap) {
      const victims = Array.from(next)
        .filter((n) => !this.inFar.has(n) && !this.pinned.has(n))
        .sort((a, b) => Math.abs(b - this.focus) - Math.abs(a - this.focus));
      while (next.size > this.cap && victims.length > 0) next.delete(victims.shift()!);
    }
    let changed = next.size !== this.set.size;
    if (!changed) for (const i of next) if (!this.set.has(i)) (changed = true);
    if (changed) {
      this.set.clear();
      for (const i of next) this.set.add(i);
    }
    return changed;
  }
}
