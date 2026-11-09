import { dirname, resolvePath } from './paths.ts';
import { byLocalName, parseXml } from './xml.ts';

export interface ManifestItem {
  id: string;
  /** Zip path, resolved and decoded. */
  href: string;
  mediaType: string;
  properties: string[];
}

export interface ParsedOpf {
  version: string;
  title: string;
  author: string;
  language?: string;
  identifier?: string;
  manifest: Map<string, ManifestItem>;
  spine: { idref: string; linear: boolean }[];
  coverHref?: string;
  /** EPUB 2 guide reference of type cover, used to find a cover image inside a cover page. */
  coverPageHref?: string;
  navHref?: string;
  ncxHref?: string;
}

function text(el: Element | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Parses an OPF package document. `opfPath` is its zip path, used to resolve manifest hrefs. */
export function parseOpf(xml: string, opfPath: string): ParsedOpf {
  const doc = parseXml(xml);
  const base = dirname(opfPath);
  const pkg = doc.documentElement;

  const manifest = new Map<string, ManifestItem>();
  for (const item of byLocalName(doc, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (!id || !href) continue;
    manifest.set(id, {
      id,
      href: resolvePath(base, href),
      mediaType: item.getAttribute('media-type') ?? '',
      properties: (item.getAttribute('properties') ?? '').split(/\s+/).filter(Boolean),
    });
  }

  const spineEl = byLocalName(doc, 'spine')[0];
  const spine = byLocalName(doc, 'itemref')
    .map((ref) => ({ idref: ref.getAttribute('idref') ?? '', linear: ref.getAttribute('linear') !== 'no' }))
    .filter((ref) => manifest.has(ref.idref));

  const creators = byLocalName(doc, 'creator');
  const metas = byLocalName(doc, 'meta');

  let coverHref: string | undefined;
  for (const item of manifest.values()) {
    if (item.properties.includes('cover-image')) coverHref = item.href;
  }
  if (!coverHref) {
    const coverMeta = metas.find((m) => m.getAttribute('name') === 'cover');
    const coverId = coverMeta?.getAttribute('content');
    const item = coverId ? manifest.get(coverId) : undefined;
    if (item && item.mediaType.startsWith('image/')) coverHref = item.href;
    else if (coverId) {
      // Some producers put the href itself in content.
      const byHref = Array.from(manifest.values()).find((m) => m.href === resolvePath(base, coverId));
      if (byHref?.mediaType.startsWith('image/')) coverHref = byHref.href;
    }
  }
  if (!coverHref) {
    const guess = Array.from(manifest.values()).find(
      (m) => m.mediaType.startsWith('image/') && /cover/i.test(m.id + ' ' + m.href),
    );
    coverHref = guess?.href;
  }

  const guideCover = byLocalName(doc, 'reference').find((r) => (r.getAttribute('type') ?? '').toLowerCase() === 'cover');
  const guideHref = guideCover?.getAttribute('href');
  const coverPageHref = guideHref ? resolvePath(base, guideHref) : undefined;

  const navItem = Array.from(manifest.values()).find((m) => m.properties.includes('nav'));
  const ncxId = spineEl?.getAttribute('toc');
  const ncxItem =
    (ncxId ? manifest.get(ncxId) : undefined) ??
    Array.from(manifest.values()).find((m) => m.mediaType === 'application/x-dtbncx+xml');

  return {
    version: pkg.getAttribute('version') ?? '2.0',
    title: text(byLocalName(doc, 'title')[0]) || 'Untitled',
    author: creators.map(text).filter(Boolean).join(', '),
    language: text(byLocalName(doc, 'language')[0]) || undefined,
    identifier: text(byLocalName(doc, 'identifier')[0]) || undefined,
    manifest,
    spine,
    coverHref,
    coverPageHref,
    navHref: navItem?.href,
    ncxHref: ncxItem?.href,
  };
}
