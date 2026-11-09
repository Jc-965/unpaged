import { describe, expect, it } from 'vitest';
import { decodeEntities, firstHeading, numericizeEntities, stripTags } from './text.ts';

describe('stripTags', () => {
  it('removes head, tags, comments and decodes entities', () => {
    const html = `<html><head><title>T</title><style>p{}</style></head>
      <body><h1>Chapter&nbsp;1</h1><!-- c --><p>Hello&amp;<b>world</b>&#8230;</p><p/><p>Next &#x4F60;&#x597D;</p></body></html>`;
    expect(stripTags(html)).toBe('Chapter 1\nHello&world…\nNext 你好');
  });
  it('collapses whitespace runs but keeps block breaks', () => {
    expect(stripTags('<p>a   b</p>\n\n<p>  c </p>')).toBe('a b\nc');
  });
  it('decodes numeric and named entities and leaves unknown ones', () => {
    expect(decodeEntities('&lt;&#65;&#x42;&unknown;')).toBe('<AB&unknown;');
  });
  it('numericizes HTML entities for the XML parser and leaves XML ones alone', () => {
    expect(numericizeEntities('a&nbsp;b &amp; &lt; &hellip; &bogus; &eacute;')).toBe('a&#xa0;b &amp; &lt; &#x2026; &bogus; &#xe9;');
  });

  it('finds the first heading', () => {
    expect(firstHeading('<body><p>x</p><h3>597 Too <i>Dirty</i></h3></body>')).toBe('597 Too Dirty');
    expect(firstHeading('<p>none</p>')).toBeUndefined();
  });
});
