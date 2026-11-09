import type { BookStructure } from '../types.ts';
import { imageSize } from '../content/image-size.ts';
import { processChapter, type ProcessedChapter, type ResolvedResource } from '../content/process-chapter.ts';
import type { BookSource, SearchHit } from './book-source.ts';
import { spineIndexByPath } from './toc.ts';
import { openBookSource } from './worker-source.ts';

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  css: 'text/css',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

function mimeFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

interface CachedChapter extends ProcessedChapter {
  /** Zip paths of resources the chapter references, for blob URL reference counting. */
  resources: string[];
}

/**
 * One opened book: the worker holding its bytes, a bounded cache of processed chapters, blob URLs
 * for images referenced by cached chapters, and the publisher CSS injected once per sheet.
 * Owned by the reader page, closed when the page unmounts.
 */
export class BookSession {
  readonly spineIndexByPath: Map<string, number>;
  private readonly cache = new Map<number, CachedChapter>();
  private readonly inflight = new Map<number, Promise<ProcessedChapter>>();
  private readonly blobUrls = new Map<string, { url: string; refs: number; width?: number; height?: number }>();
  private readonly knownStyles = new Set<string>();
  private styleEl: HTMLStyleElement | undefined;
  private closed = false;

  constructor(
    readonly bookId: string,
    readonly structure: BookStructure,
    private readonly source: BookSource,
    private readonly linkHref: (spine: number, fragment?: string) => string,
    private readonly cacheSize = 24,
  ) {
    this.spineIndexByPath = spineIndexByPath(structure.spine.map((s) => s.href));
  }

  static async open(
    bookId: string,
    structure: BookStructure,
    buffer: ArrayBuffer,
    linkHref: (spine: number, fragment?: string) => string,
  ): Promise<BookSession> {
    const source = await openBookSource(buffer);
    return new BookSession(bookId, structure, source, linkHref);
  }

  /** Processed chapter markup. Cached, with one in-flight request per spine index. */
  chapter(spine: number): Promise<ProcessedChapter> {
    const cached = this.cache.get(spine);
    if (cached) {
      // Refresh recency.
      this.cache.delete(spine);
      this.cache.set(spine, cached);
      return Promise.resolve(cached);
    }
    const pending = this.inflight.get(spine);
    if (pending) return pending;
    const p = this.load(spine).finally(() => this.inflight.delete(spine));
    this.inflight.set(spine, p);
    return p;
  }

  /** Starts loading without waiting. */
  prefetch(spine: number): void {
    if (spine < 0 || spine >= this.structure.spine.length) return;
    if (!this.cache.has(spine) && !this.inflight.has(spine)) void this.chapter(spine).catch(() => undefined);
  }

  private async load(spine: number): Promise<ProcessedChapter> {
    const item = this.structure.spine[spine];
    if (!item) throw new Error(`No spine item ${spine}`);
    const xhtml = await this.source.text(item.href);
    if (this.closed) throw new Error('closed');
    const resources: string[] = [];
    const result = xhtml
      ? await processChapter(xhtml, {
          chapterPath: item.href,
          spine,
          spineIndexByPath: this.spineIndexByPath,
          linkHref: this.linkHref,
          knownStyles: this.knownStyles,
          resources: {
            resourceUrl: async (path) => {
              const res = await this.retainBlobUrl(path);
              if (res) resources.push(path);
              return res;
            },
            text: (path) => this.source.text(path),
          },
        })
      : { html: `<p class="missing-chapter">This section is missing from the file (${item.href}).</p>`, styles: new Map<string, string>() };
    if (this.closed) throw new Error('closed');
    this.injectStyles(result.styles);
    const entry: CachedChapter = { ...result, resources };
    this.cache.set(spine, entry);
    this.evict();
    return entry;
  }

  private evict(): void {
    while (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      const entry = this.cache.get(oldest)!;
      this.cache.delete(oldest);
      for (const path of entry.resources) this.releaseBlobUrl(path);
    }
  }

  private async retainBlobUrl(path: string): Promise<ResolvedResource | undefined> {
    const existing = this.blobUrls.get(path);
    if (existing) {
      existing.refs++;
      return existing;
    }
    const bytes = await this.source.bytes(path);
    if (!bytes || this.closed) return undefined;
    // Another request for the same path may have finished while awaiting.
    const raced = this.blobUrls.get(path);
    if (raced) {
      raced.refs++;
      return raced;
    }
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeFor(path) }));
    const size = imageSize(bytes);
    const entry = { url, refs: 1, ...(size ?? {}) };
    this.blobUrls.set(path, entry);
    return entry;
  }

  private releaseBlobUrl(path: string): void {
    const entry = this.blobUrls.get(path);
    if (!entry) return;
    entry.refs--;
    if (entry.refs <= 0) {
      URL.revokeObjectURL(entry.url);
      this.blobUrls.delete(path);
    }
  }

  private injectStyles(styles: Map<string, string>): void {
    let added = '';
    for (const [key, css] of styles) {
      if (this.knownStyles.has(key)) continue;
      this.knownStyles.add(key);
      if (css.trim()) added += `/* ${key} */\n${css}\n`;
    }
    if (!added) return;
    if (!this.styleEl) {
      this.styleEl = document.createElement('style');
      this.styleEl.dataset.bookStyles = this.bookId;
      document.head.appendChild(this.styleEl);
    }
    this.styleEl.appendChild(document.createTextNode(added));
  }

  search(query: string, limit = 200): Promise<SearchHit[]> {
    return this.source.search(
      this.structure.spine.map((s) => s.href),
      query,
      limit,
    );
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.blobUrls.values()) URL.revokeObjectURL(entry.url);
    this.blobUrls.clear();
    this.cache.clear();
    this.styleEl?.remove();
    this.source.close();
  }
}
