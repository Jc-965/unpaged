import { useEffect, useState } from 'react';
import { loadCustomFonts } from '../fonts/fonts.ts';
import { bookIdFromPath } from '../location/location.ts';
import { flushSettings, loadSettings, themeColors, useSettings } from '../store/settings.ts';
import { flushSyncNow, probeSync } from '../sync/sync.ts';
import { LegalPage } from './LegalPage.tsx';
import { LibraryPage } from './library/LibraryPage.tsx';
import { ReaderPage } from './reader/ReaderPage.tsx';
import { useRoute } from './router.ts';

/** Writes theme colors to <html> so the page background matches before any content renders. */
function useThemeVariables() {
  const settings = useSettings();
  useEffect(() => {
    const colors = themeColors(settings);
    const root = document.documentElement;
    root.style.setProperty('--bg', colors.background);
    root.style.setProperty('--fg', colors.text);
    root.style.setProperty('--accent', colors.accent);
    root.style.setProperty('--muted', colors.muted);
    root.style.setProperty('--surface', colors.surface);
    root.style.setProperty('--border', colors.border);
    root.style.colorScheme = colors.scheme;
    root.classList.toggle('hide-scrollbar', settings.hideScrollbar);
    root.classList.toggle('theme-dark', colors.scheme === 'dark');
    // The browser chrome on phones follows the page background.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.background);
  }, [settings]);
}

export function App() {
  const route = useRoute();
  const [ready, setReady] = useState(false);
  useThemeVariables();

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadSettings(), loadCustomFonts().catch(() => [])]).then(async () => {
      if (cancelled) return;
      setReady(true);
      // The sync probe runs after first paint so a slow network never delays the library.
      await probeSync();
    });
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        void flushSettings();
        flushSyncNow();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);

  if (!ready) return null;

  if (route.pathname === '/privacy' || route.pathname === '/terms') return <LegalPage page={route.pathname === '/privacy' ? 'privacy' : 'terms'} />;

  const bookId = bookIdFromPath(route.pathname);
  if (bookId) return <ReaderPage key={bookId} bookId={bookId} search={route.search} />;
  return <LibraryPage />;
}
