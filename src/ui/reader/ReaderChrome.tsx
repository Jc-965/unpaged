import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { BookRecord, BookStructure, NavTarget } from '../../types.ts';
import type { BookSession } from '../../epub/book-session.ts';
import type { ReaderHandle } from '../../reader/Reader.tsx';
import { useReaderStatus } from '../../reader/reader-status.ts';
import { addBookmark, findBookmarkNear, removeBookmark } from '../../store/bookmarks.ts';
import { useSettings } from '../../store/settings.ts';
import { navigate } from '../router.ts';
import { BookmarksPanel } from './BookmarksPanel.tsx';
import { Drawer } from './Drawer.tsx';
import type { PanelProps } from './panel-types.ts';
import { SearchPanel } from './SearchPanel.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';
import { StatusBar } from './StatusBar.tsx';
import { TocPanel } from './TocPanel.tsx';

type Panel = 'toc' | 'settings' | 'bookmarks' | 'search';

const PANEL_TITLES: Record<Panel, string> = { toc: 'Contents', settings: 'Settings', bookmarks: 'Bookmarks', search: 'Search' };

interface Props {
  book: BookRecord;
  structure: BookStructure;
  session: BookSession;
  readerRef: RefObject<ReaderHandle | null>;
}

const TOOLBAR_HIDE_MS = 2500;
const RETURN_CHIP_MS = 10000;

/**
 * Everything around the text: the auto-hiding top bar, the drawer with its panels, the status bar,
 * keyboard shortcuts, and the "back to where you were" chip after a jump.
 */
