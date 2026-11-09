/**
 * Reduces publisher CSS to formatting that carries meaning and scopes it under the chapter body.
 * Everything that competes with the reader's typography (families, sizes, colors, boxes, positioning)
 * is dropped. The filter uses the CSSOM, so unparsable input degrades to an empty string instead of
 * throwing. Properties are read by name, in longhand and shorthand forms, because engines expose
 * different names when a declaration list is indexed.
 */

export const SCOPE_CLASS = 'chapter-body';

type Keep = (value: string) => string | undefined;

const keepAll: Keep = (v) => v;
const oneOf =
  (allowed: string[]): Keep =>
  (v) =>
    allowed.includes(v.toLowerCase()) ? v : undefined;

/** Lengths are clamped so publisher indentation cannot push text out of the column. */
function clampLength(maxEm: number, maxPx: number, keepZero = true): Keep {
  return (v) => {
    const m = /^(-?\d*\.?\d+)(em|rem|px|%|ex|ch)?$/.exec(v.trim());
    if (!m) return v === '0' && keepZero ? v : undefined;
    const n = Number(m[1]);
    const unit = m[2] ?? '';
    if (n < 0 || (n === 0 && !keepZero)) return undefined;
    if (unit === 'px') return n <= maxPx ? v : `${maxPx}px`;
    if (unit === 'em' || unit === 'rem' || unit === 'ex' || unit === 'ch') return n <= maxEm ? v : `${maxEm}em`;
    if (unit === '%') return n <= 25 ? v : '25%';
    return n === 0 ? v : undefined;
  };
}

const boldOnly: Keep = (v) => {
  const t = v.toLowerCase();
  if (t === 'bold' || t === 'bolder') return v;
  const n = Number(t);
  return Number.isFinite(n) && n >= 600 ? v : undefined;
};

/** Property name → value filter. Order is the output order. */
export const KEPT_PROPERTIES: [string, Keep][] = [
  ['font-style', keepAll],
  ['font-weight', boldOnly],
  ['font-variant', (v) => (v.toLowerCase() === 'normal' ? undefined : v)],
  ['font-variant-caps', (v) => (v.toLowerCase() === 'normal' ? undefined : v)],
  ['font-variant-numeric', (v) => (v.toLowerCase() === 'normal' ? undefined : v)],
  ['font-variant-ligatures', (v) => (v.toLowerCase() === 'normal' ? undefined : v)],
  ['font-variant-east-asian', (v) => (v.toLowerCase() === 'normal' ? undefined : v)],
  ['text-decoration', (v) => (/^none\b/i.test(v) ? undefined : v)],
  ['text-decoration-line', (v) => (/^none\b/i.test(v) ? undefined : v)],
  ['text-decoration-style', keepAll],
  ['text-transform', keepAll],
  ['text-align', oneOf(['center', 'right', 'end'])],
  ['margin-left', clampLength(4, 64, false)],
  ['margin-inline-start', clampLength(4, 64, false)],
  ['padding-left', clampLength(4, 64, false)],
  ['padding-inline-start', clampLength(4, 64, false)],
  ['vertical-align', keepAll],
  ['white-space', keepAll],
  ['white-space-collapse', keepAll],
  ['text-wrap-mode', keepAll],
  ['direction', oneOf(['ltr', 'rtl'])],
  ['unicode-bidi', keepAll],
  ['display', oneOf(['none', 'block', 'inline', 'inline-block', 'list-item', 'table', 'table-row', 'table-cell'])],
];

/** Longhands that a kept shorthand already covers, so a declaration is emitted once. */
const COVERED_BY: Record<string, string[]> = {
  'text-decoration': ['text-decoration-line', 'text-decoration-style'],
  'font-variant': ['font-variant-caps', 'font-variant-numeric', 'font-variant-ligatures', 'font-variant-east-asian'],
  'white-space': ['white-space-collapse', 'text-wrap-mode'],
};

