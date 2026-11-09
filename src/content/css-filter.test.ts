import { describe, expect, it } from 'vitest';
import { filterInlineStyle, filterStylesheet, scopeSelector, splitSelectors } from './css-filter.ts';

describe('css filter', () => {
  it('keeps only meaningful formatting and scopes selectors', () => {
    const css = `
      @import url("x.css");
      @font-face { font-family: Nope; src: url(a.ttf); }
      body { font-family: Impact; color: red; font-size: 40px; text-align: justify; }
      p.center, .italic { text-align: center; font-style: italic; margin: 0; position: fixed; }
      @media print { .print-only { display: none; } }
      @media screen { .scene { text-transform: uppercase; } }
      h1 { display: flex; text-transform: uppercase; background: url(evil.png); }
    `;
    const out = filterStylesheet(css);
    expect(out).not.toContain('text-align: justify');
    expect(out).toContain('.chapter-body p.center, .chapter-body .italic { font-style: italic; text-align: center; }');
    expect(out).toContain('.chapter-body h1 { text-transform: uppercase; }');
    expect(out).toContain('.chapter-body .scene { text-transform: uppercase; }');
    expect(out).not.toMatch(/font-family|color|font-size|margin:|position|url\(|@|flex|print-only/);
  });

  it('keeps shorthand and longhand decoration and variant forms', () => {
    const out = filterStylesheet(`
      .u { text-decoration: underline; }
      .l { text-decoration-line: line-through; }
      .sc { font-variant: small-caps; }
      .n { text-decoration: none; }
      .w { font-weight: 400; } .b { font-weight: 700; } .bb { font-weight: bold; }
      .pre { white-space: pre-wrap; }
    `);
    expect(out).toMatch(/\.u \{.*underline/);
    expect(out).toMatch(/\.l \{.*line-through/);
    expect(out).toMatch(/\.sc \{.*small-caps/);
    expect(out).not.toMatch(/\.n \{/);
    expect(out).not.toMatch(/\.w \{/);
    expect(out).toMatch(/\.b \{ font-weight: 700; \}/);
    expect(out).toMatch(/\.bb \{ font-weight: bold; \}/);
    expect(out).toMatch(/\.pre \{.*pre-wrap/);
  });

  it('clamps block indentation, drops negative or huge values, and leaves first-line indent to the reader', () => {
    const out = filterStylesheet(`
      .hang { margin-left: 2em; text-indent: -2em; }
      .deep { padding-left: 400px; margin-left: 10em; }
      p { text-indent: 4em; }
    `);
    expect(out).toContain('.chapter-body .hang { margin-left: 2em; }');
    expect(out).toContain('.chapter-body .deep { margin-left: 4em; padding-left: 64px; }');
    expect(out).not.toContain('text-indent');
  });

  it('scopes html and body selectors in any position and rewrites namespace prefixes', () => {
    expect(scopeSelector('body')).toBe('.chapter-body');
    expect(scopeSelector('html body')).toBe('.chapter-body');
    expect(scopeSelector('body > p')).toBe('.chapter-body > p');
    expect(scopeSelector('body.calibre p')).toBe('.chapter-body.calibre p');
    expect(scopeSelector('.bodyguard')).toBe('.chapter-body .bodyguard');
    expect(scopeSelector('p:not(body) span')).toBe('p:not(.chapter-body) span');
    expect(scopeSelector('[epub|type~="noteref"]')).toBe('.chapter-body [epub\\:type~="noteref"]');
    expect(scopeSelector('*|p')).toBe('.chapter-body p');
  });

  it('splits selector lists at top-level commas only', () => {
    expect(splitSelectors('a, :is(b, c) d, e[x="1,2"], f\\, g')).toEqual(['a', ':is(b, c) d', 'e[x="1,2"]', 'f\\, g']);
  });

  it('filters inline styles', () => {
    const el = document.createElement('p');
    el.setAttribute('style', 'color: red; font-weight: bold; font-size: 30px; display: none');
    filterInlineStyle(el);
    expect(el.getAttribute('style')).toBe('font-weight: bold; display: none;');
    const el2 = document.createElement('p');
    el2.setAttribute('style', 'color: red; text-align: left');
    filterInlineStyle(el2);
    expect(el2.hasAttribute('style')).toBe(false);
  });

  it('returns an empty string for garbage', () => {
    expect(filterStylesheet('}{ not css ::: ')).toBe('');
  });
});
