import type { BookStructure, SpineItem, TocEntry } from '../../types.ts';
import { flattenToc } from '../../epub/toc.ts';

/**
 * Pure helpers behind the table of contents panel: the flattened row model, percent figures,
 * filtering, the highlighted row, and which groups start open. Nothing here touches the DOM.
 */

/** A TOC entry flattened into reading order. `id` equals the row's index in the rows array. */
export interface TocRow {
  id: number;
  label: string;
  spine: number;
  fragment: string | undefined;
  depth: number;
  hasChildren: boolean;
  /** Id of the enclosing group, undefined at the top level. */
  parent: number | undefined;
}

/** Above this many entries, only the groups around the current chapter start open. */
export const EXPAND_ALL_LIMIT = 60;

export function tocRows(toc: TocEntry[]): TocRow[] {
  // stack[d] is the id of the most recent row at depth d, so stack[depth - 1] is the parent.
  const stack: number[] = [];
  return flattenToc(toc).map((entry, id) => {
    stack.length = entry.depth;
    const parent = stack[entry.depth - 1];
    stack.push(id);
    return {
      id,
      label: entry.label,
      spine: entry.spine,
      fragment: entry.fragment,
      depth: entry.depth,
      hasChildren: entry.children.length > 0,
      parent,
    };
  });
}

/** One row per linear spine item, labelled by the item title or by its 1-based spine position. */
export function spineRows(spine: SpineItem[]): TocRow[] {
  const rows: TocRow[] = [];
  spine.forEach((item, spineIndex) => {
    if (!item.linear) return;
    rows.push({
      id: rows.length,
      label: item.title || `Section ${spineIndex + 1}`,
      spine: spineIndex,
      fragment: undefined,
      depth: 0,
      hasChildren: false,
      parent: undefined,
    });
  });
  return rows;
}

/** Rows for a book. Falls back to the spine when the TOC is empty. */
export function buildRows(structure: Pick<BookStructure, 'toc' | 'spine'>): TocRow[] {
  return structure.toc.length > 0 ? tocRows(structure.toc) : spineRows(structure.spine);
}

/**
 * Percent of the book's linear characters that precede each spine item, indexed by spine.
 * Non-linear items contribute nothing, matching percentForLocation in the progress store.
 */
export function spineStartPercents(spine: Pick<SpineItem, 'chars' | 'linear'>[]): number[] {
  let total = 0;
  for (const item of spine) if (item.linear) total += item.chars;
  const percents: number[] = [];
  let before = 0;
  for (const item of spine) {
    percents.push(total > 0 ? (before / total) * 100 : 0);
    if (item.linear) before += item.chars;
  }
  return percents;
}

/** Case-insensitive substring match on the label. An empty or blank query keeps every row. */
export function filterRows(rows: TocRow[], query: string): TocRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => row.label.toLowerCase().includes(needle));
}

/**
 * The row to mark as current: the row with the greatest spine at or before currentSpine, the
 * first in reading order on ties. A chapter the TOC skips therefore highlights the heading above
 * it, and a group header that shares a file with its first child wins over the child.
 */
export function highlightedRowId(rows: TocRow[], currentSpine: number): number | undefined {
  let best: TocRow | undefined;
  for (const row of rows) {
    if (row.spine > currentSpine) continue;
    if (!best || row.spine > best.spine) best = row;
  }
  return best?.id;
}

/**
 * Groups that start open. At or below `limit` entries every group opens. Above it only the
 * highlighted row's chain of groups opens, including the highlighted row itself when it is a group.
 */
export function initialExpanded(rows: TocRow[], highlighted: number | undefined, limit = EXPAND_ALL_LIMIT): Set<number> {
  if (rows.length <= limit) return new Set(rows.filter((row) => row.hasChildren).map((row) => row.id));
  const open = new Set<number>();
  let id = highlighted;
  while (id !== undefined) {
    const row = rows[id];
    if (!row) break;
    if (row.hasChildren) open.add(row.id);
    id = row.parent;
  }
  return open;
}

/** Rows shown in tree mode: a row appears only when every group above it is expanded. */
export function visibleRows(rows: TocRow[], expanded: ReadonlySet<number>): TocRow[] {
  const shown: TocRow[] = [];
  let collapsedDepth: number | undefined;
  for (const row of rows) {
    if (collapsedDepth !== undefined && row.depth > collapsedDepth) continue;
    collapsedDepth = row.hasChildren && !expanded.has(row.id) ? row.depth : undefined;
    shown.push(row);
  }
  return shown;
}