/** Returns the kept declarations of a style declaration as "prop: value;" text, or "". */
export function filterDeclarations(style: CSSStyleDeclaration): string {
  const out: string[] = [];
  const skip = new Set<string>();
  // text-decoration: none carries no formatting, and its longhands must not leak through.
  if (/^none\b/i.test(style.getPropertyValue('text-decoration')) || /^none\b/i.test(style.getPropertyValue('text-decoration-line'))) {
    for (const p of ['text-decoration', ...COVERED_BY['text-decoration']!]) skip.add(p);
  }
  for (const [prop, keep] of KEPT_PROPERTIES) {
    if (skip.has(prop)) continue;
    const raw = style.getPropertyValue(prop).trim();
    if (!raw) continue;
    if (/url\(|expression\(|javascript:/i.test(raw)) continue;
    const value = keep(raw);
    if (!value) continue;
    const priority = style.getPropertyPriority(prop);
    out.push(`${prop}: ${value}${priority ? ' !important' : ''};`);
    for (const covered of COVERED_BY[prop] ?? []) skip.add(covered);
  }
  return out.join(' ');
}

/** Splits a selector list on top-level commas, respecting parentheses, brackets, quotes and escapes. */
export function splitSelectors(selectorText: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i]!;
    if (ch === '\\') {
      current += ch + (selectorText[i + 1] ?? '');
      i++;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/**
 * Scopes one selector under the chapter body. `html` and `body` compounds map to the body itself,
 * keeping their own classes and attributes. Namespace prefixes (`epub|type`) become escaped
 * attribute names (`epub\:type`), which is how the attribute exists in the rendered HTML DOM.
 */
export function scopeSelector(selector: string, scope = `.${SCOPE_CLASS}`): string {
  let s = selector.replace(/\*\|/g, '').replace(/\[\s*([\w-]+)\|([\w-]+)/g, '[$1\\:$2');
  const replaced = s.replace(/(^|[\s>+~(])(html|body)(?![\w-])/gi, (_, pre: string) => `${pre}${scope}`);
  if (replaced !== s) {
    s = replaced.replace(new RegExp(`${escapeRe(scope)}\\s+${escapeRe(scope)}`, 'g'), scope);
    return s;
  }
  return `${scope} ${s}`;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseSheet(css: string): CSSStyleSheet | undefined {
  // @import and @charset are dropped anyway, and constructable sheets warn about them.
  css = css.replace(/@import\s[^;]*;?/gi, '').replace(/@charset\s[^;]*;?/gi, '');
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  } catch {
    // Fall through to the element path.
  }
  try {
    const style = document.createElement('style');
    style.media = 'not all';
    style.textContent = css;
    document.head.appendChild(style);
    const sheet = style.sheet ?? undefined;
    style.remove();
    return sheet;
  } catch {
    return undefined;
  }
}

function conditionMatches(rule: CSSRule): boolean {
  const condition = (rule as CSSConditionRule).conditionText ?? '';
  if (rule.constructor?.name === 'CSSSupportsRule' || rule.type === 12) {
    try {
      return typeof CSS !== 'undefined' && CSS.supports ? CSS.supports(condition) : true;
    } catch {
      return false;
    }
  }
  if (rule.constructor?.name === 'CSSMediaRule' || rule.type === 4) {
    const text = condition.trim().toLowerCase();
    if (!text || text === 'all' || text === 'screen') return true;
    if (/^print\b/.test(text)) return false;
    try {
      return typeof matchMedia === 'function' ? matchMedia(condition).matches : true;
    } catch {
      return true;
    }
  }
  // @layer and other grouping rules.
  return true;
}

function collect(rules: CSSRuleList, scope: string, out: string[]): void {
  for (const rule of Array.from(rules)) {
    const isStyle = rule instanceof CSSStyleRule || rule.type === 1;
    if (isStyle) {
      const styleRule = rule as CSSStyleRule;
      const decls = filterDeclarations(styleRule.style);
      if (!decls) continue;
      const selectors = splitSelectors(styleRule.selectorText).map((s) => scopeSelector(s, scope));
      out.push(`${selectors.join(', ')} { ${decls} }`);
      continue;
    }
    // Keyframes (7) also expose cssRules, but their children are not style rules to scope.
    if (rule.type === 7) continue;
    const grouped = rule as CSSGroupingRule;
    if (grouped.cssRules && conditionMatches(rule)) collect(grouped.cssRules, scope, out);
  }
}

/** Filters and scopes a publisher stylesheet. Matching @media, @supports and @layer blocks are flattened. */
export function filterStylesheet(css: string, scope = `.${SCOPE_CLASS}`): string {
  const sheet = parseSheet(css);
  if (!sheet) return '';
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return '';
  }
  const out: string[] = [];
  collect(rules, scope, out);
  return out.join('\n');
}

/** Rewrites an element's inline style attribute to kept declarations only, removing it when nothing remains. */
export function filterInlineStyle(el: Element): void {
  if (!el.hasAttribute('style')) return;
  const probe = document.createElement('span');
  probe.setAttribute('style', el.getAttribute('style') ?? '');
  const kept = filterDeclarations(probe.style);
  if (kept) el.setAttribute('style', kept);
  else el.removeAttribute('style');
}
