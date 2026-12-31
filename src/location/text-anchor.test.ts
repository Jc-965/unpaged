import { describe, expect, it } from 'vitest';
import {
  offsetToVisiblePoint,
  reconcileOffset,
  rectForOffset,
  offsetForFragment,
  offsetOfOccurrence,
  offsetToPoint,
  pointToOffset,
  snippetAt,
  textLength,
} from './text-anchor.ts';

function root(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

describe('text anchors', () => {
  const el = root('<h1>Title</h1><p>Hello <em>wor<b>ld</b></em>!</p><p></p><p id="two">Second <span>para</span></p>');
  // textContent: "Title" (5) + "Hello " (6) + "wor" (3) + "ld" (2) + "!" (1) + "Second " (7) + "para" (4) = 28

  it('counts text like textContent', () => {
    expect(textLength(el)).toBe(el.textContent!.length);
    expect(textLength(el)).toBe(28);
  });

  it('round trips every offset', () => {
    for (let i = 0; i < 28; i++) {
      const p = offsetToPoint(el, i)!;
      expect(pointToOffset(el, p.node, p.offset)).toBe(i);
    }
  });

  it('lands on the right characters across nested inline elements', () => {
    expect(offsetToPoint(el, 11)!.node.data).toBe('wor');
    expect(offsetToPoint(el, 14)!.node.data).toBe('ld');
    expect(offsetToPoint(el, 16)!.node.data).toBe('!');
  });

  it('clamps past the end to the last character', () => {
    const p = offsetToPoint(el, 999)!;
    expect(p.node.data).toBe('para');
    expect(p.offset).toBe(3);
  });

  it('maps element carets to the next text', () => {
    const second = el.querySelector('#two')!;
    expect(pointToOffset(el, second, 0)).toBe(17);
    expect(pointToOffset(el, el, 2)).toBe(17); // caret before the empty <p>, resolves forward
    expect(pointToOffset(el, el, el.childNodes.length)).toBe(28);
  });

  it('resolves fragments and occurrences and snippets', () => {
    expect(offsetForFragment(el, 'two')).toBe(17);
    expect(offsetForFragment(el, 'nope')).toBeUndefined();
    expect(offsetOfOccurrence(el, 'para', 0)).toBe(24);
    expect(offsetOfOccurrence(el, 'o', 1)).toBe(12);
    expect(offsetOfOccurrence(el, 'zzz', 0)).toBeUndefined();
    expect(snippetAt(el, 17, 6)).toBe('Second');
  });

  it('handles a root with no text', () => {
    const empty = root('<p></p><img alt="x">');
    expect(offsetToPoint(empty, 0)).toBeUndefined();
    expect(textLength(empty)).toBe(0);
  });
});

describe('visible points and reconciliation', () => {
  const el = root(`
    <p>   </p>
    <svg><desc>https://example.com/desc</desc></svg>
    <p>First line</p>
    <p style="display:none">hidden text</p>
    <p>Second line</p>
  `);
  const visible = new Set(['First line', 'Second line']);
  const hasBox = (n: Text) => visible.has(n.data);

  it('skips whitespace, metadata, and hidden text when resolving for scroll', () => {
    const p0 = offsetToVisiblePoint(el, 0, hasBox)!;
    expect(p0.node.data).toBe('First line');
    expect(p0.offset).toBe(0);
    const start = el.textContent!.indexOf('hidden');
    const pHidden = offsetToVisiblePoint(el, start + 3, hasBox)!;
    expect(pHidden.node.data).toBe('Second line');
    const past = offsetToVisiblePoint(el, 9999, hasBox)!;
    expect(past.node.data).toBe('Second line');
    expect(past.offset).toBe('Second line'.length - 1);
  });

  it('returns undefined for a section with no laid-out text', () => {
    const imgOnly = root('<p>  </p><img alt="x">');
    expect(offsetToVisiblePoint(imgOnly, 0, () => false)).toBeUndefined();
    expect(rectForOffset(imgOnly, 0, () => false)).toBeUndefined();
  });

  it('reconciles a drifted offset using the saved snippet', () => {
    const doc = root('<p>Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda</p>');
    const offset = doc.textContent!.indexOf('gamma');
    const snippet = snippetAt(doc, offset, 40);
    expect(reconcileOffset(doc, offset, snippet)).toBe(offset);
    expect(reconcileOffset(doc, offset + 7, snippet)).toBe(offset);
    expect(reconcileOffset(doc, offset + 7, 'nothing like this at all here')).toBe(offset + 7);
    expect(reconcileOffset(doc, 3, undefined)).toBe(3);
  });

  it('keeps and re-finds an offset when the markup has line breaks and indentation', () => {
    const doc = root(`<div>\n    <p>First paragraph\n      of the chapter.</p>\n\n    <h2>\n      Chapter One\n    </h2>\n\n    <p>It was a long\n      evening in the harbour.</p>\n</div>`);
    const offset = doc.textContent!.indexOf('Chapter One');
    const snippet = snippetAt(doc, offset);
    expect(snippet).toBe('Chapter One It was a long evening in the harbour.');
    expect(reconcileOffset(doc, offset, snippet)).toBe(offset);
    expect(reconcileOffset(doc, offset - 20, snippet)).toBe(offset);
    expect(reconcileOffset(doc, offset + 20, snippet)).toBe(offset);
  });
});
