import DOMPurify from 'dompurify';
import { isExternalHref, resolvePath, splitFragment, dirname } from '../epub/paths.ts';
import { numericizeEntities } from '../epub/text.ts';
import { filterInlineStyle, filterStylesheet } from './css-filter.ts';

/** A resolved image resource. */
export interface ResolvedResource {
  url: string;
  width?: number;
  height?: number;
}

/** Access to book resources needed while processing a chapter. */
export interface ChapterResources {
  /** A same-origin URL (usually blob:) for a zip path with intrinsic size when known, or undefined when missing. */
  resourceUrl(path: string): Promise<ResolvedResource | undefined>;
  /** Text of a zip file, for stylesheets. */
  text(path: string): Promise<string | undefined>;
}

export interface ProcessedChapter {
  /** Sanitized body markup, serialized as HTML. */
  html: string;
  title?: string;
  /** Classes from the chapter's <body>, so scoped publisher rules like body.calibre p still match. */
  bodyClass?: string;
  lang?: string;
  dir?: string;
  /** Filtered publisher CSS keyed by a stable id, so each sheet is injected once per session. */
  styles: Map<string, string>;
}

export interface ProcessOptions {
  chapterPath: string;
  spine: number;
  spineIndexByPath: Map<string, number>;
  resources: ChapterResources;
  /** Builds the href for a link to a spine index. */
  linkHref: (spine: number, fragment?: string) => string;
  /** Style ids already injected. Their CSS is not fetched or filtered again. */
  knownStyles?: Set<string>;
}

const FORBID_TAGS = [
  'script', 'style', 'link', 'meta', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select',
  'video', 'audio', 'source', 'track', 'picture', 'base', 'noscript', 'template', 'title',
];
const FORBID_ATTR = ['srcset', 'sizes', 'loading', 'ping', 'formaction', 'poster'];
const NOTE_TYPES = /\b(footnote|endnote|rearnote|note)\b/;
const EPUB_NS = 'http://www.idpf.org/2007/ops';

/** Non-void elements that the HTML parser cannot see as self-closing. */
const SELF_CLOSING = /<(a|span|div|p|em|strong|i|b|u|td|th|li|section|aside|h[1-6]|blockquote|small|sup|sub|cite|q)\b([^<>]*?)\/>/gi;

function parseDocument(xhtml: string): { doc: Document; xml: boolean } {
  const parser = new DOMParser();
  const prepared = numericizeEntities(xhtml);
  let doc = parser.parseFromString(prepared, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length === 0 && doc.documentElement) return { doc, xml: true };
  // Not well-formed XML. The HTML parser treats <a/> as an open tag, so expand self-closing pairs first.
  doc = parser.parseFromString(prepared.replace(SELF_CLOSING, '<$1$2></$1>'), 'text/html');
  return { doc, xml: false };
}

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function epubType(el: Element): string {
  return el.getAttribute('epub:type') ?? el.getAttributeNS(EPUB_NS, 'type') ?? '';
}

