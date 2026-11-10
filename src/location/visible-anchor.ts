import type { Location } from '../types.ts';
import { pointToOffset, rectForOffset } from './text-anchor.ts';

/** A reading position together with where its first character sat in the viewport. */
export interface VisibleAnchor {
  location: Location;
  /** rect.top of the anchored character, in viewport pixels. */
  viewportY: number;
  snippet: string;
}

export interface SectionLookup {
  /** The chapter body element for a spine index when its content is rendered. */
  bodyFor(spine: number): HTMLElement | undefined;
  /** The spine index whose section contains scroller y (scrollTop plus viewport y). */
  indexAtY(y: number): number;
  /** Current scroll offset of the reading scroller. */
  scrollTop(): number;
  /** Visible height of the reading scroller. */
  viewportHeight(): number;
}

interface Caret {
  node: Node;
  offset: number;
}

function caretFromPoint(x: number, y: number): Caret | undefined {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  }
  return undefined;
}

function bodyOf(node: Node): { body: HTMLElement; spine: number } | undefined {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const body = el?.closest<HTMLElement>('.chapter-body');
  const section = body?.closest<HTMLElement>('[data-spine]');
  if (!body || !section) return undefined;
  return { body, spine: Number(section.dataset.spine) };
}

/**
 * Finds the first visible text position at or below `topInset`, sampling across the column.
 * Returns undefined when no rendered text is under the sample points (placeholder regions).
 */
export function findVisibleAnchor(column: HTMLElement, topInset: number, lookup: SectionLookup): VisibleAnchor | undefined {
  const rect = column.getBoundingClientRect();
  if (rect.width <= 0) return undefined;
  const xs = [rect.left + Math.min(24, rect.width / 4), rect.left + rect.width / 2, rect.right - Math.min(24, rect.width / 4)];
  const maxY = Math.min(lookup.viewportHeight() - 1, topInset + 12 * 8);
  for (let y = topInset + 1; y <= maxY; y += 8) {
    for (const x of xs) {
      const caret = caretFromPoint(x, y);
      if (!caret) continue;
      if (caret.node.nodeType === Node.TEXT_NODE && !/\S/.test((caret.node as Text).data)) continue;
      const found = bodyOf(caret.node);
      if (!found) continue;
      const offset = pointToOffset(found.body, caret.node, caret.offset);
      const charRect = rectForOffset(found.body, offset);
      if (!charRect || charRect.height === 0) continue;
      // The resolved character must be near the sample, otherwise the caret landed in a gap.
      if (charRect.top > y + 200 || charRect.bottom < topInset - 200) continue;
      return { location: { spine: found.spine, offset }, viewportY: charRect.top, snippet: snippetFrom(found.body, offset) };
    }
  }
  return fallbackAnchor(topInset, lookup);
}

/** Walks the section under the viewport top for the first text whose box reaches below the inset. */
function fallbackAnchor(topInset: number, lookup: SectionLookup): VisibleAnchor | undefined {
  const spine = lookup.indexAtY(lookup.scrollTop() + topInset);
  for (const candidate of [spine, spine + 1]) {
    const body = lookup.bodyFor(candidate);
    if (!body) continue;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let consumed = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (/\S/.test(node.data)) {
        range.selectNodeContents(node);
        const rects = range.getClientRects();
        for (const r of Array.from(rects)) {
          if (r.height > 0 && r.bottom > topInset) {
            const first = node.data.search(/\S/);
            const offset = consumed + Math.max(0, first);
            return { location: { spine: candidate, offset }, viewportY: r.top, snippet: snippetFrom(body, offset) };
          }
        }
      }
      consumed += node.data.length;
    }
  }
  return undefined;
}

function snippetFrom(body: HTMLElement, offset: number): string {
  return (body.textContent ?? '').slice(offset, offset + 80).replace(/\s+/g, ' ').trim();
}
