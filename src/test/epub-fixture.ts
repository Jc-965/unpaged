import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export type ZipFiles = Record<string, Uint8Array>;

/** Cover bytes that start like a JPEG. The importer stores them without decoding. */
export const COVER = new Uint8Array(2048).fill(7);
COVER.set([0xff, 0xd8, 0xff, 0xe0]);

const PARAGRAPH = 'The lamps along the harbour were lit one by one while the last ferry crossed the bay.';

function chapter(n: number): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter ${n}</title></head>
  <body>
    <h1 id="title">Chapter ${n}</h1>
${`    <p>${PARAGRAPH}</p>\n`.repeat(12)}  </body>
</html>`;
}

/**
 * Builds a small book in memory. Version 2 has an NCX table of contents and names its cover in a
 * <meta> element. Version 3 has a navigation document, a second creator, and a cover property.
 */
export function buildEpub(version: 2 | 3, chapters = 40): Uint8Array<ArrayBuffer> {
  const numbers = Array.from({ length: chapters }, (_, i) => i + 1);
  const items = numbers.map((n) => `<item id="c${n}" href="Text/ch${n}.xhtml" media-type="application/xhtml+xml"/>`);
  const files: ZipFiles = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
    'OEBPS/Images/cover.jpg': COVER,
    'OEBPS/toc.ncx': strToU8(`<?xml version="1.0"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>
${numbers.map((n) => `<navPoint id="n${n}"><navLabel><text>Chapter ${n}</text></navLabel><content src="Text/ch${n}.xhtml#title"/></navPoint>`).join('\n')}
</navMap></ncx>`),
  };
  for (const n of numbers) files[`OEBPS/Text/ch${n}.xhtml`] = strToU8(chapter(n));

  if (version === 3) {
    files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>
${numbers.map((n) => `<li><a href="Text/ch${n}.xhtml">Chapter ${n}</a></li>`).join('\n')}
</ol></nav></body></html>`);
    items.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  }
  const cover = version === 3 ? ' properties="cover-image"' : '';
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version}.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Harbour Lamps</dc:title>
    <dc:creator>First Author</dc:creator>${version === 3 ? '<dc:creator>Second Author</dc:creator>' : '<meta name="cover" content="cover"/>'}
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="cover" href="Images/cover.jpg" media-type="image/jpeg"${cover}/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${items.join('\n    ')}
  </manifest>
  <spine toc="ncx">${numbers.map((n) => `<itemref idref="c${n}"/>`).join('')}</spine>
</package>`);
  // A fixed timestamp keeps the bytes, and so the book id, the same on every run.
  return zipSync(files, { mtime: new Date(2026, 0, 1) });
}

export function openEpub(version: 2 | 3, chapters?: number): ZipFiles {
  return unzipSync(buildEpub(version, chapters));
}

export function fileText(files: ZipFiles, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`missing ${path}`);
  return strFromU8(bytes);
}
