import { describe, expect, it } from 'vitest';
import { parseContainer } from './container.ts';
import { parseOpf } from './opf.ts';
import { fileText, hasFixture, loadFixture } from '../test/fixtures.ts';

describe.skipIf(!hasFixture('authors-pov.epub'))('EPUB 2 fixture (The Author\'s POV)', () => {
  const files = loadFixture('authors-pov.epub');
  const opfPath = parseContainer(fileText(files, 'META-INF/container.xml'));
  const opf = parseOpf(fileText(files, opfPath), opfPath);

  it('finds the package document', () => {
    expect(opfPath).toBe('OEBPS/content.opf');
    expect(opf.version).toBe('2.0');
  });
  it('reads metadata', () => {
    expect(opf.title).toBe("The Author's POV");
    expect(opf.author).toBe('Entrail_Ji');
  });
  it('builds the spine with zip paths', () => {
    expect(opf.spine.length).toBeGreaterThan(800);
    const first = opf.manifest.get(opf.spine[0]!.idref)!;
    expect(first.href.startsWith('OEBPS/')).toBe(true);
    expect(files[first.href]).toBeDefined();
  });
  it('locates the cover and the NCX', () => {
    expect(opf.coverHref).toBeDefined();
    expect(files[opf.coverHref!]).toBeDefined();
    expect(opf.ncxHref).toBe('OEBPS/toc.ncx');
    expect(opf.navHref).toBeUndefined();
  });
});

describe.skipIf(!hasFixture('circle-of-inevitability.epub'))('EPUB 3 fixture (Circle of Inevitability)', () => {
  const files = loadFixture('circle-of-inevitability.epub');
  const opfPath = parseContainer(fileText(files, 'META-INF/container.xml'));
  const opf = parseOpf(fileText(files, opfPath), opfPath);

  it('reads metadata with two creators', () => {
    expect(opf.version).toBe('3.0');
    expect(opf.title).toBe('Circle Of Inevitability');
    expect(opf.author).toBe('Cuttlefish, Cktalon');
    expect(opf.language).toBe('en');
  });
  it('finds cover by properties and nav by properties', () => {
    expect(opf.coverHref).toBe('EPUB/COI_cover.jpg');
    expect(opf.navHref).toBe('EPUB/nav.xhtml');
    expect(opf.ncxHref).toBe('EPUB/toc.ncx');
  });
  it('spine has more than a thousand items that all exist', () => {
    expect(opf.spine.length).toBeGreaterThan(1000);
    for (const ref of opf.spine) {
      expect(files[opf.manifest.get(ref.idref)!.href]).toBeDefined();
    }
  });
});

describe('parseOpf on synthetic input', () => {
  it('falls back to meta name=cover and handles linear=no and encoded hrefs', () => {
    const xml = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>T</dc:title><dc:creator>A</dc:creator>
    <meta name="cover" content="img1"/>
  </metadata>
  <manifest>
    <item id="img1" href="Images/my%20cover.jpg" media-type="image/jpeg"/>
    <item id="c1" href="Text/ch%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx"><itemref idref="c1"/><itemref idref="c2" linear="no"/><itemref idref="missing"/></spine>
</package>`;
    const opf = parseOpf(xml, 'OPS/book.opf');
    expect(opf.coverHref).toBe('OPS/Images/my cover.jpg');
    expect(opf.spine).toEqual([
      { idref: 'c1', linear: true },
      { idref: 'c2', linear: false },
    ]);
    expect(opf.manifest.get('c1')!.href).toBe('OPS/Text/ch 1.xhtml');
    expect(opf.ncxHref).toBe('OPS/toc.ncx');
  });
});
