import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { BookRecord, BookStructure, NavTarget } from '../../types.ts';
import type { BookSession } from '../../epub/book-session.ts';
import type { ReaderHandle } from '../../reader/Reader.tsx';
import { useReaderStatus } from '../../reader/reader-status.ts';
import { addBookmark, findBookmarkNear, removeBookmark } from '../../store/bookmarks.ts';
import { useSettings } from '../../store/settings.ts';
import { deviceName } from '../../sync/device.ts';
import { pullProgress, syncOn, useSyncStatus } from '../../sync/sync.ts';
import { navigate } from '../router.ts';
import { BookmarksPanel } from './BookmarksPanel.tsx';
import { Drawer } from './Drawer.tsx';
import { BookmarkIcon, ChevronLeftIcon, ExpandIcon, ListIcon, SearchIcon, SlidersIcon } from './icons.tsx';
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
  /** When the position that the book opened at was saved, or 0 for a book without one. */
  openedAt: number;
}

const TOOLBAR_HIDE_MS = 2500;
const PANEL_EXIT_MS = 220;
const RETURN_CHIP_MS = 10000;
const TAP_MAX_PX = 10;
const TAP_MAX_MS = 400;
/** Scrolls within this window after a book opens do not hide the toolbar, so the restoring scroll leaves it visible. */
const SCROLL_GRACE_MS = 800;

/**
 * Everything around the text: the toolbar, the panel drawer, the status strip, keyboard
 * shortcuts, and the "back to where you were" chip after a jump.
 *
 * Toolbar visibility: scrolling hides it, a mouse movement shows it for a moment, a tap on the
 * text toggles it on touch screens, and it stays while a panel is open or the pointer rests on it.
 */
