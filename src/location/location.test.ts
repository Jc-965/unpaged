import { describe, expect, it } from 'vitest';
import { bookIdFromPath, buildReaderUrl, parseLocationParams, targetFromParams } from './location.ts';

describe('reader URLs', () => {
  it('round trips a location', () => {
    const url = buildReaderUrl('abc123', { spine: 42, offset: 15327 });
    expect(url).toBe('/read/abc123?chapter=42&loc=15327');
    const u = new URL(url, 'http://x');
    expect(bookIdFromPath(u.pathname)).toBe('abc123');
    expect(parseLocationParams(u.search)).toEqual({ spine: 42, offset: 15327 });
  });
  it('omits malformed or missing params', () => {
    expect(parseLocationParams('?chapter=-1&loc=abc')).toEqual({});
    expect(parseLocationParams('?chapter=3')).toEqual({ spine: 3 });
    expect(parseLocationParams('')).toEqual({});
  });
  it('encodes fragment targets and parses them back', () => {
    const url = buildReaderUrl('id', { spine: 7, fragment: 'fn 1' });
    expect(url).toBe('/read/id?chapter=7&frag=fn+1');
    expect(parseLocationParams(new URL(url, 'http://x').search)).toEqual({ spine: 7, fragment: 'fn 1' });
    expect(buildReaderUrl('id', { spine: 7, offset: 3, fragment: 'x' })).toBe('/read/id?chapter=7&loc=3');
    expect(targetFromParams('?loc=5')).toBeUndefined();
    expect(targetFromParams('?chapter=2')).toEqual({ spine: 2 });
  });

  it('builds a bare URL without a location and floors offsets', () => {
    expect(buildReaderUrl('id')).toBe('/read/id');
    expect(buildReaderUrl('id', { spine: 0, offset: 12.7 })).toBe('/read/id?chapter=0&loc=12');
  });
  it('extracts book ids only from read paths', () => {
    expect(bookIdFromPath('/')).toBeUndefined();
    expect(bookIdFromPath('/read/')).toBeUndefined();
    expect(bookIdFromPath('/read/a%20b/extra')).toBe('a b');
  });
});
