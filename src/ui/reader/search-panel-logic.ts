/** Pure helpers for the search panel: grouping hits by chapter, splitting snippets for highlighting, and the result summary line. */
import type { SearchHit } from '../../epub/book-source.ts';
import type { SpineItem } from '../../types.ts';

export interface HitGroup {
  spine: number;
  title: string;
  hits: SearchHit[];
}

export interface SnippetSegment {
  text: string;
  match: boolean;
}

/** Display title for a spine index. Falls back to a one-based section number when the item has no title. */
export function chapterTitle(spine: SpineItem[], index: number): string {
  return spine[index]?.title || `Section ${index + 1}`;
}

/** Groups hits by spine index, in reading order. Hits keep their order within a group. */
export function groupHitsBySpine(hits: SearchHit[], spine: SpineItem[]): HitGroup[] {
  const bySpine = new Map<number, SearchHit[]>();
  for (const hit of hits) {
    const list = bySpine.get(hit.spine);
    if (list) list.push(hit);
    else bySpine.set(hit.spine, [hit]);
  }
  return [...bySpine.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, list]) => ({ spine: index, title: chapterTitle(spine, index), hits: list }));
}

/**
 * Splits a snippet into plain and matched segments. Matching is case-insensitive on the trimmed
 * query, the same rule the worker uses to find hits. Segments concatenate back to the snippet and
 * none is empty. When lowercasing changes the string length (Turkish dotted I, for example),
 * indexes into the lowercase copy do not map back, so the whole snippet is returned unmatched.
 */
export function splitSnippet(snippet: string, query: string): SnippetSegment[] {
  const needle = query.trim().toLowerCase();
  const lower = snippet.toLowerCase();
  if (!needle || lower.length !== snippet.length) return snippet ? [{ text: snippet, match: false }] : [];
  const segments: SnippetSegment[] = [];
  let from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) segments.push({ text: snippet.slice(from, at), match: false });
    segments.push({ text: snippet.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < snippet.length) segments.push({ text: snippet.slice(from), match: false });
  return segments;
}

/** One-line summary of a finished search. The worker stops at `limit`, so a full page means the true total is unknown. */
export function summarizeResults(hitCount: number, chapterCount: number, limit: number): string {
  if (hitCount === 0) return 'No matches.';
  if (hitCount >= limit) return `Showing the first ${limit} matches.`;
  const matches = hitCount === 1 ? '1 match' : `${hitCount} matches`;
  const chapters = chapterCount === 1 ? '1 chapter' : `${chapterCount} chapters`;
  return `${matches} in ${chapters}.`;
}
