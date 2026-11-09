import { describe, expect, it } from 'vitest';
import { parseContainer } from './container.ts';
import { parseOpf } from './opf.ts';
import { flattenToc, parseNav, parseNcx, resolveToc, spineIndexByPath } from './toc.ts';
import { fileText, hasFixture, loadFixture } from '../test/fixtures.ts';

function spineHrefs(files: ReturnType<typeof loadFixture>) {
  const opfPath = parseContainer(fileText(files, 'META-INF/container.xml'));
  const opf = parseOpf(fileText(files, opfPath), opfPath);
  return { opf, hrefs: opf.spine.map((s) => opf.manifest.get(s.idref)!.href) };
}

describe.skipIf(!hasFixture('authors-pov.epub'))('NCX (EPUB 2 fixture)', () => {
  const files = loadFixture('authors-pov.epub');
  const { opf, hrefs } = spineHrefs(files);
  const toc = resolveToc(parseNcx(fileText(files, opf.ncxHref!), opf.ncxHref!), spineIndexByPath(hrefs));

  it('maps every entry to a spine index in increasing order', () => {
    const flat = flattenToc(toc);
    expect(flat.length).toBeGreaterThan(800);
    for (let i = 1; i < flat.length; i++) expect(flat[i]!.spine).toBeGreaterThanOrEqual(flat[i - 1]!.spine);
    expect(flat.some((e) => /Chapter 399/.test(e.label))).toBe(true);
  });
});

describe.skipIf(!hasFixture('circle-of-inevitability.epub'))('nav (EPUB 3 fixture)', () => {
  const files = loadFixture('circle-of-inevitability.epub');
  const { opf, hrefs } = spineHrefs(files);
  const toc = resolveToc(parseNav(fileText(files, opf.navHref!), opf.navHref!), spineIndexByPath(hrefs));

  it('parses nav entries and resolves them', () => {
    const flat = flattenToc(toc);
    expect(flat.length).toBeGreaterThan(1000);
    expect(flat.every((e) => e.spine >= 0 && e.spine < hrefs.length)).toBe(true);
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