function hiddenInline(el: Element): boolean {
  const style = (el.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
  return el.hasAttribute('hidden') || /(^|;)display:none(;|$|!)/.test(style);
}

function unhide(el: Element): void {
  el.removeAttribute('hidden');
  const style = el.getAttribute('style');
  if (style) {
    const kept = style.replace(/display\s*:\s*none\s*(!important)?\s*;?/gi, '').trim();
    if (kept) el.setAttribute('style', kept);
    else el.removeAttribute('style');
  }
}

/** Converts a chapter document to safe HTML with rewritten links and images, plus filtered publisher CSS. */
export async function processChapter(xhtml: string, opts: ProcessOptions): Promise<ProcessedChapter> {
  const { doc } = parseDocument(xhtml);
  const baseDir = dirname(opts.chapterPath);
  const styles = new Map<string, string>();
  const known = opts.knownStyles ?? new Set<string>();

  // Publisher CSS: linked sheets keyed by path, inline sheets keyed by content hash.
  const stylePromises: Promise<void>[] = [];
  for (const link of Array.from(doc.querySelectorAll('link'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    const href = link.getAttribute('href');
    const type = (link.getAttribute('type') ?? '').toLowerCase();
    if (!href || isExternalHref(href)) continue;
    if (!rel.includes('stylesheet') && type !== 'text/css') continue;
    const path = resolvePath(baseDir, href);
    if (known.has(path) || styles.has(path)) continue;
    styles.set(path, '');
    stylePromises.push(
      opts.resources.text(path).then((css) => {
        styles.set(path, css ? filterStylesheet(css) : '');
      }),
    );
  }
  for (const style of Array.from(doc.querySelectorAll('style'))) {
    const css = style.textContent ?? '';
    if (!css.trim()) continue;
    const key = `inline:${hashString(css)}`;
    if (known.has(key) || styles.has(key)) continue;
    styles.set(key, filterStylesheet(css));
  }

  const html = doc.documentElement;
  const body = doc.body ?? html;

  // epub:switch: keep only the default branch.
  for (const sw of Array.from(doc.getElementsByTagNameNS(EPUB_NS, 'switch')).concat(Array.from(doc.querySelectorAll('switch')))) {
    const def = Array.from(sw.children).find((c) => c.localName === 'default');
    const replacement = doc.createDocumentFragment();
    for (const child of Array.from(def?.childNodes ?? [])) replacement.appendChild(child);
    sw.replaceWith(replacement);
  }

  // Footnotes and endnotes are hidden by publishers for pop-up reading systems. Show them in the flow.
  for (const el of Array.from(body?.querySelectorAll('aside, section, div, p, li') ?? [])) {
    if (NOTE_TYPES.test(epubType(el))) {
      unhide(el);
      el.setAttribute('data-note', '');
    }
  }

  // Elements hidden inline (translator notes, print-only blocks) must not become visible text
  // when the sanitizer drops an unknown wrapper tag, and must not count toward offsets.
  for (const el of Array.from(body?.querySelectorAll('[style*="display"], [hidden]') ?? [])) {
    if (hiddenInline(el)) el.remove();
  }
  // SVG metadata never renders but would count toward text offsets and search.
  for (const el of Array.from(body?.querySelectorAll('svg desc, svg title, svg metadata') ?? [])) el.remove();
  // Reader-owned attributes must not arrive from the publisher.
  for (const el of Array.from(body?.querySelectorAll('[data-spine], [data-fragment], [data-note]') ?? [])) {
    el.removeAttribute('data-spine');
    el.removeAttribute('data-fragment');
    if (!NOTE_TYPES.test(epubType(el))) el.removeAttribute('data-note');
  }

  // Move the body into the live document type so serialization is HTML, not XML.
  const container = document.createElement('div');
  for (const child of Array.from(body?.childNodes ?? [])) container.appendChild(document.importNode(child, true));

  DOMPurify.sanitize(container, {
    IN_PLACE: true,
    FORBID_TAGS,
    FORBID_ATTR,
    ADD_ATTR: ['epub:type', 'xlink:href', 'data-note'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    // Ids like "title" are ordinary in EPUBs and nothing here reads named document properties.
    SANITIZE_DOM: false,
  });

  for (const el of Array.from(container.querySelectorAll('[style]'))) filterInlineStyle(el);

  // Images and SVG image references. External sources are kept out of the DOM.
  const resourcePromises: Promise<void>[] = [];
  for (const el of Array.from(container.querySelectorAll('img, image'))) {
    const attr = el.hasAttribute('src') ? 'src' : el.hasAttribute('xlink:href') ? 'xlink:href' : el.hasAttribute('href') ? 'href' : null;
    if (!attr) continue;
    const raw = el.getAttribute(attr) ?? '';
    el.removeAttribute(attr);
    if (el.localName === 'img') el.setAttribute('decoding', 'async');
    if (isExternalHref(raw) || raw.startsWith('data:')) {
      if (raw.startsWith('data:image/')) el.setAttribute(attr, raw);
      else el.setAttribute('data-external-src', raw);
      continue;
    }
    const path = resolvePath(baseDir, raw);
    resourcePromises.push(
      opts.resources.resourceUrl(path).then((res) => {
        if (!res) {
          el.setAttribute('data-missing-src', path);
          return;
        }
        el.setAttribute(attr, res.url);
        if (el.localName === 'img' && res.width && res.height && !el.hasAttribute('width') && !el.hasAttribute('height')) {
          el.setAttribute('width', String(res.width));
          el.setAttribute('height', String(res.height));
        }
      }),
    );
  }

  // Links, including SVG anchors. Internal ones carry the target spine so the reader can intercept them.
  for (const a of Array.from(container.querySelectorAll('a[href], a[xlink\\:href]'))) {
    const attr = a.hasAttribute('href') ? 'href' : 'xlink:href';
    const href = a.getAttribute(attr) ?? '';
    if (isExternalHref(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      continue;
    }
    const { path, fragment } = splitFragment(href);
    const targetSpine = path === '' ? opts.spine : opts.spineIndexByPath.get(resolvePath(baseDir, path));
    if (targetSpine === undefined) {
      a.removeAttribute(attr);
      continue;
    }
    a.removeAttribute('xlink:href');
    a.setAttribute('href', opts.linkHref(targetSpine, fragment));
    a.setAttribute('data-spine', String(targetSpine));
    if (fragment) a.setAttribute('data-fragment', fragment);
  }

  await Promise.all([...stylePromises, ...resourcePromises]);

  const heading = container.querySelector('h1, h2, h3, h4, h5, h6');
  const title = (heading?.textContent ?? doc.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim() || undefined;

  const result: ProcessedChapter = { html: container.innerHTML, styles };
  if (title) result.title = title;
  const bodyClass = [html?.getAttribute('class'), body?.getAttribute('class')].filter(Boolean).join(' ').trim();
  if (bodyClass) result.bodyClass = bodyClass;
  const lang = body?.getAttribute('lang') ?? body?.getAttribute('xml:lang') ?? html?.getAttribute('lang') ?? html?.getAttribute('xml:lang');
  if (lang) result.lang = lang;
  const dir = body?.getAttribute('dir') ?? html?.getAttribute('dir');
  if (dir) result.dir = dir;
  return result;
}
