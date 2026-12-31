// Generates fixtures/synthetic.epub: an EPUB 3 with nav and NCX, 600 chapters of varied length,
// indented markup, an image, internal links with fragments, footnotes, a Chinese chapter, and publisher CSS
// that tries to override the reader's typography.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const CHAPTERS = Number(process.argv[2] ?? 600);
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const WORDS = 'the quick brown fox jumps over a lazy dog while reading long novels late into the night and wondering whether the next chapter will finally explain what happened to the archivist who vanished from the tower'.split(' ');

function sentence() {
  const n = 6 + Math.floor(rand() * 14);
  const words = Array.from({ length: n }, () => WORDS[Math.floor(rand() * WORDS.length)]);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(' ') + '.';
}
function paragraph() {
  return Array.from({ length: 2 + Math.floor(rand() * 5) }, sentence).join(' ');
}

const files = {};
const put = (path, text) => (files[path] = strToU8(text));

// A 4x4 red PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFklEQVR4nGP8z8DwnwEPYMInOVwVAACXSgQBj+7GSQAAAABJRU5ErkJggg==',
  'base64',
);
files['mimetype'] = strToU8('application/epub+zip');
put('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
files['OEBPS/Images/red.png'] = new Uint8Array(PNG);
put('OEBPS/Images/cover.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#334155"/><text x="150" y="200" fill="#fff" font-size="28" text-anchor="middle">Synthetic</text></svg>`);
put('OEBPS/Styles/book.css', `@import url("other.css");
@font-face { font-family: "Nope"; src: url(nope.ttf); }
body { font-family: "Comic Sans MS", cursive; color: red; background: yellow; font-size: 40px; line-height: 3; margin: 200px; }
p { text-align: left; text-indent: 4em; color: blue; }
p.center { text-align: center; }
.italic { font-style: italic; }
.small-caps { font-variant: small-caps; }
h1, h2 { font-family: Impact; color: lime; position: fixed; }
@media screen { .hidden-on-screen { display: none; } }
a:hover { color: pink; }
`);

const manifest = [
  `<item id="cover-image" href="Images/cover.svg" media-type="image/svg+xml" properties="cover-image"/>`,
  `<item id="red" href="Images/red.png" media-type="image/png"/>`,
  `<item id="css" href="Styles/book.css" media-type="text/css"/>`,
  `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
  `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
];
const spine = [];
const navItems = [];
const ncxPoints = [];

function wrap(title, body) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${title}</title><link rel="stylesheet" type="text/css" href="../Styles/book.css"/>
<style>p { font-size: 50px !important; }</style>
<script>document.title = 'pwned'</script></head>
<body>${body}</body></html>`;
}

for (let i = 1; i <= CHAPTERS; i++) {
  const title = `Chapter ${i}: ${sentence().slice(0, 30)}`;
  let paras;
  if (i % 50 === 0) paras = 120 + Math.floor(rand() * 80); // very long chapter
  else if (i % 7 === 0) paras = 3 + Math.floor(rand() * 4); // very short chapter
  else paras = 18 + Math.floor(rand() * 20);
  let body = `<h1 id="title">${title}</h1>\n`;
  for (let p = 0; p < paras; p++) {
    let text = paragraph();
    if (p === 2 && i % 3 === 0) text = `<span class="italic">${text}</span>`;
    if (p === 4) body += `<p/>\n`;
    if (p === 5 && i % 10 === 0) body += `<p class="center" id="break">* * *</p>\n`;
    body += `\n    <p id="p${p}">${text}</p>\n`;
  }
  if (i === 5) body += `<p>An image follows.</p><p><img src="../Images/red.png" alt="A red square" width="200" height="200"/></p>\n<p>And an SVG image: <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40"><image xlink:href="../Images/red.png" width="40" height="40"/></svg></p>`;
  if (i === 10) body += `<p>See <a href="ch020.xhtml#p10">paragraph eleven of chapter twenty</a>, or <a href="ch300.xhtml">chapter three hundred</a>, or an <a href="https://example.com/x">external page</a>, or <a href="#p3">back up this chapter</a>.</p>`;
  if (i === 12) body += `<p>A claim with a note.<a epub:type="noteref" href="#fn1" id="ref1">1</a></p><aside epub:type="footnote" id="fn1"><p>1. The footnote text, which is long enough to read.</p></aside>`;
  if (i === 15) body = `<h1>第十五章：黄昏之城</h1>\n` + Array.from({ length: 30 }, () => `<p>夜色渐深，城市的灯火像散落的星辰。她沿着河岸慢慢走着，回想起那些再也回不去的日子。风从远方吹来，带着海的味道和一丝陌生的寒意。</p>`).join('\n');
  if (i === 20) body += `<blockquote><p>A quoted passage, which should keep its indentation.</p></blockquote><ul><li>one</li><li>two</li></ul><table><tr><td>a</td><td>b</td></tr></table><pre>  code block  </pre><p>Super<sup>script</sup> and sub<sub>script</sub> and <small>small</small> text.</p><hr/>`;
  const name = `ch${String(i).padStart(3, '0')}.xhtml`;
  put(`OEBPS/Text/${name}`, wrap(title, body));
  manifest.push(`<item id="c${i}" href="Text/${name}" media-type="application/xhtml+xml"/>`);
  spine.push(`<itemref idref="c${i}"${i === 3 ? ' linear="no"' : ''}/>`);
  navItems.push({ i, title, name });
}

// Nested nav: parts of 50 chapters each.
let navHtml = '';
let ncxXml = '';
let play = 1;
for (let part = 0; part * 50 < CHAPTERS; part++) {
  const slice = navItems.slice(part * 50, part * 50 + 50);
  navHtml += `<li><span>Part ${part + 1}</span><ol>` + slice.map((c) => `<li><a href="Text/${c.name}">${c.title}</a></li>`).join('') + `</ol></li>`;
  ncxXml += `<navPoint id="part${part}" playOrder="${play++}"><navLabel><text>Part ${part + 1}</text></navLabel><content src="Text/${slice[0].name}"/>` +
    slice.map((c) => `<navPoint id="np${c.i}" playOrder="${play++}"><navLabel><text>${c.title}</text></navLabel><content src="Text/${c.name}#title"/></navPoint>`).join('') +
    `</navPoint>`;
}
put('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${navHtml}</ol></nav></body></html>`);
put('OEBPS/toc.ncx', `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="synthetic"/></head><docTitle><text>Synthetic Novel</text></docTitle><navMap>${ncxXml}</navMap></ncx>`);
put('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:synthetic-${CHAPTERS}</dc:identifier>
    <dc:title>Synthetic Novel (${CHAPTERS} chapters)</dc:title>
    <dc:creator>Fixture Generator</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>${manifest.join('\n')}</manifest>
  <spine toc="ncx">${spine.join('\n')}</spine>
</package>`);

const ordered = { mimetype: [files.mimetype, { level: 0 }] };
for (const [k, v] of Object.entries(files)) if (k !== 'mimetype') ordered[k] = [v, { level: 6 }];
const zip = zipSync(ordered);
mkdirSync(resolve('fixtures'), { recursive: true });
const out = resolve('fixtures', CHAPTERS === 600 ? 'synthetic.epub' : `synthetic-${CHAPTERS}.epub`);
writeFileSync(out, zip);
console.log(`wrote ${out} (${(zip.length / 1024).toFixed(0)} KB, ${CHAPTERS} chapters)`);
