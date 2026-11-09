import { describe, expect, it } from 'vitest';
import { dirname, isExternalHref, resolvePath, splitFragment } from './paths.ts';

describe('resolvePath', () => {
  it('resolves relative to a directory', () => {
    expect(resolvePath('OEBPS/Text', '../Images/a.jpg')).toBe('OEBPS/Images/a.jpg');
    expect(resolvePath('OEBPS', 'Text/ch1.xhtml')).toBe('OEBPS/Text/ch1.xhtml');
    expect(resolvePath('', 'ch1.xhtml')).toBe('ch1.xhtml');
  });
  it('drops fragments and queries and decodes percent escapes', () => {
    expect(resolvePath('EPUB', 'ch%201.xhtml#sec')).toBe('EPUB/ch 1.xhtml');
    expect(resolvePath('EPUB', './a.xhtml?x=1')).toBe('EPUB/a.xhtml');
  });
  it('treats a leading slash as the zip root', () => {
    expect(resolvePath('OEBPS', '/OEBPS/x.xhtml')).toBe('OEBPS/x.xhtml');
  });
  it('does not escape above the root', () => {
    expect(resolvePath('a', '../../x')).toBe('x');
  });
});

describe('helpers', () => {
  it('dirname and splitFragment', () => {
    expect(dirname('a/b/c.xhtml')).toBe('a/b');
    expect(dirname('c.xhtml')).toBe('');
    expect(splitFragment('a.xhtml#f')).toEqual({ path: 'a.xhtml', fragment: 'f' });
    expect(splitFragment('a.xhtml')).toEqual({ path: 'a.xhtml' });
  });
  it('detects external hrefs', () => {
    expect(isExternalHref('https://x.y/z')).toBe(true);
    expect(isExternalHref('mailto:a@b.c')).toBe(true);
    expect(isExternalHref('Text/ch1.xhtml')).toBe(false);
    expect(isExternalHref('#frag')).toBe(false);
  });
});
