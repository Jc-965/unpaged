import { describe, expect, it } from 'vitest';
import { processChapter, type ChapterResources } from './process-chapter.ts';

const resources: ChapterResources = {
  async resourceUrl(path) {
    return path === 'OEBPS/Images/red.png' ? { url: 'blob:fake-red', width: 4, height: 4 } : undefined;
  },
  async text(path) {
    return path === 'OEBPS/Styles/book.css' ? 'body { color: red; } .italic { font-style: italic; color: blue }' : undefined;
  },
};

const spineIndexByPath = new Map([
  ['OEBPS/Text/ch010.xhtml', 9],
  ['OEBPS/Text/ch020.xhtml', 19],
]);

const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Doc title</title>
<link rel="stylesheet" type="text/css" href="../Styles/book.css"/>
<style>p { color: lime; text-transform: uppercase }</style>
<script>document.title='pwned'</script></head>
<body class="chapter calibre" dir="ltr">
<h1 id="title">Chapter 10: 你好</h1>
<p>Non-breaking&nbsp;space and an <a id="anchor"/> empty anchor followed by text.</p>
<p/>
<p id="p1" style="color: red; font-weight: bold" onclick="alert(1)">Hello <span class="italic">world</span></p>
<p><img src="../Images/red.png" alt="red" loading="lazy" srcset="x 2x"/><img src="https://evil.example/t.png" alt="tracker"/><img src="../Images/missing.png" alt="gone"/></p>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/red.png" width="10" height="10"/></svg>
<p><a href="ch020.xhtml#p10">later</a> <a href="#p1">here</a> <a href="https://example.com/">out</a> <a href="../Images/red.png">file</a> <a href="javascript:alert(1)">js</a></p>
<p>A note<a epub:type="noteref" href="#fn1">1</a></p>
<aside epub:type="footnote" id="fn1" hidden="hidden" style="display: none; font-style: italic"><p>Note text</p></aside>
<epub:switch><epub:case required-namespace="http://www.w3.org/1998/Math/MathML"><p>MathML branch</p></epub:case><epub:default><p>Default branch</p></epub:default></epub:switch>
<svg xmlns="http://www.w3.org/2000/svg"><title>svg title text</title><desc>svg desc text</desc><rect/></svg>
<p data-spine="999" data-fragment="x">publisher data attrs</p>
<iframe src="https://evil.example"></iframe>
<annotations style="display: none;"><p>Translator note that must not appear</p></annotations>
<div hidden="hidden">hidden div</div>
</body></html>`;

describe('processChapter', () => {
  it('sanitizes, rewrites links and images, filters styles', async () => {
    const out = await processChapter(xhtml, {
      chapterPath: 'OEBPS/Text/ch010.xhtml',
      spine: 9,
      spineIndexByPath,
      resources,
      linkHref: (s, f) => `/read/b?chapter=${s}${f ? `#${f}` : ''}`,
    });
    const div = document.createElement('div');
    div.innerHTML = out.html;

    expect(out.title).toBe('Chapter 10: 你好');
    expect(out.bodyClass).toBe('chapter calibre');
    expect(out.lang).toBe('en');
    expect(out.dir).toBe('ltr');
    expect(out.html).not.toMatch(/script|iframe|onclick|pwned|Translator note|hidden div|MathML branch|svg title text|svg desc text/);
    expect(out.html).toContain('Default branch');
    expect(div.querySelector('p[id="p1"]')!.getAttribute('style')).toBe('font-weight: bold;');
    expect(div.querySelector('#title')).not.toBeNull();
    // Empty paragraphs serialize as HTML, not as self-closing XML.
    expect(out.html).toContain('<p></p>');
    expect(div.textContent).toContain('Non-breaking\u00a0space');
    expect(div.querySelector('a#anchor')!.textContent).toBe('');
    // A hidden footnote is shown in the flow, keeping its other formatting.
    const aside = div.querySelector('aside')!;
    expect(aside.hasAttribute('hidden')).toBe(false);
    expect(aside.getAttribute('style')).toBe('font-style: italic;');
    expect(aside.hasAttribute('data-note')).toBe(true);
    // Publisher-supplied reader attributes are stripped.
    const pd = Array.from(div.querySelectorAll('p')).find((p) => p.textContent === 'publisher data attrs')!;
    expect(pd.hasAttribute('data-spine')).toBe(false);

    const imgs = div.querySelectorAll('img');
    expect(imgs[0]!.getAttribute('src')).toBe('blob:fake-red');
    expect(imgs[0]!.getAttribute('width')).toBe('4');
    expect(imgs[0]!.getAttribute('height')).toBe('4');
    expect(imgs[0]!.hasAttribute('srcset')).toBe(false);
    expect(imgs[0]!.hasAttribute('loading')).toBe(false);
    expect(imgs[1]!.hasAttribute('src')).toBe(false);
    expect(imgs[1]!.getAttribute('data-external-src')).toBe('https://evil.example/t.png');
    expect(imgs[2]!.hasAttribute('src')).toBe(false);
    expect(imgs[2]!.getAttribute('data-missing-src')).toBe('OEBPS/Images/missing.png');
    expect(div.querySelector('image')!.getAttribute('xlink:href')).toBe('blob:fake-red');

    const links = Array.from(div.querySelectorAll('a')).filter((a) => a.id !== 'anchor');
    expect(links[0]!.getAttribute('data-spine')).toBe('19');
    expect(links[0]!.getAttribute('data-fragment')).toBe('p10');
    expect(links[0]!.getAttribute('href')).toBe('/read/b?chapter=19#p10');
    expect(links[1]!.getAttribute('data-spine')).toBe('9');
    expect(links[1]!.getAttribute('data-fragment')).toBe('p1');
    expect(links[2]!.getAttribute('target')).toBe('_blank');
    expect(links[2]!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[3]!.hasAttribute('href')).toBe(false);
    expect(links[4]!.hasAttribute('href')).toBe(false);
    expect(links[5]!.getAttribute('epub:type')).toBe('noteref');
    expect(div.querySelector('aside')!.getAttribute('epub:type')).toBe('footnote');

    expect(out.styles.get('OEBPS/Styles/book.css')).toBe('.chapter-body .italic { font-style: italic; }');
    const inline = Array.from(out.styles.entries()).find(([k]) => k.startsWith('inline:'));
    expect(inline?.[1]).toBe('.chapter-body p { text-transform: uppercase; }');
  });

  it('skips known styles and falls back to HTML parsing for malformed XHTML without swallowing text after self-closing tags', async () => {
    const known = new Set(['OEBPS/Styles/book.css']);
    const out = await processChapter('<html><head><link rel="stylesheet" href="../Styles/book.css"></head><body><p>Unclosed <b>bold<p>Next</p><p><a id="pg1"/>After anchor <span class="x"/>after span</p></body></html>', {
      chapterPath: 'OEBPS/Text/ch010.xhtml',
      spine: 9,
      spineIndexByPath,
      resources,
      linkHref: () => '#',
      knownStyles: known,
    });
    expect(out.styles.size).toBe(0);
    expect(out.html).toContain('Unclosed');
    expect(out.html).toContain('Next');
    expect(out.title).toBeUndefined();
    const div = document.createElement('div');
    div.innerHTML = out.html;
    expect(div.querySelector('a#pg1')!.textContent).toBe('');
    expect(div.querySelector('span.x')!.textContent).toBe('');
  });
});
