import { describe, expect, it } from 'vitest';
import { parseContainer } from './container.ts';
import { parseOpf } from './opf.ts';
import { flattenToc, parseNav, parseNcx, resolveToc, spineIndexByPath } from './toc.ts';
import { fileText, openEpub } from '../test/epub-fixture.ts';

function open(version: 2 | 3) {
  const files = openEpub(version);
  const opfPath = parseContainer(fileText(files, 'META-INF/container.xml'));
  const opf = parseOpf(fileText(files, opfPath), opfPath);
  return { files, opf, spine: spineIndexByPath(opf.spine.map((s) => opf.manifest.get(s.idref)!.href)) };
}

describe('table of contents in a package', () => {
  it('resolves every NCX entry to its chapter and keeps the fragment', () => {
    const { files, opf, spine } = open(2);
    const flat = flattenToc(resolveToc(parseNcx(fileText(files, opf.ncxHref!), opf.ncxHref!), spine));
    expect(flat.map((e) => e.spine)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(flat[11]).toMatchObject({ label: 'Chapter 12', fragment: 'title' });
  });
  it('resolves every navigation document entry to its chapter', () => {
    const { files, opf, spine } = open(3);
    const flat = flattenToc(resolveToc(parseNav(fileText(files, opf.navHref!), opf.navHref!), spine));
    expect(flat.map((e) => e.spine)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(flat[11]!.label).toBe('Chapter 12');
  });
});

describe('resolveToc', () => {
  it('drops entries outside the spine and lifts their children, keeps fragments', () => {
    const idx = spineIndexByPath(['a.xhtml', 'b.xhtml']);
    const raw = [
      { label: 'Front', href: 'cover.xhtml', children: [{ label: 'A', href: 'a.xhtml', children: [] }] },
      { label: 'B2', href: 'b.xhtml#part2', children: [] },
      { label: 'No href', children: [] },
    ];
    expect(resolveToc(raw, idx)).toEqual([
      { label: 'A', spine: 0, children: [] },
      { label: 'B2', spine: 1, fragment: 'part2', children: [] },
    ]);
  });
  it('parses nested nav lists', () => {
    const nav = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="toc"><ol>
        <li><a href="c1.xhtml">One</a><ol><li><a href="c1.xhtml#s1">One point one</a></li></ol></li>
        <li><span>Group</span><ol><li><a href="c2.xhtml">Two</a></li></ol></li>
      </ol></nav></body></html>`;
    const raw = parseNav(nav, 'EPUB/nav.xhtml');
    expect(raw[0]!.label).toBe('One');
    expect(raw[0]!.children[0]!.href).toBe('EPUB/c1.xhtml#s1');
    expect(raw[1]!.label).toBe('Group');
    expect(raw[1]!.href).toBeUndefined();
    const toc = resolveToc(raw, spineIndexByPath(['EPUB/c1.xhtml', 'EPUB/c2.xhtml']));
    expect(toc.map((e) => e.label)).toEqual(['One', 'Group']);
    expect(toc[1]).toEqual({ label: 'Group', spine: 1, children: [{ label: 'Two', spine: 1, children: [] }] });
  });
});
