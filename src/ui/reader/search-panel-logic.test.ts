import { describe, expect, it } from 'vitest';
import type { SearchHit } from '../../epub/book-source.ts';
import type { SpineItem } from '../../types.ts';
import { chapterTitle, groupHitsBySpine, splitSnippet, summarizeResults } from './search-panel-logic.ts';

function item(title?: string): SpineItem {
  return { idref: 'x', href: 'x.xhtml', mediaType: 'application/xhtml+xml', chars: 0, linear: true, ...(title === undefined ? {} : { title }) };
}

function hit(spine: number, occurrence: number, snippet = ''): SearchHit {
  return { spine, occurrence, snippet };
}

describe('chapterTitle', () => {
  const spine = [item('Preface'), item(), item('')];

  it('uses the spine item title', () => {
    expect(chapterTitle(spine, 0)).toBe('Preface');
  });

  it('falls back to a one-based section number without a title', () => {
    expect(chapterTitle(spine, 1)).toBe('Section 2');
  });

  it('treats an empty title as missing', () => {
    expect(chapterTitle(spine, 2)).toBe('Section 3');
  });

  it('handles an index past the end of the spine', () => {
    expect(chapterTitle(spine, 9)).toBe('Section 10');
  });
});

describe('groupHitsBySpine', () => {
  const spine = [item('One'), item('Two'), item()];

  it('returns no groups for no hits', () => {
    expect(groupHitsBySpine([], spine)).toEqual([]);
  });

  it('groups consecutive hits by spine and keeps their order', () => {
    const hits = [hit(0, 0), hit(0, 1), hit(2, 0), hit(2, 1), hit(2, 2)];
    const groups = groupHitsBySpine(hits, spine);
    expect(groups.map((g) => g.spine)).toEqual([0, 2]);
    expect(groups[0]!.hits).toEqual([hit(0, 0), hit(0, 1)]);
    expect(groups[1]!.hits.map((h) => h.occurrence)).toEqual([0, 1, 2]);
  });

  it('labels each group with the chapter title or section number', () => {
    const groups = groupHitsBySpine([hit(1, 0), hit(2, 0)], spine);
    expect(groups.map((g) => g.title)).toEqual(['Two', 'Section 3']);
  });

  it('orders groups by spine index even when hits arrive out of order', () => {
    const groups = groupHitsBySpine([hit(2, 0), hit(0, 0), hit(2, 1), hit(1, 0)], spine);
    expect(groups.map((g) => g.spine)).toEqual([0, 1, 2]);
    expect(groups[2]!.hits.map((h) => h.occurrence)).toEqual([0, 1]);
  });
});

describe('splitSnippet', () => {
  it('wraps a single occurrence between plain text', () => {
    expect(splitSnippet('…the white whale swam…', 'whale')).toEqual([
      { text: '…the white ', match: false },
      { text: 'whale', match: true },
      { text: ' swam…', match: false },
    ]);
  });

  it('matches case-insensitively and keeps the snippet casing', () => {
    expect(splitSnippet('Whale, WHALE, whale', 'wHaLe')).toEqual([
      { text: 'Whale', match: true },
      { text: ', ', match: false },
      { text: 'WHALE', match: true },
      { text: ', ', match: false },
      { text: 'whale', match: true },
    ]);
  });

  it('emits no empty segments at the edges or between adjacent matches', () => {
    expect(splitSnippet('abab', 'ab')).toEqual([
      { text: 'ab', match: true },
      { text: 'ab', match: true },
    ]);
  });

  it('does not overlap matches', () => {
    expect(splitSnippet('aaa', 'aa')).toEqual([
      { text: 'aa', match: true },
      { text: 'a', match: false },
    ]);
  });

  it('trims the query before matching', () => {
    expect(splitSnippet('a whale here', '  whale ')).toEqual([
      { text: 'a ', match: false },
      { text: 'whale', match: true },
      { text: ' here', match: false },
    ]);
  });

  it('returns one plain segment for a blank query', () => {
    expect(splitSnippet('some text', '   ')).toEqual([{ text: 'some text', match: false }]);
  });

  it('returns one plain segment when nothing matches', () => {
    expect(splitSnippet('some text', 'xyz')).toEqual([{ text: 'some text', match: false }]);
  });

  it('returns nothing for an empty snippet', () => {
    expect(splitSnippet('', 'whale')).toEqual([]);
  });

  it('leaves a snippet unmatched when lowercasing changes its length', () => {
    const snippet = 'İstanbul is a city';
    expect(snippet.toLowerCase().length).not.toBe(snippet.length);
    expect(splitSnippet(snippet, 'city')).toEqual([{ text: snippet, match: false }]);
  });

  it('concatenates back to the snippet', () => {
    const snippet = '…Call me Ishmael. Some years ago, never mind how long…';
    for (const query of ['me', 'ISH', 'a', 'z', '…']) {
      expect(splitSnippet(snippet, query).map((s) => s.text).join('')).toBe(snippet);
    }
  });
});

describe('summarizeResults', () => {
  it('reports no matches', () => {
    expect(summarizeResults(0, 0, 300)).toBe('No matches.');
  });

  it('uses singular forms for one hit in one chapter', () => {
    expect(summarizeResults(1, 1, 300)).toBe('1 match in 1 chapter.');
  });

  it('uses plural forms', () => {
    expect(summarizeResults(12, 3, 300)).toBe('12 matches in 3 chapters.');
    expect(summarizeResults(2, 1, 300)).toBe('2 matches in 1 chapter.');
  });

  it('says the page is truncated when the limit is reached', () => {
    expect(summarizeResults(300, 40, 300)).toBe('Showing the first 300 matches.');
    expect(summarizeResults(299, 40, 300)).toBe('299 matches in 40 chapters.');
  });
});
