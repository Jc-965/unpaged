import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { BookRecord, BookStructure, Location, NavTarget } from '../types.ts';
import type { BookSession } from '../epub/book-session.ts';
import { bookIdFromPath, buildReaderUrl, targetFromParams } from '../location/location.ts';
import { offsetForFragment, offsetOfOccurrence, reconcileOffset, rectForOffset, snippetAt, textLength } from '../location/text-anchor.ts';
import { findVisibleAnchor, type VisibleAnchor } from '../location/visible-anchor.ts';
import { flushProgress, percentForLocation, saveProgress, type ProgressBook } from '../store/progress.ts';
import { useSettings, type ReaderSettings } from '../store/settings.ts';
import { pushUrlSilently, replaceUrlSilently } from '../ui/router.ts';
import { ChapterSection, type SectionContent } from './ChapterSection.tsx';
import { LayoutModel, type HeightChange } from './layout-model.ts';
import { publishStatus, resetStatus } from './reader-status.ts';
import { WindowPolicy } from './window-policy.ts';

/** Viewport y where the anchored line sits after a restore. */
export const ANCHOR_INSET = 16;
const NEAR_MARGIN = '300% 0px';
const FAR_MARGIN = '600% 0px';
const PENDING_TIMEOUT_MS = 6000;
const SCROLL_END_MS = 200;
/** No scroll events for this long means a touch fling has ended and compensating scrolls are safe. */
const IDLE_MS = 600;
/** A scroll event within this window means the scroller is still moving. */
const MOVING_MS = 150;
const STATUS_INTERVAL_MS = 250;
const NAV_KEYS = new Set([' ', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

export interface ReaderHandle {
  /** Jump to a target. `push` (default true) records a history entry and a return point. */
  navigateTo(target: NavTarget, opts?: { push?: boolean }): void;
  /** Jump back to the position before the last navigation. */
  returnToPrevious(): void;
  currentLocation(): Location | undefined;
  /** Text near the current location, for bookmark labels. */
  currentSnippet(): string;
  /** Forces an anchor capture and progress write. */
  flush(): Promise<void>;
}

interface Props {
  book: BookRecord;
  structure: BookStructure;
  session: BookSession;
  /** Where to open. Falls back to the first linear section. */
  initialTarget: NavTarget | undefined;
  /** Snippet saved with the progress record, used to re-find the offset if the text shifted. */
  initialSnippet: string | undefined;
  /** The book was opened at a linked passage instead of the saved position. */
  openedFromLink: boolean;
}

interface Pending {
  target: NavTarget;
  viewportY: number;
  snippet?: string;
  initial: boolean;
  timer: ReturnType<typeof setTimeout>;
}

function typographyStyle(s: ReaderSettings): CSSProperties {
  return {
    '--font-family': s.fontFamily,
    '--font-size': `${s.fontSize}px`,
    '--font-weight': String(s.fontWeight),
    '--line-height': String(s.lineHeight),
    '--letter-spacing': `${s.letterSpacing}em`,
    '--word-spacing': `${s.wordSpacing}em`,
    '--paragraph-spacing': `${s.paragraphSpacing}em`,
    '--text-indent': `${s.textIndent}em`,
    '--text-align': s.textAlign,
    '--hyphens': s.hyphenate ? 'auto' : 'manual',
    '--column-width': `${s.columnWidth}px`,
    '--side-margin': `${s.sideMargin}px`,
    '--vertical-padding': `${s.verticalPadding}px`,
    '--chapter-spacing': `${s.chapterSpacing}px`,
    '--heading-scale': String(s.headingScale),
    '--max-line': s.maxLineChars > 0 ? `${s.maxLineChars}ch` : 'none',
    '--image-dim': String(1 - s.imageDim * 0.7),
  } as CSSProperties;
}

/** Settings whose change reflows the text and therefore needs re-anchoring. */
function typographyKey(s: ReaderSettings): string {
  return [
    s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.letterSpacing, s.wordSpacing, s.paragraphSpacing,
    s.textIndent, s.textAlign, s.hyphenate, s.columnWidth, s.sideMargin, s.verticalPadding, s.chapterSpacing,
    s.showChapterHeadings, s.headingScale, s.maxLineChars,
  ].join('|');
}

/** Rough pixels per character for the first estimates, from font size, line height and column width. */
function estimatePxPerChar(s: ReaderSettings): number {
  const lineHeightPx = s.fontSize * s.lineHeight;
  const avgCharWidth = s.fontSize * 0.55;
  const width = s.columnWidth > 0 ? s.columnWidth : Math.max(320, window.innerWidth - 2 * s.sideMargin);
  const charsPerLine = Math.max(20, width / avgCharWidth);
  // Paragraph spacing adds roughly one third of a line per sixty characters of web-novel prose.
  return (lineHeightPx / charsPerLine) * 1.35;
}

export const Reader = forwardRef<ReaderHandle, Props>(function Reader({ book, structure, session, initialTarget, initialSnippet, openedFromLink }, ref) {
  const settings = useSettings();
  const count = structure.spine.length;

  const columnRef = useRef<HTMLElement | null>(null);
  /**
   * The book scrolls inside this element rather than the document. On iOS a tap on the status bar
   * scrolls the document to the top, and an inner scroller is immune to it. It also keeps the
   * library page's scroll position out of the picture.
   */
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sectionEls = useRef<(HTMLElement | null)[]>(new Array(count).fill(null));
  const layout = useMemo(
    () => new LayoutModel({ chars: structure.spine.map((s) => s.chars), pxPerChar: estimatePxPerChar(settings) }),
    // The model lives for the component's lifetime; typography changes are handled by invalidation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structure],
  );
  const policy = useMemo(() => new WindowPolicy({ count }), [count]);
  const progressBook: ProgressBook = useMemo(() => ({ id: book.id, spine: structure.spine, totalChars: book.totalChars }), [book, structure]);

  const [mounted, setMounted] = useState<Map<number, SectionContent>>(() => new Map());
  const mountedRef = useRef<Map<number, SectionContent>>(new Map());
  const loadingRef = useRef(new Set<number>());
  const contentRef = useRef(new Set<number>());
  const renderedLength = useRef(new Map<number, number>());
  const pendingRef = useRef<Pending | null>(null);
  const restoredRef = useRef(false);
  const lastAnchor = useRef<VisibleAnchor | null>(null);
  const returnPoint = useRef<Location | null>(null);
  const originRef = useRef(0);
  const lastEstimatedPxPerChar = useRef(layout.pxPerChar);
  const disposed = useRef(false);
  const lastScrollAt = useRef(0);
  /** Sections holding content whose true height has not been applied yet (see finalizeDeferred). */
  const deferredRef = useRef(new Set<number>());
  const nearIO = useRef<IntersectionObserver | null>(null);
  const farIO = useRef<IntersectionObserver | null>(null);
  const ro = useRef<ResizeObserver | null>(null);
  /** True until the reader moves away from a linked passage. Until then nothing is saved. */
  const atLink = useRef(openedFromLink);
  /** Column width of the current layout. A different width means that the text has reflowed. */
  const layoutWidth = useRef(0);
  const scheduleReanchor = useRef(() => {});

  const clampIndex = useCallback((i: number) => Math.max(0, Math.min(count - 1, Math.floor(i))), [count]);

  const scrollTop = useCallback(() => scrollerRef.current?.scrollTop ?? 0, []);
  const isMoving = useCallback(() => performance.now() - lastScrollAt.current < MOVING_MS, []);
  const viewportHeight = useCallback(() => scrollerRef.current?.clientHeight ?? window.innerHeight, []);
  const scrollBy = useCallback((dy: number) => {
    scrollerRef.current?.scrollBy(0, dy);
  }, []);

  const bodyFor = useCallback((spine: number): HTMLElement | undefined => {
    const el = sectionEls.current[spine];
    return (el?.firstElementChild as HTMLElement | null) ?? undefined;
  }, []);

  /** Scroller y of section 0's top. Sections sit at origin + layout.top(i). */
  const computeOrigin = useCallback(() => {
    const first = sectionEls.current[0];
    const scroller = scrollerRef.current;
    if (first && scroller) originRef.current = first.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    return originRef.current;
  }, []);

  const relativeScrollY = useCallback(() => scrollTop() + ANCHOR_INSET - originRef.current, [scrollTop]);

  const publishLocation = useCallback(
    (loc: Location) => {
      publishStatus({ location: loc, spine: loc.spine, percent: percentForLocation(progressBook, loc, renderedLength.current.get(loc.spine)) });
    },
    [progressBook],
  );

  /**
   * History entries carry the position in `history.state` while the address stays `/read/{id}`.
   * The address therefore never changes while reading, Back and Forward still return to exact
   * positions, and a reload resumes from saved progress. Pasted deep links are honoured on load.
   */
  const writeUrl = useCallback(
    (loc: Location, mode: 'replace' | 'push') => {
      const url = buildReaderUrl(book.id);
      // The address no longer names the linked passage, so the history entry does, for a reload.
      const state = atLink.current ? { ...loc, link: true } : loc;
      try {
        if (mode === 'push') pushUrlSilently(url, state);
        else replaceUrlSilently(url, state);
      } catch {
        // Safari rate limits history updates. The next write retries.
      }
    },
    [book.id],
  );

  /** Data attributes on the column mirror the position without touching the address bar. */
  const exposeLocation = useCallback((loc: Location) => {
    const el = columnRef.current;
    if (!el) return;
    el.dataset.spine = String(loc.spine);
    el.dataset.offset = String(loc.offset);
  }, []);

  const persist = useCallback(
    (anchor: VisibleAnchor) => {
      if (atLink.current) {
        atLink.current = false;
        writeUrl(anchor.location, 'replace');
      }
      saveProgress(progressBook, anchor.location, { snippet: anchor.snippet, renderedLength: renderedLength.current.get(anchor.location.spine) });
    },
    [progressBook, writeUrl],
  );

  /**
   * Reads the first visible line and records it as the current position. When the previously
   * anchored character has not moved, the previous anchor is kept, so the reader's own restoring
   * scrolls never rewrite the URL or the saved offset with a re-derived neighbour.
   */
  const capture = useCallback((): VisibleAnchor | undefined => {
    if (pendingRef.current || !restoredRef.current || !columnRef.current) return undefined;
    const previous = lastAnchor.current;
    if (previous) {
      const body = bodyFor(previous.location.spine);
      const rect = body ? rectForOffset(body, previous.location.offset) : undefined;
      // Browsers round scroll positions, so a correction can move the text by a pixel. That must not
      // count as reading on from a linked passage.
      const tolerance = atLink.current ? 2 : 0.5;
      if (rect && rect.height > 0 && Math.abs(rect.top - previous.viewportY) < tolerance) return previous;
    }
    const anchor = findVisibleAnchor(columnRef.current, ANCHOR_INSET, {
      bodyFor,
      indexAtY: (y) => clampIndex(layout.indexAtY(y - originRef.current)),
      scrollTop,
      viewportHeight,
    });
    if (!anchor || !layout.isMeasured(anchor.location.spine)) return undefined;
    lastAnchor.current = anchor;
    exposeLocation(anchor.location);
    publishLocation(anchor.location);
    persist(anchor);
    return anchor;
  }, [bodyFor, clampIndex, exposeLocation, layout, persist, publishLocation, scrollTop, viewportHeight]);

  /** Records the current position in history.state. Called when the page hides or the reader leaves. */
  const commitUrl = useCallback(() => {
    const loc = lastAnchor.current?.location;
    if (loc) writeUrl(loc, 'replace');
  }, [writeUrl]);

  /** Writes display heights for placeholders. Sections with content size themselves. */
  const applyPlaceholderHeights = useCallback((changes: HeightChange[]) => {
    for (const c of changes) {
      const el = sectionEls.current[c.index];
      if (el && !contentRef.current.has(c.index)) el.style.height = `${c.height}px`;
    }
  }, []);

  /* ---------- mounting ---------- */

  const load = useCallback(
    (i: number) => {
      if (loadingRef.current.has(i) || mountedRef.current.has(i)) return;
      loadingRef.current.add(i);
      session
        .chapter(i)
        .then((chapter) => {
          loadingRef.current.delete(i);
          if (disposed.current || !policy.has(i) || mountedRef.current.has(i)) return;
          const content: SectionContent = { html: chapter.html };
          if (chapter.bodyClass) content.bodyClass = chapter.bodyClass;
          if (chapter.lang) content.lang = chapter.lang;
          if (chapter.dir) content.dir = chapter.dir;
          mountedRef.current.set(i, content);
          setMounted(new Map(mountedRef.current));
        })
        .catch(() => {
          loadingRef.current.delete(i);
        });
    },
    [policy, session],
  );

  const syncMounted = useCallback(() => {
    const desired = policy.mounted();
    let changed = false;
    let delta = 0;
    for (const i of Array.from(mountedRef.current.keys())) {
      if (desired.has(i)) continue;
      const el = sectionEls.current[i];
      if (el && deferredRef.current.has(i)) {
        // Never measured: the placeholder height stays the estimate.
        deferredRef.current.delete(i);
        el.classList.remove('chapter-section-deferred');
        layout.setContent(i, false, relativeScrollY());
      } else if (el && contentRef.current.has(i)) {
        layout.setMeasured(i, el.getBoundingClientRect().height);
        const released = layout.setContent(i, false, relativeScrollY());
        el.style.height = `${released.height}px`;
        delta += released.delta;
      }
      mountedRef.current.delete(i);
      contentRef.current.delete(i);
      renderedLength.current.delete(i);
      changed = true;
    }
    if (delta !== 0 && !pendingRef.current) scrollBy(delta);
    if (changed) setMounted(new Map(mountedRef.current));
    for (const i of desired) load(i);
  }, [layout, load, policy, relativeScrollY, scrollBy]);

  /* ---------- heights ---------- */

  const applyReestimate = useCallback(
    (all = false) => {
      const ratio = lastEstimatedPxPerChar.current > 0 ? layout.pxPerChar / lastEstimatedPxPerChar.current : Infinity;
      if (!all && Math.abs(ratio - 1) < 0.1) return;
      lastEstimatedPxPerChar.current = layout.pxPerChar;
      const from = all ? 0 : clampIndex(layout.indexAtY(relativeScrollY())) + 1;
      applyPlaceholderHeights(layout.reestimate(1, from));
    },
    [applyPlaceholderHeights, clampIndex, layout, relativeScrollY],
  );

  const resolvePending = useCallback(
    (i: number) => {
      const pending = pendingRef.current;
      const el = sectionEls.current[i];
      const body = bodyFor(i);
      if (!pending || pending.target.spine !== i || !el || !body) return;
      clearTimeout(pending.timer);
      pendingRef.current = null;
      layout.setMeasured(i, el.getBoundingClientRect().height);
      computeOrigin();

      const t = pending.target;
      let offset =
        t.offset ??
        (t.fragment ? offsetForFragment(body, t.fragment) : undefined) ??
        (t.match ? offsetOfOccurrence(body, t.match.query, t.match.occurrence) ?? offsetOfOccurrence(body, t.match.query, 0) : undefined) ??
        0;
      if (pending.snippet) offset = reconcileOffset(body, offset, pending.snippet);
      const rect = rectForOffset(body, offset);
      const top = scrollerRef.current?.getBoundingClientRect().top ?? 0;
      const dy = rect ? rect.top - top - pending.viewportY : el.getBoundingClientRect().top - top - ANCHOR_INSET;
      scrollBy(Math.max(-scrollTop(), dy));

      const loc: Location = { spine: i, offset: rect ? offset : 0 };
      const anchor: VisibleAnchor = { location: loc, viewportY: pending.viewportY, snippet: snippetAt(body, loc.offset) };
      lastAnchor.current = anchor;
      restoredRef.current = true;
      if (!pending.initial) atLink.current = false;
      writeUrl(loc, 'replace');
      exposeLocation(loc);
      if (columnRef.current) columnRef.current.dataset.ready = 'true';
      publishLocation(loc);
      publishStatus({ restored: true });
      if (!pending.initial) persist(anchor);
      // The focus window follows the landing point so placeholders around it are true-scale.
      const moved = layout.setFocus(i, relativeScrollY());
      applyPlaceholderHeights(moved.changes);
      if (moved.delta !== 0) scrollBy(moved.delta);
      applyReestimate();
    },
    [applyPlaceholderHeights, applyReestimate, bodyFor, computeOrigin, exposeLocation, layout, persist, publishLocation, relativeScrollY, scrollBy, scrollTop, writeUrl],
  );

  const applyHeightChanges = useCallback(
    (changes: HeightChange[], opts: { deferEstimates?: boolean } = {}) => {
      if (changes.length === 0) return;
      const delta = pendingRef.current ? 0 : layout.compensation(changes, relativeScrollY());
      for (const c of changes) layout.setMeasured(c.index, c.height);
      if (delta !== 0) scrollBy(delta);
      if (opts.deferEstimates) requestAnimationFrame(() => applyReestimate());
      else applyReestimate();
    },
    [applyReestimate, layout, relativeScrollY, scrollBy],
  );

  /**
   * Applies the true height of sections that mounted above the viewport while the scroller was
   * moving, with the compensating scroll that is reliable only at rest.
   */
  const finalizeDeferred = useCallback(() => {
    if (deferredRef.current.size === 0) return;
    const rel = relativeScrollY();
    let delta = 0;
    for (const i of deferredRef.current) {
      const el = sectionEls.current[i];
      if (!el) continue;
      // The content sat at the bottom of the placeholder box, so once the box takes the content's
      // height, everything from that box downward shifts by the estimate error. That shift is
      // visible whenever the box starts above the viewport top, whether or not it also ends there.
      const startsAbove = layout.top(i) < rel;
      const placeholder = layout.height(i);
      el.classList.remove('chapter-section-deferred');
      el.style.height = '';
      const real = el.getBoundingClientRect().height;
      layout.setMeasured(i, real);
      if (startsAbove && !pendingRef.current) delta += real - placeholder;
    }
    deferredRef.current.clear();
    if (delta !== 0) scrollBy(delta);
    applyReestimate();
  }, [applyReestimate, layout, relativeScrollY, scrollBy]);

  const onContentReady = useCallback(
    (i: number) => {
      const el = sectionEls.current[i];
      const body = bodyFor(i);
      if (!el || !body) return;
      contentRef.current.add(i);
      renderedLength.current.set(i, textLength(body));
      layout.setContent(i, true, relativeScrollY());
      if (pendingRef.current?.target.spine === i) {
        el.style.height = '';
        resolvePending(i);
        return;
      }
      const entirelyAbove = layout.bottom(i) <= relativeScrollY();
      if (entirelyAbove && isMoving() && !pendingRef.current) {
        // Keep the placeholder height until the fling ends (see finalizeDeferred).
        el.classList.add('chapter-section-deferred');
        deferredRef.current.add(i);
        return;
      }
      el.style.height = '';
      applyHeightChanges([{ index: i, height: el.getBoundingClientRect().height }]);
    },
    [applyHeightChanges, bodyFor, isMoving, layout, relativeScrollY, resolvePending],
  );

  /* ---------- navigation ---------- */

  const cancelPending = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    restoredRef.current = true;
    if (columnRef.current) columnRef.current.dataset.ready = 'true';
    publishStatus({ restored: true });
  }, []);

  const goTo = useCallback(
    (target: NavTarget, opts: { viewportY?: number; snippet?: string; initial?: boolean } = {}) => {
      const spine = clampIndex(target.spine);
      if (pendingRef.current) clearTimeout(pendingRef.current.timer);
      const timer = setTimeout(() => {
        // Content never arrived. Fall back to the section top so the reader stays usable.
        if (!pendingRef.current) return;
        cancelPending();
        const el = sectionEls.current[spine];
        const top = scrollerRef.current?.getBoundingClientRect().top ?? 0;
        if (el) scrollBy(el.getBoundingClientRect().top - top - ANCHOR_INSET);
      }, PENDING_TIMEOUT_MS);
      pendingRef.current = { target: { ...target, spine }, viewportY: opts.viewportY ?? ANCHOR_INSET, snippet: opts.snippet, initial: opts.initial ?? false, timer };
      policy.jumpTo(spine);
      syncMounted();
      if (contentRef.current.has(spine)) resolvePending(spine);
    },
    [cancelPending, clampIndex, policy, resolvePending, scrollBy, syncMounted],
  );

  const navigateTo = useCallback(
    (target: NavTarget, opts: { push?: boolean } = {}) => {
      const push = opts.push ?? true;
      if (push) {
        const current = lastAnchor.current?.location ?? null;
        returnPoint.current = current;
        publishStatus({ returnPoint: current ?? undefined });
        // The entry being left gets the position the reader is leaving from, so Back returns there.
        commitUrl();
        try {
          pushUrlSilently(buildReaderUrl(book.id), target);
        } catch {
          // Rate limited. The jump still happens.
        }
      }
      goTo(target);
    },
    [book.id, commitUrl, goTo],
  );

  useImperativeHandle(
    ref,
    () => ({
      navigateTo,
      returnToPrevious: () => {
        const point = returnPoint.current;
        if (point) navigateTo(point);
      },
      currentLocation: () => lastAnchor.current?.location,
      currentSnippet: () => lastAnchor.current?.snippet ?? '',
      flush: async () => {
        capture();
        commitUrl();
        await flushProgress({ immediate: true });
      },
    }),
    [capture, commitUrl, navigateTo],
  );

  /* ---------- section registration and observers ---------- */

  const register = useCallback(
    (i: number, el: HTMLElement | null) => {
      const previous = sectionEls.current[i];
      if (previous && previous !== el) {
        nearIO.current?.unobserve(previous);
        farIO.current?.unobserve(previous);
        ro.current?.unobserve(previous);
      }
      sectionEls.current[i] = el;
      if (!el) return;
      if (!contentRef.current.has(i)) el.style.height = `${layout.height(i)}px`;
      nearIO.current?.observe(el);
      farIO.current?.observe(el);
      ro.current?.observe(el);
    },
    [layout],
  );

  useLayoutEffect(() => {
    disposed.current = false;
    const previousRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    resetStatus();

    const indexOf = (target: Element) => Number((target as HTMLElement).dataset.spine);
    // While a jump is pending, entries from the region being left must not mount anything.
    const acceptEnter = (i: number) => {
      const p = pendingRef.current;
      return !p || Math.abs(p.target.spine - i) <= 2;
    };
    const afterObservation = () => {
      if (!pendingRef.current) policy.clearPinned();
      if (policy.recompute() || true) syncMounted();
    };

    const root = scrollerRef.current;
    nearIO.current = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = indexOf(e.target);
          if (e.isIntersecting && !acceptEnter(i)) continue;
          policy.observeNear(i, e.isIntersecting);
        }
        afterObservation();
      },
      { root, rootMargin: NEAR_MARGIN },
    );
    farIO.current = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = indexOf(e.target);
          if (e.isIntersecting && !acceptEnter(i)) continue;
          policy.observeFar(i, e.isIntersecting);
        }
        afterObservation();
      },
      { root, rootMargin: FAR_MARGIN },
    );
    layoutWidth.current = columnRef.current?.clientWidth ?? 0;
    ro.current = new ResizeObserver((entries) => {
      // After a width change, every height is new and the last anchor is the only reliable position.
      // Compensating for single sections here would scroll, and the scroll would replace that anchor.
      if (columnRef.current?.clientWidth !== layoutWidth.current) {
        scheduleReanchor.current();
        return;
      }
      const changes: HeightChange[] = [];
      for (const e of entries) {
        const i = indexOf(e.target);
        if (!Number.isFinite(i) || !contentRef.current.has(i)) continue;
        const h = e.borderBoxSize?.[0]?.blockSize ?? e.target.getBoundingClientRect().height;
        if (Math.abs(h - layout.height(i)) > 0.5) changes.push({ index: i, height: h });
      }
      if (changes.length === 0) return;
      computeOrigin();
      // Compensation happens here, before paint. Placeholder re-estimation writes sizes of other
      // observed elements, which an observer callback must not do, so it waits for the next frame.
      applyHeightChanges(changes, { deferEstimates: true });
    });

    for (let i = 0; i < count; i++) {
      const el = sectionEls.current[i];
      if (el) {
        nearIO.current.observe(el);
        farIO.current.observe(el);
        ro.current.observe(el);
      }
    }
    computeOrigin();

    const firstLinear = Math.max(0, structure.spine.findIndex((s) => s.linear));
    const target: NavTarget = initialTarget ?? { spine: firstLinear };
    goTo(target, { initial: true, snippet: initialTarget?.offset !== undefined ? initialSnippet : undefined });

    return () => {
      disposed.current = true;
      nearIO.current?.disconnect();
      farIO.current?.disconnect();
      ro.current?.disconnect();
      if (pendingRef.current) clearTimeout(pendingRef.current.timer);
      history.scrollRestoration = previousRestoration;
    };
    // Mount-only: the book and session are fixed for this component instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- scroll tracking ---------- */

  useEffect(() => {
    let raf = 0;
    let endTimer: ReturnType<typeof setTimeout> | undefined;
    let lastStatus = 0;
    let lastSpine = -1;

    const publish = (i: number) => {
      const fraction = Math.max(0, Math.min(1, (relativeScrollY() - layout.top(i)) / Math.max(1, layout.height(i))));
      publishStatus({ spine: i, chapterFraction: fraction });
    };

    // Per frame: only cheap bookkeeping. Nothing here touches the DOM or the scroll position,
    // because a programmatic scroll during a touch fling ends the fling on iOS.
    const frame = () => {
      raf = 0;
      const i = clampIndex(layout.indexAtY(relativeScrollY()));
      if (i !== lastSpine) {
        lastSpine = i;
        policy.setFocus(i);
        session.prefetch(i + 1);
        session.prefetch(i + 2);
      }
      const now = performance.now();
      if (now - lastStatus > STATUS_INTERVAL_MS) {
        lastStatus = now;
        publish(i);
      }
    };

    // At scroll end: record the position. Height work waits for the longer idle timer.
    const onScrollEnd = () => {
      const rel = relativeScrollY();
      const i = clampIndex(layout.indexAtY(rel));
      publish(i);
      capture();
    };

    // At rest: anything that changes heights above the viewport, with its compensating scroll.
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const onIdle = () => {
      if (pendingRef.current) return;
      finalizeDeferred();
      const rel = relativeScrollY();
      const i = clampIndex(layout.indexAtY(rel));
      const moved = layout.setFocus(i, rel);
      applyPlaceholderHeights(moved.changes);
      if (moved.delta !== 0) scrollBy(moved.delta);
    };

    const onScroll = () => {
      lastScrollAt.current = performance.now();
      if (!raf) raf = requestAnimationFrame(frame);
      if (endTimer) clearTimeout(endTimer);
      endTimer = setTimeout(onScrollEnd, SCROLL_END_MS);
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(onIdle, IDLE_MS);
    };
    // Any user scroll input abandons a pending jump so the reader never snaps back later.
    const onUserScroll = () => cancelPending();
    const onKey = (e: KeyboardEvent) => {
      if (NAV_KEYS.has(e.key) && !(e.target instanceof HTMLInputElement)) cancelPending();
    };
    const scroller = scrollerRef.current;
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onUserScroll, { passive: true });
    window.addEventListener('touchmove', onUserScroll, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      scroller?.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onUserScroll);
      window.removeEventListener('touchmove', onUserScroll);
      window.removeEventListener('keydown', onKey);
      if (raf) cancelAnimationFrame(raf);
      if (endTimer) clearTimeout(endTimer);
      if (idleTimer) clearTimeout(idleTimer);
    };
  }, [applyPlaceholderHeights, cancelPending, capture, clampIndex, finalizeDeferred, layout, policy, relativeScrollY, scrollBy, session]);

  /* ---------- typography and resize ---------- */

  const typoKey = typographyKey(settings);
  const firstTypo = useRef(true);

  /**
   * Re-anchors after a reflow: re-measures mounted sections, re-estimates everything else, and
   * scrolls so the last anchored line sits where it was. Runs before paint when called from a
   * layout effect, so the user sees the new layout already in place.
   */
  const reanchor = useCallback(() => {
    const anchor = lastAnchor.current;
    layoutWidth.current = columnRef.current?.clientWidth ?? 0;
    finalizeDeferred();
    layout.invalidateMeasurements();
    for (const i of contentRef.current) {
      const el = sectionEls.current[i];
      if (el) layout.setMeasured(i, el.getBoundingClientRect().height);
    }
    applyReestimate(true);
    computeOrigin();
    if (anchor && !pendingRef.current) {
      const body = bodyFor(anchor.location.spine);
      const rect = body ? rectForOffset(body, anchor.location.offset) : undefined;
      const top = scrollerRef.current?.getBoundingClientRect().top ?? 0;
      if (rect) scrollBy(rect.top - top - anchor.viewportY);
    }
  }, [applyReestimate, bodyFor, computeOrigin, finalizeDeferred, layout, scrollBy]);

  useLayoutEffect(() => {
    if (firstTypo.current) {
      firstTypo.current = false;
      return;
    }
    reanchor();
    // A font that is still loading reflows once more when it arrives.
    if (document.fonts && document.fonts.status === 'loading') {
      let cancelled = false;
      document.fonts.ready.then(() => {
        if (!cancelled && !disposed.current) reanchor();
      });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [typoKey, reanchor]);

  /**
   * Only a width change reflows text, so only a width change re-anchors. Mobile browsers fire
   * resize when the address bar collapses mid-scroll and when the keyboard opens; both change the
   * height alone, and re-anchoring then would scroll back to the last recorded position.
   * A width change that lands during a scroll waits for the scroll to end.
   */
  const scrollingUntil = useRef(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      if ((columnRef.current?.clientWidth ?? 0) === layoutWidth.current) return;
      if (performance.now() < scrollingUntil.current) {
        timer = setTimeout(attempt, 250);
        return;
      }
      reanchor();
    };
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(attempt, 120);
    };
    const onScroll = () => {
      scrollingUntil.current = performance.now() + 300;
    };
    const scroller = scrollerRef.current;
    scheduleReanchor.current = onResize;
    window.addEventListener('resize', onResize);
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      scroller?.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [reanchor]);

  /* ---------- history, persistence, links ---------- */

  useEffect(() => {
    const onPop = () => {
      if (bookIdFromPath(window.location.pathname) !== book.id) return;
      const state = history.state as Partial<NavTarget> | null;
      const target = state && typeof state.spine === 'number' ? (state as NavTarget) : targetFromParams(window.location.search);
      if (target) goTo(target);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [book.id, goTo]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      capture();
      commitUrl();
      void flushProgress({ immediate: true });
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      capture();
      void flushProgress({ immediate: true });
    };
  }, [capture, commitUrl]);

  const onClick = useCallback(
    (e: React.MouseEvent) => {
      const a = (e.target as Element).closest('a[data-spine]') as HTMLAnchorElement | null;
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      const spine = Number(a.dataset.spine);
      if (!Number.isInteger(spine) || spine < 0 || spine >= count) return;
      const fragment = a.dataset.fragment;
      navigateTo(fragment ? { spine, fragment } : { spine });
    },
    [count, navigateTo],
  );

  const style = useMemo(() => typographyStyle(settings), [settings]);
  const className = ['reading-column', settings.columnWidth === 0 ? 'full-width' : '', settings.showChapterHeadings ? '' : 'hide-headings']
    .filter(Boolean)
    .join(' ');

  const sections = useMemo(() => {
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push(<ChapterSection key={i} index={i} content={mounted.get(i)} register={register} onContentReady={onContentReady} />);
    }
    return out;
  }, [count, mounted, onContentReady, register]);

  // Keyboard scrolling (space, arrows, page keys) targets the focused scrollable element.
  useEffect(() => {
    scrollerRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={scrollerRef} className="reading-scroller" tabIndex={-1}>
      <main ref={columnRef} className={className} style={style} lang={book.language} onClick={onClick}>
        {sections}
        <div className="end-spacer" aria-hidden="true" style={{ height: `calc(100dvh + 200px)` }} />
      </main>
    </div>
  );
});
