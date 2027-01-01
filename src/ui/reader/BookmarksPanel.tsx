import { useEffect, useState } from 'react';
import type { BookmarkRecord, Location } from '../../types.ts';
import { addBookmark, findBookmarkNear, listBookmarks, removeBookmark } from '../../store/bookmarks.ts';
import { formatRelativeDate, groupBookmarks } from './bookmarks-format.ts';
import type { PanelProps } from './panel-types.ts';

/** Bookmarks for the open book, grouped by chapter, with a toggle for the current position. */
export function BookmarksPanel({ book, structure, readerRef, current, onNavigate, onClose }: PanelProps) {
  // Null until the first load so the empty state does not flash before the rows arrive.
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[] | null>(null);
  const [location, setLocation] = useState<Location | undefined>();
  const [here, setHere] = useState<BookmarkRecord | undefined>();
  const [busy, setBusy] = useState(false);
  // Bumped after every write so both effects below reload from the store.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void listBookmarks(book.id).then((rows) => {
      if (!cancelled) setBookmarks(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [book.id, version]);

  // `current` is a dependency only as a change signal. The reader publishes a new position while the
  // user scrolls behind the drawer, and the toggle label must follow it.
  useEffect(() => {
    let cancelled = false;
    const loc = readerRef.current?.currentLocation();
    setLocation(loc);
    if (!loc) {
      setHere(undefined);
      return;
    }
    void findBookmarkNear(book.id, loc).then((near) => {
      if (!cancelled) setHere(near);
    });
    return () => {
      cancelled = true;
    };
  }, [book.id, readerRef, current, version]);

  // Re-reads the store at click time, like the chrome's b key, so a stale label cannot add twice.
  const toggle = async () => {
    const reader = readerRef.current;
    const loc = reader?.currentLocation();
    if (!reader || !loc || busy) return;
    setBusy(true);
    try {
      const existing = await findBookmarkNear(book.id, loc);
      if (existing?.id !== undefined) await removeBookmark(existing.id);
      else await addBookmark(book.id, loc, reader.currentSnippet());
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
    }
  };

  const remove = async (bookmark: BookmarkRecord) => {
    if (bookmark.id === undefined) return;
    await removeBookmark(bookmark.id);
    setVersion((v) => v + 1);
  };

  const open = (bookmark: BookmarkRecord) => {
    onNavigate({ spine: bookmark.spine, offset: bookmark.offset });
    onClose();
  };

  const now = Date.now();
  const groups = bookmarks ? groupBookmarks(bookmarks, structure.spine) : [];

  return (
    <div className="pb-4 text-sm">
      <div className="p-4">
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={location === undefined || busy}
          className="w-full rounded px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
          style={{ background: 'var(--accent)', color: 'var(--bg)' }}
        >
          {here ? 'Remove current bookmark' : 'Bookmark current position'}
        </button>
      </div>

      {bookmarks && bookmarks.length === 0 && (
        <p className="px-4 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          No bookmarks yet. Press <kbd className="rounded border px-1 text-xs" style={{ borderColor: 'var(--border)' }}>b</kbd> while
          reading to add one at the current position.
        </p>
      )}

      {groups.map((group) => (
        <section key={group.spine} aria-label={group.title}>
          <h3 className="truncate px-4 pt-3 pb-1 text-xs font-semibold tracking-wide uppercase" style={{ color: 'var(--muted)' }}>
            {group.title}
          </h3>
          <ul>
            {group.items.map((bookmark) => (
              <li key={bookmark.id ?? `${bookmark.spine}:${bookmark.offset}`} className="flex items-start gap-1 px-2">
                <button
                  type="button"
                  onClick={() => open(bookmark)}
                  className="min-w-0 flex-1 rounded px-2 py-2 text-left hover:underline"
                >
                  <span className="line-clamp-2 leading-snug">{bookmark.snippet || '(no preview)'}</span>
                  <span className="mt-0.5 block text-xs" style={{ color: 'var(--muted)' }}>
                    {formatRelativeDate(bookmark.createdAt, now)}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Delete bookmark"
                  title="Delete bookmark"
                  onClick={() => void remove(bookmark)}
                  className="mt-1.5 rounded px-2 py-0.5 text-base leading-none hover:opacity-70"
                  style={{ color: 'var(--muted)' }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
