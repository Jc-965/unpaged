import type { BookRecord, BookStructure, SpineItem, TocEntry } from '../types.ts';
import type { BookSource } from './book-source.ts';
import { parseContainer } from './container.ts';
import { parseOpf } from './opf.ts';
import { parseNav, parseNcx, resolveToc, spineIndexByPath } from './toc.ts';

export interface ParsedBook {
  card: Omit<BookRecord, 'id' | 'addedAt' | 'fileSize'>;
  structure: Omit<BookStructure, 'bookId'>;
}

/** Builds the library record for an opened EPUB. Runs the OPF, TOC, and text summaries. */
export async function parseBook(source: BookSource): Promise<ParsedBook> {
  const containerXml = await source.text('META-INF/container.xml');
  if (!containerXml) throw new Error('This file is not a valid EPUB (META-INF/container.xml is missing)');
  const opfPath = parseContainer(containerXml);
  const opfXml = await source.text(opfPath);
  if (!opfXml) throw new Error(`This EPUB is incomplete (${opfPath} is missing)`);
  const opf = parseOpf(opfXml, opfPath);
  if (opf.spine.length === 0) throw new Error('This EPUB does not list any chapters');

  const hrefs = opf.spine.map((s) => opf.manifest.get(s.idref)!.href);
  const summary = await source.summarize(hrefs);

  const spine: SpineItem[] = opf.spine.map((s, i) => {
    const item = opf.manifest.get(s.idref)!;
    const entry: SpineItem = {
      idref: s.idref,
      href: item.href,
      mediaType: item.mediaType,
      chars: summary.chars[i] ?? 0,
      linear: s.linear && item.href !== opf.navHref,
    };
    const title = summary.titles[i];
    if (title) entry.title = title;
    return entry;
  });

  let toc: TocEntry[] = [];
  const index = spineIndexByPath(hrefs);
  if (opf.navHref) {
    const nav = await source.text(opf.navHref);
    if (nav) toc = resolveToc(parseNav(nav, opf.navHref), index);
  }
  if (toc.length === 0 && opf.ncxHref) {
    const ncx = await source.text(opf.ncxHref);
    if (ncx) {
      try {
        toc = resolveToc(parseNcx(ncx, opf.ncxHref), index);
      } catch {
        toc = [];
      }
    }
  }
  // TOC labels are better chapter titles than the first heading when both exist.
  for (const entry of flatten(toc)) {
    const item = spine[entry.spine];
    if (item && !entry.fragment && !item.title) item.title = entry.label;
  }

  let coverHref = opf.coverHref;
  if (!coverHref) coverHref = await coverFromPage(source, opf.coverPageHref ?? hrefs[0]);
  let cover: BookRecord['cover'];
  if (coverHref) {
    const bytes = await source.bytes(coverHref);
    const mime = opf.manifest.get(findIdByHref(opf.manifest, coverHref) ?? '')?.mediaType || 'image/jpeg';
    if (bytes && mime.startsWith('image/')) cover = { data: bytes.slice().buffer as ArrayBuffer, type: mime };
  }

  const card: ParsedBook['card'] = {
    title: opf.title,
    author: opf.author,
    spineCount: spine.length,
    totalChars: spine.reduce((sum, s) => sum + (s.linear ? s.chars : 0), 0),
  };
  if (opf.language) card.language = opf.language;
  if (cover) card.cover = cover;
  return { card, structure: { spine, toc } };
}

/** Reads the first image reference out of a cover page (EPUB 2 guide or the first spine item). */
async function coverFromPage(source: BookSource, pagePath: string | undefined): Promise<string | undefined> {
  if (!pagePath) return undefined;
  const text = await source.text(pagePath);
  if (!text) return undefined;
  const m = /<img[^>]+src\s*=\s*["']([^"']+)["']/i.exec(text) ?? /<image[^>]+(?:xlink:)?href\s*=\s*["']([^"']+)["']/i.exec(text);
  if (!m) return undefined;
  const { resolvePath, dirname } = await import('./paths.ts');
  return resolvePath(dirname(pagePath), m[1]!);
}

function findIdByHref(manifest: Map<string, { href: string }>, href: string): string | undefined {
  for (const [id, item] of manifest) if (item.href === href) return id;
  return undefined;
}

function* flatten(entries: TocEntry[]): Generator<TocEntry> {
  for (const e of entries) {
    yield e;
    yield* flatten(e.children);
  }
}
