/** Shared record and value types. Modules import from here, never from each other's internals. */

export interface SpineItem {
  idref: string;
  /** Path inside the zip, resolved against the OPF directory and percent-decoded. */
  href: string;
  mediaType: string;
  /** Stripped text length computed at import. Drives progress percent and height estimates. */
  chars: number;
  title?: string;
  /** False when the OPF marks the item linear="no" or it is the navigation document. Such items render in order but do not count toward progress. */
  linear: boolean;
}

export interface TocEntry {
  label: string;
  spine: number;
  fragment?: string;
  children: TocEntry[];
}

/** Library card data. Kept small because the library page loads every record. */
export interface BookRecord {
  /** First 32 hex characters of SHA-256 over the EPUB bytes. */
  id: string;
  title: string;
  author: string;
  language?: string;
  addedAt: number;
  fileSize: number;
  cover?: { data: ArrayBuffer; type: string };
  spineCount: number;
  /** Sum of `chars` over linear spine items. */
  totalChars: number;
  /** True while the account has a complete copy on the server. Never set without an account. */
  synced?: boolean;
  /** Another device removed the book from the account. It stays here and is not uploaded again. */
  removedElsewhere?: boolean;
  /** The bookmarks have changed since they were last stored on the server. */
  bookmarksPending?: boolean;
}

/** Reading order and table of contents. Loaded only when a book is opened. */
export interface BookStructure {
  bookId: string;
  spine: SpineItem[];
  toc: TocEntry[];
}

export interface FileRecord {
  bookId: string;
  /** The EPUB bytes. Stored as an ArrayBuffer, which every IndexedDB implementation clones reliably. */
  data: ArrayBuffer;
}

export interface ProgressRecord {
  bookId: string;
  spine: number;
  offset: number;
  percent: number;
  updatedAt: number;
  /** Text at the offset when saved. Used to re-find the position if the rendered text ever shifts. */
  snippet?: string;
  chapterTitle?: string;
  /** Which device saved it, so another device can say where the position came from. */
  device?: string;
  /** True when the server has this position. */
  sent?: boolean;
}

export interface BookmarkRecord {
  id?: number;
  bookId: string;
  spine: number;
  offset: number;
  snippet: string;
  createdAt: number;
}

export interface FontRecord {
  family: string;
  blob: Blob;
}

/** A stable reading position: a spine index and a character offset into that chapter's rendered text. */
export interface Location {
  spine: number;
  offset: number;
}

/**
 * Where a navigation wants to land. A fragment (element id) can only become an offset once the
 * chapter is rendered. With neither offset nor fragment the target is the chapter start.
 */
export interface NavTarget {
  spine: number;
  offset?: number;
  fragment?: string;
  /** A search hit: the nth occurrence of `query` in the chapter text, resolved after mounting. */
  match?: { query: string; occurrence: number };
}
