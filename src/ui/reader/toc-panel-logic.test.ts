import { describe, expect, it } from 'vitest';
import type { SpineItem, TocEntry } from '../../types.ts';
import {
  buildRows,
  filterRows,
  highlightedRowId,
  initialExpanded,
  spineRows,
  spineStartPercents,
  tocRows,
  visibleRows,
} from './toc-panel-logic.ts';

function entry(label: string, spine: number, children: TocEntry[] = [], fragment?: string): TocEntry {
  const e: TocEntry = { label, spine, children };
  if (fragment) e.fragment = fragment;
  return e;
}

function item(chars: number, linear = true, title?: string): SpineItem {
  const s: SpineItem = { idref: `i${chars}`, href: `${chars}.xhtml`, mediaType: 'application/xhtml+xml', chars, linear };
  if (title) s.title = title;
  return s;
}

// Part I (0) > One (1), Two (2) > Two point one (2#a); Part II (3) > Three (4); Appendix (6)
const toc: TocEntry[] = [
  entry('Part I', 0, [entry('One', 1), entry('Two', 2, [entry('Two point one', 2, [], 'a')])]),
  entry('Part II', 3, [entry('Three', 4)]),
  entry('Appendix', 6),
];
const rows = tocRows(toc);

describe('tocRows', () => {
  it('flattens in reading order with depth, parent, and group flags', () => {
    expect(rows.map((r) => r.label)).toEqual(['Part I', 'One', 'Two', 'Two point one', 'Part II', 'Three', 'Appendix']);
    expect(rows.map((r) => r.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1, 2, 0, 1, 0]);
    expect(rows.map((r) => r.parent)).toEqual([undefined, 0, 0, 2, undefined, 4, undefined]);
    expect(rows.map((r) => r.hasChildren)).toEqual([true, false, true, false, true, false, false]);
  });

  it('keeps fragments and leaves them undefined otherwise', () => {
    expect(rows[3]!.fragment).toBe('a');
    expect(rows[2]!.fragment).toBeUndefined();
  });

  it('assigns the parent to the nearest shallower row, not the first', () => {
    const r = tocRows([entry('A', 0, [entry('a1', 1)]), entry('B', 2, [entry('b1', 3)])]);
    expect(r[3]!.parent).toBe(2);
  });
});

describe('spineRows and buildRows', () => {
  const spine = [item(10, false, 'Cover'), item(100, true, 'Intro'), item(200), item(300, false), item(400)];

  it('lists linear items only and numbers untitled ones by spine position', () => {
    const r = spineRows(spine);
    expect(r.map((x) => [x.label, x.spine])).toEqual([
      ['Intro', 1],
      ['Section 3', 2],
      ['Section 5', 4],
    ]);
    expect(r.map((x) => x.id)).toEqual([0, 1, 2]);
    expect(r.every((x) => x.depth === 0 && !x.hasChildren && x.parent === undefined)).toBe(true);
  });

  it('treats an empty title as missing', () => {
    expect(spineRows([item(5, true, '')])[0]!.label).toBe('Section 1');
  });

  it('uses the TOC when present and the spine otherwise', () => {
    expect(buildRows({ toc, spine })).toHaveLength(7);
    expect(buildRows({ toc: [], spine })).toHaveLength(3);
  });
});

describe('spineStartPercents', () => {
  it('reports the share of linear characters before each item', () => {
    const p = spineStartPercents([item(100), item(300), item(600)]);
    expect(p).toEqual([0, 10, 40]);
  });

  it('skips non-linear items in both the total and the running sum', () => {
    const p = spineStartPercents([item(50, false), item(100), item(900, false), item(300)]);
    expect(p).toEqual([0, 0, 25, 25]);
  });

  it('returns zeros when nothing is linear', () => {
    expect(spineStartPercents([item(10, false), item(20, false)])).toEqual([0, 0]);
    expect(spineStartPercents([])).toEqual([]);
  });
});

describe('filterRows', () => {
  it('matches label substrings without regard to case and keeps depth', () => {
    const r = filterRows(rows, 'two');
    expect(r.map((x) => [x.label, x.depth])).toEqual([
      ['Two', 1],
      ['Two point one', 2],
    ]);
  });

  it('ignores surrounding whitespace and returns everything for a blank query', () => {
    expect(filterRows(rows, '  part ii ')).toHaveLength(1);
    expect(filterRows(rows, '')).toBe(rows);
    expect(filterRows(rows, '   ')).toBe(rows);
  });

  it('returns an empty list when nothing matches', () => {
    expect(filterRows(rows, 'zzz')).toEqual([]);
  });
});

describe('highlightedRowId', () => {
  it('picks the first row at the current spine', () => {
    expect(highlightedRowId(rows, 2)).toBe(2);
    expect(highlightedRowId(rows, 0)).toBe(0);
  });

  it('falls back to the last row before a spine the TOC skips', () => {
    expect(highlightedRowId(rows, 5)).toBe(5);
    expect(highlightedRowId(rows, 9)).toBe(6);
  });

  it('is undefined before the first entry or for an empty TOC', () => {
    expect(highlightedRowId(tocRows([entry('Late', 3)]), 1)).toBeUndefined();
    expect(highlightedRowId([], 0)).toBeUndefined();
  });

  it('prefers the greatest earlier spine when rows are out of order', () => {
    const r = tocRows([entry('A', 5), entry('B', 1), entry('C', 3)]);
    expect(highlightedRowId(r, 4)).toBe(2);
  });
});

describe('initialExpanded', () => {
  it('opens every group for a small TOC', () => {
    expect([...initialExpanded(rows, 5)].sort()).toEqual([0, 2, 4]);
    expect([...initialExpanded(rows, undefined)].sort()).toEqual([0, 2, 4]);
  });

  it('opens only the chain of groups around the highlighted row for a large TOC', () => {
    expect([...initialExpanded(rows, 3, 3)].sort()).toEqual([0, 2]);
    expect([...initialExpanded(rows, 5, 3)]).toEqual([4]);
    expect([...initialExpanded(rows, 6, 3)]).toEqual([]);
  });

  it('opens a highlighted group itself', () => {
    expect([...initialExpanded(rows, 2, 3)].sort()).toEqual([0, 2]);
  });

  it('opens nothing for a large TOC with no highlighted row', () => {
    expect(initialExpanded(rows, undefined, 3).size).toBe(0);
  });

  it('treats the limit as inclusive', () => {
    expect(initialExpanded(rows, undefined, rows.length).size).toBe(3);
    expect(initialExpanded(rows, undefined, rows.length - 1).size).toBe(0);
  });
});

describe('visibleRows', () => {
  it('shows everything when every group is open', () => {
    expect(visibleRows(rows, new Set([0, 2, 4]))).toHaveLength(7);
  });

  it('hides all descendants of a collapsed group, including nested open groups', () => {
    const shown = visibleRows(rows, new Set([2, 4]));
    expect(shown.map((r) => r.label)).toEqual(['Part I', 'Part II', 'Three', 'Appendix']);
  });

  it('hides only the collapsed subtree when a nested group closes', () => {
    const shown = visibleRows(rows, new Set([0, 4]));
    expect(shown.map((r) => r.label)).toEqual(['Part I', 'One', 'Two', 'Part II', 'Three', 'Appendix']);
  });

  it('shows top-level rows and leaves alone when nothing is open', () => {
    expect(visibleRows(rows, new Set()).map((r) => r.label)).toEqual(['Part I', 'Part II', 'Appendix']);
  });
});
