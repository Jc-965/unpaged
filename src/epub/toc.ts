import type { TocEntry } from '../types.ts';
import { dirname, resolvePath, splitFragment } from './paths.ts';
import { byLocalName, parseXml } from './xml.ts';

/** Maps a zip path to its spine index. Built once per book. */
export function spineIndexByPath(spineHrefs: string[]): Map<string, number> {
  const map = new Map<string, number>();
  spineHrefs.forEach((href, i) => map.set(href, i));
  return map;
}

interface RawEntry {
  label: string;
  href?: string;
  children: RawEntry[];
}

function label(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function navList(ol: Element, docDir: string): RawEntry[] {
  const out: RawEntry[] = [];
  for (const li of Array.from(ol.children).filter((c) => c.localName === 'li')) {
    const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
    const childOl = Array.from(li.children).find((c) => c.localName === 'ol');
    const href = a?.localName === 'a' ? a.getAttribute('href') ?? undefined : undefined;
    out.push({
      label: label(a) || label(li).split('\n')[0] || 'Untitled',
      href: href ? resolveHref(docDir, href) : undefined,
      children: childOl ? navList(childOl, docDir) : [],
    });
  }
  return out;
}

function resolveHref(docDir: string, href: string): string {
  const { path, fragment } = splitFragment(href);
  const resolved = resolvePath(docDir, path);
  return fragment ? `${resolved}#${fragment}` : resolved;
}

/** Parses an EPUB 3 navigation document. Returns raw entries with zip-resolved hrefs. */
export function parseNav(xhtml: string, navPath: string): RawEntry[] {
  const doc = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return [];
  const navs = byLocalName(doc, 'nav');
  const toc =
    navs.find((n) => (n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type')) === 'toc') ??
    navs[0];
  const ol = toc ? Array.from(toc.children).find((c) => c.localName === 'ol') : undefined;
  return ol ? navList(ol, dirname(navPath)) : [];
}

function navPoints(parent: Element, docDir: string): RawEntry[] {
  const out: RawEntry[] = [];
  for (const np of Array.from(parent.children).filter((c) => c.localName === 'navPoint')) {
    const text = byLocalName(np, 'text')[0];
    const content = Array.from(np.children).find((c) => c.localName === 'content');
    const src = content?.getAttribute('src');
    out.push({
      label: label(text) || 'Untitled',
      href: src ? resolveHref(docDir, src) : undefined,
      children: navPoints(np, docDir),
    });
  }
  return out;
}

/** Parses an EPUB 2 NCX document. */
export function parseNcx(xml: string, ncxPath: string): RawEntry[] {
  const doc = parseXml(xml);
  const navMap = byLocalName(doc, 'navMap')[0];
  return navMap ? navPoints(navMap, dirname(ncxPath)) : [];
}

/**
 * Converts raw entries to TocEntry by mapping hrefs to spine indices.
 * Entries that point outside the spine are dropped and their children lifted one level.
 */
export function resolveToc(raw: RawEntry[], spineIndex: Map<string, number>): TocEntry[] {
  const out: TocEntry[] = [];
  for (const entry of raw) {
    const children = resolveToc(entry.children, spineIndex);
    const { path, fragment } = entry.href ? splitFragment(entry.href) : { path: '', fragment: undefined };
    let spine = spineIndex.get(path);
    if (spine === undefined && !entry.href && children.length > 0) {
      // A heading without a link (li > span) points where its first child does.
      spine = children[0]!.spine;
    }
    if (spine === undefined) {
      out.push(...children);
      continue;
    }
    const resolved: TocEntry = { label: entry.label, spine, children };
    if (fragment) resolved.fragment = fragment;
    out.push(resolved);
  }
  return out;
}

/** Flattens a TOC tree in reading order. */
export function flattenToc(entries: TocEntry[], depth = 0): (TocEntry & { depth: number })[] {
  return entries.flatMap((e) => [{ ...e, depth }, ...flattenToc(e.children, depth + 1)]);
}
