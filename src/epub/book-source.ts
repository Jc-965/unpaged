import { strFromU8, unzipSync } from 'fflate';
import { firstHeading, stripTags } from './text.ts';

/** One search hit. `occurrence` is the zero-based index of the match within the chapter's text. */
export interface SearchHit {
  spine: number;
  occurrence: number;
  snippet: string;
}

/**
 * Byte-level access to an opened EPUB. The worker implementation holds the unzipped
 * files off the main thread. The inline implementation runs in-process for tests.
 */
export interface BookSource {
  paths(): Promise<string[]>;
  text(path: string): Promise<string | undefined>;
  bytes(path: string): Promise<Uint8Array | undefined>;
  /** Stripped text lengths and first headings for many chapters in one call. */
  summarize(paths: string[]): Promise<{ chars: number[]; titles: (string | undefined)[] }>;
  search(paths: string[], query: string, limit: number): Promise<SearchHit[]>;
  close(): void;
}

/**
 * Finds a zip entry by path, tolerating Unicode normalization differences and names that were
 * decoded as Latin-1 because the archive lacked the UTF-8 flag.
 */
export function lookup(files: Record<string, Uint8Array>, path: string): Uint8Array | undefined {
  const direct = files[path];
  if (direct) return direct;
  const nfc = path.normalize('NFC');
  const nfd = path.normalize('NFD');
  for (const name of Object.keys(files)) {
    const n = name.normalize('NFC');
    if (n === nfc || name === nfd) return files[name];
    try {
      // Re-decode a Latin-1 mangled name as UTF-8.
      const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0) & 0xff);
      if (new TextDecoder('utf-8', { fatal: true }).decode(bytes).normalize('NFC') === nfc) return files[name];
    } catch {
      // Not a mangled UTF-8 name.
    }
  }
  return undefined;
}

/** Pure functions shared by both implementations. */
export const sourceOps = {
  summarize(files: Record<string, Uint8Array>, paths: string[]) {
    const chars: number[] = [];
    const titles: (string | undefined)[] = [];
    for (const p of paths) {
      const bytes = lookup(files, p);
      if (!bytes) {
        chars.push(0);
        titles.push(undefined);
        continue;
      }
      const html = strFromU8(bytes);
      chars.push(stripTags(html).length);
      titles.push(firstHeading(html));
    }
    return { chars, titles };
  },

  search(files: Record<string, Uint8Array>, paths: string[], query: string, limit: number): SearchHit[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const hits: SearchHit[] = [];
    for (let spine = 0; spine < paths.length && hits.length < limit; spine++) {
      const bytes = lookup(files, paths[spine]!);
      if (!bytes) continue;
      const text = stripTags(strFromU8(bytes)).replace(/\s+/g, ' ');
      const lower = text.toLowerCase();
      let from = 0;
      let occurrence = 0;
      while (hits.length < limit) {
        const at = lower.indexOf(needle, from);
        if (at === -1) break;
        const start = Math.max(0, at - 60);
        const end = Math.min(text.length, at + needle.length + 60);
        hits.push({
          spine,
          occurrence,
          snippet: (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
        });
        occurrence++;
        from = at + needle.length;
      }
    }
    return hits;
  },
};

/** In-process source over a zip buffer. Used by tests and as a fallback when workers are unavailable. */
export class InlineBookSource implements BookSource {
  private files: Record<string, Uint8Array>;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    this.files = unzipSync(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
  }
  async paths() {
    return Object.keys(this.files);
  }
  async text(path: string) {
    const b = lookup(this.files, path);
    return b ? strFromU8(b) : undefined;
  }
  async bytes(path: string) {
    return lookup(this.files, path);
  }
  async summarize(paths: string[]) {
    return sourceOps.summarize(this.files, paths);
  }
  async search(paths: string[], query: string, limit: number) {
    return sourceOps.search(this.files, paths, query, limit);
  }
  close() {
    this.files = {};
  }
}
