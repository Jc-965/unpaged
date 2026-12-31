import { describe, expect, it } from 'vitest';
import { parseContainer } from './container.ts';
import { parseOpf } from './opf.ts';
import { fileText, openEpub } from '../test/epub-fixture.ts';

function open(version: 2 | 3) {
  const files = openEpub(version);
  const opfPath = parseContainer(fileText(files, 'META-INF/container.xml'));
  return { files, opfPath, opf: parseOpf(fileText(files, opfPath), opfPath) };
}

describe('EPUB 2 package', () => {
  const { files, opfPath, opf } = open(2);

  it('finds the package document', () => {
    expect(opfPath).toBe('OEBPS/content.opf');
    expect(opf.version).toBe('2.0');
  });
  it('reads metadata', () => {
    expect(opf.title).toBe('The Harbour Lamps');
    expect(opf.author).toBe('First Author');
    expect(opf.language).toBe('en');
  });
  it('builds the spine with zip paths that exist', () => {
    expect(opf.spine.length).toBe(40);
    for (const ref of opf.spine) expect(files[opf.manifest.get(ref.idref)!.href]).toBeDefined();
  });
  it('locates the cover from its meta element and the NCX', () => {
    expect(opf.coverHref).toBe('OEBPS/Images/cover.jpg');
    expect(opf.ncxHref).toBe('OEBPS/toc.ncx');
    expect(opf.navHref).toBeUndefined();
  });
});

describe('EPUB 3 package', () => {
  const { opf } = open(3);

  it('reads metadata with two creators', () => {
    expect(opf.version).toBe('3.0');
    expect(opf.author).toBe('First Author, Second Author');
  });
  it('finds the cover and the navigation document by their properties', () => {
    expect(opf.coverHref).toBe('OEBPS/Images/cover.jpg');
    expect(opf.navHref).toBe('OEBPS/nav.xhtml');
    expect(opf.ncxHref).toBe('OEBPS/toc.ncx');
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