export function ReaderChrome({ book, structure, session, readerRef, openedAt }: Props) {
  const status = useReaderStatus();
  const settings = useSettings();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [returnVisible, setReturnVisible] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [bookmarksVersion, setBookmarksVersion] = useState(0);
  const hoverRef = useRef(false);
  const panelRef = useRef<Panel | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const graceUntil = useRef(0);
  panelRef.current = panel;

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!hoverRef.current && !panelRef.current) setToolbarVisible(false);
    }, TOOLBAR_HIDE_MS);
  }, []);

  const showToolbar = useCallback(() => {
    setToolbarVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  // The restoring scroll on open must not count as the reader scrolling away.
  useEffect(() => {
    if (status.restored) graceUntil.current = performance.now() + SCROLL_GRACE_MS;
  }, [status.restored]);

  useEffect(() => {
    graceUntil.current = performance.now() + SCROLL_GRACE_MS;
    showToolbar();
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && (e.movementX !== 0 || e.movementY !== 0)) showToolbar();
    };
    const onScroll = () => {
      if (hoverRef.current || panelRef.current) return;
      if (performance.now() < graceUntil.current) return;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setToolbarVisible(false);
    };
    // A short, still touch on the text toggles the toolbar. Links, buttons, and selections are left alone.
    let tapStart: { x: number; y: number; t: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !tapStart) return;
      const start = tapStart;
      tapStart = null;
      if (panelRef.current) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_MAX_PX || performance.now() - start.t > TAP_MAX_MS) return;
      const target = e.target as Element | null;
      if (!target || target.closest('a, button, input, select, textarea, [role="dialog"], .chrome-overlay')) return;
      if (window.getSelection()?.toString()) return;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setToolbarVisible((v) => !v);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    // Scroll events do not bubble; capture catches the inner scroller's.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [showToolbar]);

  // If another device read further, continue there. This is checked when the tab comes back to the
  // foreground, and when sync starts after the book has already opened on a slow connection.
  const syncState = useSyncStatus().state;
  const lastSeenRemote = useRef(openedAt);
  useEffect(() => {
    const followOtherDevice = async () => {
      if (document.visibilityState !== 'visible' || !syncOn()) return;
      const remote = await pullProgress(book.id);
      if (!remote || remote.updatedAt <= lastSeenRemote.current) return;
      lastSeenRemote.current = remote.updatedAt;
      if (!remote.device || remote.device === deviceName()) return;
      const here = readerRef.current?.currentLocation();
      const same = here && here.spine === remote.spine && Math.abs(here.offset - remote.offset) < 300;
      if (same) return;
      readerRef.current?.navigateTo({ spine: remote.spine, offset: remote.offset });
      setToast(`Continuing from your ${remote.device}`);
    };
    void followOtherDevice();
    document.addEventListener('visibilitychange', followOtherDevice);
    return () => document.removeEventListener('visibilitychange', followOtherDevice);
  }, [book.id, readerRef, syncState]);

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

  const openPanel = useCallback((p: Panel) => {
    if (exitTimer.current) {
      clearTimeout(exitTimer.current);
      exitTimer.current = undefined;
    }
    setPanel(p);
    setPanelOpen(true);
    setToolbarVisible(true);
  }, []);

  const closePanel = useCallback(() => {
    if (!panelRef.current) return;
    setPanelOpen(false);
    if (exitTimer.current) clearTimeout(exitTimer.current);
    exitTimer.current = setTimeout(() => {
      exitTimer.current = undefined;
      setPanel(null);
    }, PANEL_EXIT_MS);
    scheduleHide();
  }, [scheduleHide]);

  const togglePanel = useCallback(
    (p: Panel) => {
      if (panelRef.current === p && panelOpen) closePanel();
      else openPanel(p);
    },
    [closePanel, openPanel, panelOpen],
  );

  useEffect(() => () => {
    if (exitTimer.current) clearTimeout(exitTimer.current);
  }, []);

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

  const canFullscreen = typeof (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen === 'function';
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
          closePanel();
        }
        return;
      }
      if (e.key === 'Escape') {
        closePanel();
        return;
      }
      if (!settings.keyboardNavigation) return;
      const reader = readerRef.current;
      switch (e.key) {
        case 't':
          togglePanel('toc');
          break;
        case ',':
          togglePanel('settings');
          break;
        case 'B':
          togglePanel('bookmarks');
          break;
        case '/':
          togglePanel('search');
          break;
        case 'b':
          void toggleBookmark();
          break;
        case 'f':
          toggleFullscreen();
          break;
        case ']':
        case 'ArrowRight':
          reader?.navigateTo({ spine: status.spine + 1 });
          break;
        case '[':
        case 'ArrowLeft':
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
  }, [closePanel, readerRef, settings.keyboardNavigation, status.spine, togglePanel, toggleBookmark, toggleFullscreen]);

  const chapterTitle = structure.spine[status.spine]?.title ?? `Section ${status.spine + 1}`;
  const barVisible = toolbarVisible || panel !== null;

  const panelProps: PanelProps = {
    book,
    structure,
    session,
    readerRef,
    currentSpine: status.spine,
    current: status.location,
    onNavigate,
    onClose: closePanel,
  };

  const toolButton = (label: string, key: string, icon: ReactNode, p: Panel) => (
    <button
      type="button"
      title={`${label} (${key})`}
      aria-label={label}
      aria-pressed={panel === p && panelOpen}
      onClick={() => togglePanel(p)}
      className="toolbar-button"
      style={{ color: panel === p && panelOpen ? 'var(--accent)' : 'inherit' }}
    >
      {icon}
      <span className="toolbar-label">{label}</span>
    </button>
  );

  return (
    <>
      <div
        className={`chrome-overlay reader-toolbar${barVisible ? '' : ' reader-toolbar-hidden'}`}
        inert={!barVisible}
        onMouseEnter={() => {
          hoverRef.current = true;
        }}
        onMouseLeave={() => {
          hoverRef.current = false;
          scheduleHide();
        }}
      >
        <button type="button" className="toolbar-button" aria-label="Library" title="Back to the library" onClick={() => void leaveToLibrary()}>
          <ChevronLeftIcon />
          <span className="toolbar-label">Library</span>
        </button>
        <div className="toolbar-titles">
          <span className="truncate font-medium">{book.title}</span>
          <span className="toolbar-chapter truncate" style={{ color: 'var(--muted)' }}>
            {chapterTitle}
          </span>
        </div>
        {toolButton('Contents', 't', <ListIcon />, 'toc')}
        {toolButton('Bookmarks', 'B', <BookmarkIcon />, 'bookmarks')}
        {toolButton('Search', '/', <SearchIcon />, 'search')}
        {toolButton('Settings', ',', <SlidersIcon />, 'settings')}
        {canFullscreen && (
          <button type="button" title="Fullscreen (f)" aria-label="Fullscreen" onClick={toggleFullscreen} className="toolbar-button">
            <ExpandIcon />
            <span className="toolbar-label">Fullscreen</span>
          </button>
        )}
      </div>

      {settings.showProgress && (
        <div className="chrome-overlay fixed inset-x-0 top-0 z-40 h-0.5" style={{ background: 'color-mix(in srgb, var(--fg) 10%, transparent)' }}>
          <div className="h-full" style={{ width: `${status.percent}%`, background: 'var(--accent)' }} />
        </div>
      )}

      {settings.showProgress && <StatusBar book={book} structure={structure} />}

      {returnVisible && status.returnPoint && (
        <div className="chrome-overlay fixed bottom-10 left-1/2 z-30 -translate-x-1/2">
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
        <div role="status" className="chrome-overlay fixed top-14 left-1/2 z-30 -translate-x-1/2 rounded-full border px-3 py-1 text-xs shadow" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
          {toast}
        </div>
      )}

      {panel && (
        <Drawer title={PANEL_TITLES[panel]} open={panelOpen} dim={panel !== 'settings'} onClose={closePanel}>
          {panel === 'toc' && <TocPanel {...panelProps} />}
          {panel === 'settings' && <SettingsPanel {...panelProps} />}
          {panel === 'bookmarks' && <BookmarksPanel key={bookmarksVersion} {...panelProps} />}
          {panel === 'search' && <SearchPanel {...panelProps} />}
        </Drawer>
      )}
    </>
  );
}