export function ReaderChrome({ book, structure, session, readerRef }: Props) {
  const status = useReaderStatus();
  const settings = useSettings();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [returnVisible, setReturnVisible] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Bumped when the chrome itself writes a bookmark, so an open bookmarks panel reloads its list.
  const [bookmarksVersion, setBookmarksVersion] = useState(0);

  // Toolbar shows on pointer movement and hides after a pause, unless a panel is open.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      setToolbarVisible(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setToolbarVisible(false), TOOLBAR_HIDE_MS);
    };
    show();
    window.addEventListener('mousemove', show, { passive: true });
    window.addEventListener('touchstart', show, { passive: true });
    return () => {
      window.removeEventListener('mousemove', show);
      window.removeEventListener('touchstart', show);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // The return chip appears for a while after each jump.
  useEffect(() => {
    if (!status.returnPoint) return;
    setReturnVisible(true);
    const timer = setTimeout(() => setReturnVisible(false), RETURN_CHIP_MS);
    return () => clearTimeout(timer);
  }, [status.returnPoint]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  const onNavigate = useCallback(
    (target: NavTarget) => {
      readerRef.current?.navigateTo(target);
    },
    [readerRef],
  );

  const toggleBookmark = useCallback(async () => {
    const reader = readerRef.current;
    const loc = reader?.currentLocation();
    if (!reader || !loc) return;
    const existing = await findBookmarkNear(book.id, loc);
    if (existing?.id !== undefined) {
      await removeBookmark(existing.id);
      setToast('Bookmark removed');
    } else {
      await addBookmark(book.id, loc, reader.currentSnippet());
      setToast('Bookmarked');
    }
    setBookmarksVersion((v) => v + 1);
  }, [book.id, readerRef]);

  /** The last scroll may not have been captured yet, so the position is written before leaving. */
  const leaveToLibrary = useCallback(async () => {
    await readerRef.current?.flush();
    navigate('/');
  }, [readerRef]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        if (e.key === 'Escape') {
          target.blur();
          setPanel(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        setPanel(null);
        return;
      }
      if (!settings.keyboardNavigation) return;
      const reader = readerRef.current;
      const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));
      switch (e.key) {
        case 't':
          toggle('toc');
          break;
        case ',':
          toggle('settings');
          break;
        case 'B':
          toggle('bookmarks');
          break;
        case '/':
          toggle('search');
          break;
        case 'b':
          void toggleBookmark();
          break;
        case 'f':
          toggleFullscreen();
          break;
        case ']':
          reader?.navigateTo({ spine: status.spine + 1 });
          break;
        case '[':
          reader?.navigateTo({ spine: status.spine - 1 });
          break;
        case 'u':
          reader?.returnToPrevious();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readerRef, settings.keyboardNavigation, status.spine, toggleBookmark, toggleFullscreen]);

  const chapterTitle = structure.spine[status.spine]?.title ?? `Section ${status.spine + 1}`;
  // iPhone Safari has no element fullscreen, so the button is hidden there.
  const canFullscreen = typeof (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen === 'function';
  const barVisible = toolbarVisible || panel !== null;

  const panelProps: PanelProps = {
    book,
    structure,
    session,
    readerRef,
    currentSpine: status.spine,
    current: status.location,
    onNavigate,
    onClose: () => setPanel(null),
  };

  const iconButton = (label: string, key: string, p: Panel) => (
    <button
      type="button"
      title={`${label} (${key})`}
      aria-label={label}
      aria-pressed={panel === p}
      onClick={() => setPanel((cur) => (cur === p ? null : p))}
      className="rounded px-2 py-1 text-sm hover:underline"
      style={{ color: panel === p ? 'var(--accent)' : 'inherit' }}
    >
      {label}
    </button>
  );

  return (
    <>
      <div
        className="chrome-overlay reader-toolbar fixed inset-x-0 top-0 z-30 flex items-center gap-2 px-3 py-2 text-sm transition-opacity duration-200"
        style={{
          background: 'color-mix(in srgb, var(--bg) 90%, transparent)',
          backdropFilter: 'blur(8px)',
          opacity: barVisible ? 1 : 0,
          visibility: barVisible ? 'visible' : 'hidden',
        }}
      >
        <button type="button" className="rounded px-2 py-1 hover:underline" onClick={() => void leaveToLibrary()}>
          ← Library
        </button>
        <span className="min-w-0 truncate font-medium">{book.title}</span>
        <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--muted)' }}>
          {chapterTitle}
        </span>
        {iconButton('Contents', 't', 'toc')}
        {iconButton('Bookmarks', 'B', 'bookmarks')}
        {iconButton('Search', '/', 'search')}
        {iconButton('Settings', ',', 'settings')}
        {canFullscreen && (
          <button type="button" title="Fullscreen (f)" aria-label="Fullscreen" onClick={toggleFullscreen} className="rounded px-2 py-1 text-sm hover:underline">
            Fullscreen
          </button>
        )}
      </div>

      {settings.showProgress && (
        <div className="chrome-overlay fixed inset-x-0 top-0 z-40 h-0.5" style={{ background: 'color-mix(in srgb, var(--fg) 10%, transparent)' }}>
          <div className="h-full transition-[width] duration-300" style={{ width: `${status.percent}%`, background: 'var(--accent)' }} />
        </div>
      )}

      {settings.showProgress && <StatusBar book={book} structure={structure} />}

      {returnVisible && status.returnPoint && (
        <div className="chrome-overlay fixed bottom-4 left-1/2 z-30 -translate-x-1/2">
          <button
            type="button"
            onClick={() => readerRef.current?.returnToPrevious()}
            className="rounded-full border px-4 py-1.5 text-sm shadow-lg"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            Back to where you were <span style={{ color: 'var(--muted)' }}>(u)</span>
          </button>
        </div>
      )}

      {toast && (
        <div role="status" className="chrome-overlay fixed top-12 left-1/2 z-30 -translate-x-1/2 rounded-full border px-3 py-1 text-xs shadow" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
          {toast}
        </div>
      )}

      {panel && (
        <Drawer title={PANEL_TITLES[panel]} onClose={() => setPanel(null)}>
          {panel === 'toc' && <TocPanel {...panelProps} />}
          {panel === 'settings' && <SettingsPanel {...panelProps} />}
          {panel === 'bookmarks' && <BookmarksPanel key={bookmarksVersion} {...panelProps} />}
          {panel === 'search' && <SearchPanel {...panelProps} />}
        </Drawer>
      )}
    </>
  );
}
