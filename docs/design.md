# Unpaged design

Unpaged is a local-first EPUB reader built around continuous vertical scrolling. This
document explains its architecture, the data it stores, and the reasons for the main
decisions. Setup and usage instructions are in the [README](../README.md), and
[deploy.md](deploy.md) describes the optional deployment with accounts.

## 1. Goals and scope

- Scroll through an entire EPUB like one long web page.
- Keep the same text position across reloads, window resizes, and typography changes.
- Give every position a URL.
- Stay smooth in books with more than a thousand chapters.
- Work without a server. Books and progress are stored in IndexedDB, and sync is an
  optional addition.

Digital rights management (DRM), pagination, highlights, and notes are outside the scope.

## 2. Stack

| Concern | Choice | Reason |
|---|---|---|
| UI | React 19, TypeScript strict, Vite | Component model for the controls around the book, and a fast development loop |
| Styling | Tailwind CSS 4 for chrome, CSS custom properties for book text | Typography changes must be one style recalculation, not a React render |
| Storage | Dexie 4 over IndexedDB | Small, typed, handles versioning |
| ZIP | fflate | Small, fast, works in a worker |
| Sanitizing | DOMPurify | Standard, configurable |
| Tests | Vitest with jsdom, fake-indexeddb, Playwright for end-to-end | Unit tests for pure logic, browser tests for scrolling and restoration |
| Routing | A small router over the History API | Two routes. A router library would add re-renders to every history update |

EPUB.js is not used. It renders each section in an iframe and manages pagination and
scrolling itself, which conflicts with a single native scroll surface.

## 3. Module boundaries

```
src/
├── epub/                   EPUB parsing and resource access, without rendering
│   ├── container.ts        container.xml to the package document path
│   ├── opf.ts              Package document to metadata, manifest, and spine
│   ├── toc.ts              Navigation document or NCX to TocEntry[]
│   ├── text.ts             Tag stripping for text lengths and search
│   ├── hash.ts             SHA-256 of the file to a book id
│   ├── parse-book.ts       Builds the library record for an opened file
│   ├── book-worker.ts      Web Worker that holds the unzipped files
│   ├── worker-source.ts    Main-thread client for the worker
│   ├── book-source.ts      Source interface, inline implementation, search
│   └── book-session.ts     Chapter cache and blob URLs
│
├── content/                Chapter markup to sanitized, styled HTML
│   ├── process-chapter.ts  Parsing, sanitizing, link and image rewriting
│   ├── css-filter.ts       Publisher CSS to allowlisted, scoped CSS
│   └── image-size.ts       Image dimensions from file headers
│
├── location/               Reading positions, independent of React
│   ├── location.ts         URL encoding and decoding
│   ├── text-anchor.ts      DOM positions to character offsets and back
│   └── visible-anchor.ts   First visible text position in the viewport
│
├── reader/                 Rendering and virtualization
│   ├── layout-model.ts     Heights, estimates, prefix sums, compensation
│   ├── window-policy.ts    Which sections hold content
│   ├── Reader.tsx          Sections, observers, restoration, scroll tracking
│   ├── ChapterSection.tsx  One spine item, memoized
│   └── reader-status.ts    Progress published to the toolbar and status bar
│
├── store/                  Dexie schema, library, progress, bookmarks, settings
├── sync/                   Sign-in session and optional sync with the account
├── fonts/                  Imported font files through the FontFace API
└── ui/                     Library page, toolbar, panels, and settings
```

The modules follow four rules:

- `epub/` and `location/` never import React.
- `reader/layout-model.ts` and `reader/window-policy.ts` are pure and unit tested.
- Only `reader/Reader.tsx` scrolls the book.
- Only `store/progress.ts` writes to the `progress` table.

## 4. Data model

```ts
// Library card data. Small, because the library page loads every record.
interface BookRecord {
  id: string;              // first 32 hex chars of SHA-256 of the file bytes
  title: string;
  author: string;
  language?: string;
  addedAt: number;
  fileSize: number;
  cover?: { data: ArrayBuffer; type: string };
  spineCount: number;
  totalChars: number;      // sum of chars over linear spine items
  synced?: boolean;        // the account's copy on the server is complete
}

// Reading order and table of contents. Loaded only when a book is opened.
interface BookStructure { bookId: string; spine: SpineItem[]; toc: TocEntry[] }

interface SpineItem {
  idref: string;
  href: string;            // path inside the zip, resolved against the OPF directory, NFC, decoded
  mediaType: string;
  chars: number;           // stripped text length, computed at import
  title?: string;          // first heading or TOC label, for the chapter indicator
  linear: boolean;         // false for linear="no" items and the nav document
}

interface TocEntry { label: string; spine: number; fragment?: string; children: TocEntry[] }

interface ProgressRecord {
  bookId: string; spine: number; offset: number; percent: number; updatedAt: number;
  snippet?: string;        // text at the offset, used to re-find the position if the text shifts
  chapterTitle?: string;
  device?: string;         // name of the device that saved it, for sync
}

interface BookmarkRecord { id?: number; bookId: string; spine: number; offset: number; snippet: string; createdAt: number }

interface FileRecord { bookId: string; data: ArrayBuffer }    // the raw EPUB

interface SettingsRecord { key: string; value: Partial<ReaderSettings>; updatedAt?: number }  // 'global' or 'book:{id}'

interface FontRecord { family: string; blob: Blob }
```

Dexie schema, version 1:

```
books:     'id, addedAt'
structure: 'bookId'
files:     'bookId'
progress:  'bookId, updatedAt'
bookmarks: '++id, bookId, [bookId+spine]'
settings:  'key'
fonts:     'family'
```

The raw EPUB is stored once as an ArrayBuffer (Blobs do not round-trip through
every IndexedDB implementation). Opening a book unzips it in the worker, which
avoids storing more than a thousand small records for a long book. `removeBook` deletes from all six
book-keyed tables in one transaction. The first import calls
`navigator.storage.persist()` so the browser does not evict the library under
storage pressure, and a quota failure is reported with the file size.

Non-linear spine items (covers marked `linear="no"`, the navigation document)
render in the flow so indices stay stable, but they do not count toward
`totalChars` or the chapter indicator, and the book opens on the first linear
item.

## 5. Reading location

### 5.1 Definition

```ts
interface Location {
  spine: number;   // index into BookRecord.spine
  offset: number;  // character offset into the rendered chapter's text content
}
```

The offset counts characters across all text nodes of the chapter's rendered
root, in document order, exactly as `Node.textContent` would concatenate them.
It does not depend on fonts, widths, or window size, so it survives reflow. It
does depend on the sanitizer producing the same DOM for the same input, which
is true for a fixed DOMPurify configuration.

EPUB CFI was considered. A CFI encodes a path through the original document
and would be portable to other readers. The reader renders a sanitized copy of
the document, so a CFI computed against the rendered DOM would not be portable
anyway, and resolving a CFI requires the same TreeWalker work as resolving an
offset. The offset is shorter in a URL and simpler to test. The URL format
leaves room to add a `cfi` parameter later.

### 5.2 URL, history, and navigation targets

```
/read/{bookId}
/read/{bookId}?chapter={spine}&loc={offset}
/read/{bookId}?chapter={spine}&frag={elementId}
```

The address shown while reading is the bare form. A pasted link with `chapter`
and `loc` (or `frag`) is honored on load and then replaced with the bare
form, so the address bar never changes while the reader scrolls. The position
travels in `history.state` instead: every push and replace stores
`{ spine, offset }` there, Back and Forward read it on `popstate`, and a
reload resumes from saved progress. The reading position is saved to
IndexedDB at scroll end (debounced) and written to history state and the sync
API when the page hides, when the tab closes, and when the reader leaves to
the library. Nothing about the position is written during scrolling except
the local save.

Navigation inside the reader uses a `NavTarget`: `{ spine, offset?, fragment?,
match? }`. A TOC entry or internal link carries a fragment, a search hit
carries `match: { query, occurrence }`, and either becomes an offset only
after the target chapter is rendered. The history entry is pushed at click
time and its state replaced with the resolved offset once known.

`history.scrollRestoration` is set to `manual` while the reader is mounted,
so the browser never restores a stale pixel offset over the anchor. History
calls are wrapped in try/catch because Safari rate-limits them. The column
element carries `data-spine` and `data-offset` attributes mirroring the last
recorded position, which the end-to-end tests read.

### 5.3 Finding the visible anchor

`visible-anchor.ts` samples the point just below the top inset of the reading
column (the inset is the top padding, so the sample lands on the first visible
line) with `document.caretPositionFromPoint`, falling back to
`caretRangeFromPoint`. It samples at three x positions across the column and
steps y down by 8 px up to 12 times until it hits a text node inside a mounted
section. If nothing is hit, it falls back to a TreeWalker over the section that
contains the viewport top and returns the first text node whose bounding rect
bottom is below the sample y.

The result is converted to a `Location` by `text-anchor.ts`, which sums the
lengths of preceding text nodes in that section. The sum is computed with a
TreeWalker on demand. Chapters are a few thousand nodes at most, so this is
sub-millisecond.

### 5.4 Resolving a location

Given a `Location`, `text-anchor.ts` walks the section's text nodes until the
cumulative length passes `offset`. Whitespace-only nodes, text under
`display: none`, and SVG metadata have no boxes, so the resolver moves forward
(then backward) to the nearest text node that has a client rect and builds a
one-character `Range` there. The reader then scrolls by the difference between
that rect's top and the recorded viewport y. A section with no laid-out text
resolves to its own box top. If the section is not mounted, the reader mounts
it first (section 7.3).

When restoring saved progress, the stored snippet is compared with the text at
the offset. If they differ (the sanitizer or the book changed), the nearest
occurrence of the snippet wins. Snippets are stored with collapsed whitespace and
offsets count the original text, so the search allows any run of whitespace between
the snippet's words. Deep links carry no snippet and resolve the
offset as given.

## 6. EPUB processing

### 6.1 Import

1. Read the `File` into an `ArrayBuffer`.
2. Hash with `crypto.subtle.digest('SHA-256')`. If a book with that id exists,
   stop and report a duplicate.
3. Transfer the buffer to the book worker. The worker unzips with fflate and
   returns `container.xml`, the OPF, and the nav or NCX document as strings.
4. Parse those on the main thread with `DOMParser` (workers have no XML parser).
   Build `spine`, `toc`, metadata, and locate the cover (EPUB 3 `properties="cover-image"`,
   EPUB 2 `<meta name="cover">`, or a manifest item whose id contains "cover").
5. Ask the worker for stripped text lengths of every spine item
   (`epub/text.ts`, a regex tag stripper with entity decoding for the common
   entities). Store them as `chars`.
6. Write `BookRecord` and `FileRecord` in one Dexie transaction.

### 6.2 Opening

The reader page loads `BookRecord`, `BookStructure`, and `FileRecord`, transfers the
file's buffer to a fresh worker, and waits for `ready`. The worker keeps the file map
for the session. Closing the reader terminates the worker and revokes blob URLs.

### 6.3 Chapter processing (main thread)

`processChapter(xhtml, options)`:

1. Replace HTML named entities that XML does not define (`&nbsp;` and the
   like) with numeric references, then parse as `application/xhtml+xml`. If
   the document contains a `parsererror`, expand self-closing non-void tags
   (`<a id="x"/>`) to open and close pairs and reparse as `text/html`.
2. Collect `<link rel="stylesheet">` hrefs and `<style>` contents. Linked
   sheets are keyed by zip path, inline sheets by content hash.
3. Keep only the default branch of `epub:switch`. Unhide footnotes and
   endnotes (`epub:type` containing `footnote`, `endnote`, `rearnote`, or
   `note`) and mark them `data-note`, since publishers hide them for pop-up
   reading systems. Remove elements hidden inline (`hidden`, `display: none`),
   SVG `desc`, `title`, and `metadata`, and any publisher-supplied
   `data-spine` or `data-fragment` attribute.
4. Sanitize with DOMPurify in place. Forbidden tags: `script`, `style`,
   `link`, `meta`, `iframe`, `object`, `embed`, `form`, `input`, `button`,
   `textarea`, `select`, `video`, `audio`, `source`, `track`, `picture`,
   `base`, `noscript`, `template`, `title`. Forbidden attributes: `srcset`,
   `sizes`, `loading`, `ping`, `formaction`, `poster`. `svg` is allowed
   because covers use it. `epub:type`, `xlink:href`, and `data-note` are
   added to the allowed attributes. `SANITIZE_DOM` is off because ids such as
   `title` are ordinary in EPUBs and nothing reads named document properties.
5. Filter inline `style` attributes through the property allowlist (6.4).
6. Rewrite `img[src]`, `image[href]`, `image[xlink:href]`: an absolute URL is
   moved to `data-external-src` so nothing loads from the network; a relative
   path is resolved against the chapter path, fetched from the worker, and
   replaced with a reference-counted blob URL plus `width` and `height` from
   the image header. Missing resources get `data-missing-src`.
7. Rewrite `a[href]` and SVG `a[xlink:href]`. A relative href that resolves to
   a spine item gets a real reader URL (`/read/{id}?chapter=N&frag=id`) plus
   `data-spine` and `data-fragment` so a plain left click is intercepted and
   a modified click opens a tab. Absolute hrefs get `target="_blank"` and
   `rel="noopener noreferrer"`. Links to non-spine resources lose their href.
8. Return `{ html, title, bodyClass, lang, dir, styles }`. The body's classes
   go on the `.chapter-body` element so scoped rules like `body.calibre p`
   still match, and `lang` makes `hyphens: auto` and CJK fallback work.

### 6.4 Publisher CSS

User typography must win, and book formatting that carries meaning must
survive. The filter keeps only these properties from publisher CSS and inline
styles, each read by name in both shorthand and longhand form:

| Property | Kept values |
|---|---|
| `font-style`, `font-variant*`, `text-transform`, `vertical-align`, `white-space*`, `unicode-bidi` | any |
| `font-weight` | `bold`, `bolder`, numeric 600 and above |
| `text-decoration*` | anything except `none` |
| `text-align` | `center`, `right`, `end` (left and justify are the user's choice) |
| `margin-left`, `padding-left`, and the `inline-start` forms | 0 to 4 em, clamped, so hanging indents and verse survive |
| `direction` | `ltr`, `rtl` |
| `display` | `none`, `block`, `inline`, `inline-block`, `list-item`, `table`, `table-row`, `table-cell` |

Everything else is dropped, including `font-family`, `font-size`, `color`,
`background`, `text-indent` (the reader's first-line indent setting owns it),
widths, and positioning. `@import`, `@charset`, `@font-face`,
`@namespace`, `@page`, and `@keyframes` are dropped. `@media` blocks are kept
when they match the screen (`all`, `screen`, or a passing `matchMedia`),
`@supports` blocks when `CSS.supports` passes, and `@layer` blocks always.
Selector lists are split at top-level commas (respecting parentheses,
brackets, quotes, and escapes). `html` and `body` compounds map to
`.chapter-body` keeping their own classes, other selectors are prefixed with
`.chapter-body `, and namespace prefixes like `[epub|type]` become the escaped
attribute names the HTML DOM carries. The filter uses `CSSStyleSheet.replaceSync`
and the CSSOM so it never parses CSS by hand.

The reader stylesheet then sets typography through custom properties on the
reading column and applies `font-family: inherit`, `line-height: inherit`,
`color: inherit`, `letter-spacing: inherit`, and `background: transparent` to
every descendant with `!important`. Links keep the accent color. Headings get
em-based sizes relative to the body size, lists get their markers back
(Tailwind's preflight removes them), images and SVG are capped at the column
width, and tables get thin borders. Empty paragraphs (`<p/>`, common in
web-novel EPUBs as spacers) are collapsed with `p:empty { display: none }`
since the paragraph spacing setting already provides the gap. Only colors
transition when settings change; layout properties never do, so the anchor is
restored once against the final layout.

## 7. Rendering and virtualization

### 7.1 Scroll surface

The book scrolls inside a fixed, viewport-filling element
(`.reading-scroller`), not the document. The reasons are practical: on iOS a
tap on the status bar scrolls the document to the top, which an inner
scroller is immune to, and the library page's scroll position stays out of
the picture. Trackpad inertia, touch momentum, keyboard paging (the scroller
holds focus), and the scrollbar still behave natively.
`overflow-anchor: none` on the scroller disables the browser's scroll
anchoring so the reader's own compensation (7.4) is the only thing adjusting
scroll. Observers use the scroller as their root, and every scroll read or
write goes through it.

### 7.2 DOM shape

```
<main class="reading-column" style="--font-family: ...; --font-size: ...">
  <section data-spine="0" style="height: 2140px"></section>    placeholder
  <section data-spine="1">...sanitized chapter HTML...</section> mounted
  <section data-spine="2">...</section>                          mounted
  <section data-spine="3" style="height: 3010px"></section>     placeholder
  ...one section per spine item...
</main>
```

Every spine item always has a `<section>`. A thousand empty sections cost
nothing measurable. A mounted section has content and `height: auto`. A
placeholder has an explicit height equal to its last measured height, or an
estimate if it has never been measured.

### 7.3 Window policy

Two `IntersectionObserver`s watch every section with the scroller as root.
The near observer uses `rootMargin: 300% 0px`. The far observer uses
`rootMargin: 600% 0px`. `window-policy.ts` is level-triggered: it records the
current near and far state of every section from observer entries and derives
`mounted = inNear ∪ (mounted ∩ inFar) ∪ pinned`. The gap between the two
margins is hysteresis, so scrolling back and forth across a boundary does not
thrash, and because the derivation uses recorded state rather than edge events,
a jump that replaces the set cannot strand a section that is still inside a
band. `jumpTo(i)` pins `i - 1 .. i + 1` until the observers describe the new
region. A cap of 16 evicts unpinned sections outside the far band, farthest
from the focus first.

Mounting fetches the chapter from the session (cached as processed HTML in an
LRU of 24 entries, so backward scrolling does not reprocess), then sets the
section's innerHTML through React (`dangerouslySetInnerHTML` on a memoized
component). Unmounting first records the measured height on the layout model,
then removes the content. A section is never unmounted while it intersects
the viewport.

### 7.4 Layout model and compensation

`layout-model.ts` holds two heights per spine index. The true height is
measured for sections that hold content and estimated as
`base + chars * pxPerChar` otherwise, where `pxPerChar` starts at a constant
derived from the typography and becomes the ratio of measured pixels to
measured characters. The display height is what the placeholder's `style.height`
gets: the true height within 40 sections of the focus (the section under the
viewport), and a constant 600 px outside that window. Browsers clamp layout at
roughly 17.9 million px (Firefox) or 33.5 million px (Chromium, WebKit) and lose
sub-pixel scroll precision past 8.4 million px. A 1200-chapter book at a large
font would cross those limits at true scale, and compression keeps the surface
near a few hundred thousand pixels. Sections with content always display their
true height. When the focus moves, the model reports which placeholders changed
and the summed delta of those above the viewport, and the reader applies both
in the same frame.

Placeholder heights are written only by the reader, never through React props,
so an estimate update touches a few hundred style attributes and re-renders
nothing. Re-estimation runs only from the section below the viewport downward
and only when `pxPerChar` has moved by more than ten percent, so the scrollbar
does not twitch on every mount.

A single `ResizeObserver` watches every section. Its callback runs after
layout and before paint. For each content section whose height changed, if the
section lies entirely above the viewport top the delta joins a running
adjustment, applied to the scroller once. Image loads, font arrival,
and late reflows flow through this path. Mounts and unmounts are compensated
synchronously in the layout effect that inserts or removes the content, so a
remount of a measured chapter (which produces no resize entry) still keeps the
text still. Images get `width` and `height` attributes from their file headers
at processing time, so layout reserves their boxes before they decode.

A pending anchor (7.5) is resolved in the layout effect that inserts the target
section's content, not in the observer, so a target that is already mounted or
whose height does not change still resolves.

Touch flings add one more rule. While a fling is in progress the browser's
compositor owns the scroll position, and a compensating `scrollBy` from the
page is overridden, so any height change above the viewport during a fling
shows as a jump of that height. The reader therefore never changes a height
above the viewport while the scroller is moving (a scroll event within the
last 150 ms). A chapter that mounts above the viewport mid-fling keeps its
placeholder height with its content aligned to the bottom of the box
(`.chapter-section-deferred`), and estimate-window moves wait as well. An idle
timer (600 ms without scroll events, which outlasts momentum) then applies the
true heights and the window move with their compensation, which is reliable at
rest. A deferred chapter whose box starts above the viewport top shifts its
content by the estimate error when finalized, whether or not the box also ends
above, so the compensation covers that case too.

Only a width change reflows text, so only a width change re-anchors. Mobile
browsers fire `resize` when the address bar collapses mid-scroll and when the
keyboard opens; both change the height alone, and re-anchoring then would
scroll back to the last recorded position.

### 7.5 Restoration and navigation

A `pendingAnchor` is `{ location, viewportY }`. It is set by:

- Initial open (from the URL, else saved progress, else `{spine: 0, offset: 0}`,
  with `viewportY` equal to the top inset).
- Typography or layout settings change (anchor captured synchronously before
  the CSS variables change).
- Window resize (uses the last anchor captured at scroll end, since the layout
  has already changed when the event fires).
- TOC, bookmark, search, internal link, `popstate`, and chapter keys.

Navigation to spine `i`: set `pendingAnchor`, call `jumpTo(i)`, and sync the
mounted set. If the target already has content the anchor resolves at once.
Otherwise it resolves in the layout effect that inserts the content, scrolling
by the difference between the anchored character's rect and the recorded
viewport y. While an anchor is pending, scroll-end capture, URL replacement,
and progress writes are suppressed, so a half-restored view can never
overwrite saved progress. Any wheel, touch, or navigation key input abandons
the pending anchor, so a late resolution never snaps the view back. A 6 s
timeout falls back to the section top.

If `offset` points past the end of the chapter's text (the book changed, or the
sanitizer changed), the resolver clamps to the last text node that has a box.
A trailing spacer of one viewport plus 200 px lets the last line of the book
reach the anchor inset, so restoring at the end of the book does not regress
by a screen on each reopen.

### 7.6 Scroll tracking

One passive `scroll` listener schedules a `requestAnimationFrame` callback
that reads the scroll offset only. It binary searches `tops` to find the current spine
index, publishes the chapter fraction to the status store at most every
250 ms, and resets a 200 ms timer. Nothing in the frame touches the DOM or the
scroll position, because a programmatic scroll during a touch fling ends the
fling on iOS. When the timer fires (scroll end) the reader moves the estimate
window (7.4), computes the visible anchor (5.3), and hands the location to
`store/progress.ts`, which debounces writes to 500 ms. On `visibilitychange` to hidden and on `pagehide` the reader captures the
anchor synchronously (layout is still available) and writes it in the same
task, so the last scroll before closing a tab is not lost. The "← Library"
button awaits the same flush before navigating.

No scroll handler reads layout. Section tops come from the layout model.

### 7.7 Memory bound

At most 16 sections are mounted at a time, and typically 3 to 6 for web-novel
chapter lengths at a 900 px viewport. The processed HTML LRU holds 24
chapters. Blob URLs are reference-counted from LRU entries and revoked when the
last chapter that references an image is evicted, and all are revoked on close.
The worker holds the unzipped book, which is bounded by the book size, and is
terminated when the reader page unmounts. A book switch remounts the reader
page (keyed by book id) so no stale session survives.

## 8. Settings

```ts
interface ReaderSettings {
  fontFamily: string;          // CSS family list, default "Verdana, Geneva, sans-serif"
  fontSize: number;            // px, default 18
  fontWeight: number;          // 300..700, default 400
  lineHeight: number;          // unitless, default 1.65
  letterSpacing: number;       // em, default 0
  wordSpacing: number;         // em, default 0
  paragraphSpacing: number;    // em, default 0.9
  textIndent: number;          // em, default 0
  textAlign: 'left' | 'justify';
  hyphenate: boolean;
  headingScale: number;        // multiplier on heading sizes, default 1
  maxLineChars: number;        // caps paragraph width in ch, 0 means off
  columnWidth: number;         // px, default 720. 0 means full width
  sideMargin: number;          // px, default 24
  verticalPadding: number;     // px, default 64
  chapterSpacing: number;      // px between chapters, default 96
  theme: 'light' | 'dark' | 'sepia' | 'custom';
  customBackground: string; customText: string; accent: string;
  showChapterHeadings: boolean;
  showProgress: boolean;
  keyboardNavigation: boolean;
  readingSpeedWpm: number;     // for time remaining, default 250
  hideScrollbar: boolean;
  imageDim: number;            // 0 to 1, dims images in dark themes
}
```

Settings resolve as `defaults ← global ← per-book`. The panel edits one layer
at a time with a toggle for "apply to this book only": on means edits write to
`book:{id}`, off means edits write to the global layer and the per-book layer
stays. Overridden fields show a marker and a per-field reset, and "Reset this
book" removes the per-book record. Changes write to the settings store
immediately and the store writes to Dexie debounced at 300 ms, flushed on
`visibilitychange` and `pagehide`.
The reading column maps settings to CSS custom properties in one `style`
object, so a change is one React render of the column element and one style
recalculation, with the chapter sections untouched because they are memoized
on their own props.

The background and text color inputs are always visible, and changing either
switches the theme to `custom` in the same write, so a reader never has to
find the Custom swatch first. A row of background presets (paper, cream,
sepia, mint, slate, dusk, charcoal, black) sets a matching text color with the
background. Theme colors transition over 220 ms; layout properties never
transition.

Fonts: the panel lists Verdana, Arial, Helvetica, Inter, system-ui, Georgia,
Times New Roman, and a free-text field for any installed family. A file input
accepts `.ttf`, `.otf`, `.woff`, `.woff2`, stores the file in the `fonts`
table, and registers it with `new FontFace(family, buffer)` at startup and on
import.

## 9. Interface

Library at `/`: grid of cards with cover (or a generated title tile), title,
author, percent read, a progress bar, "Continue" and "Remove" actions, an
import button, and whole-page drag-and-drop with a visible drop state.
Duplicate imports show a notice and open the existing book.

Reading page at `/read/:bookId`: the reading column only. The top bar holds back to
library, book title, chapter title, and buttons for contents, bookmarks,
search, settings, and fullscreen, as icons on narrow screens and icons with
labels on wide ones. Scrolling hides the bar. A mouse movement shows it for
2.5 s, a tap on the text toggles it on touch screens, and it stays while the
pointer rests on it or a panel is open. Panels open as a right-side drawer on
wide screens and as a bottom sheet on phones, animated with transform and
opacity only, and a pointer down outside the panel closes it. A 2 px progress
bar sits at the top edge, and a status strip along the bottom shows chapter
progress, book percent, and time remaining when `showProgress` is on.

Keyboard: `t` contents, `b` add bookmark, `B` bookmarks list, `/` search,
`,` settings, `f` fullscreen, `[` and `]` or the left and right arrow keys for the
previous and next chapter,
`Escape` close panel, `u` return to the position before the last jump.
Space, the up and down arrows, Page Up, Page Down, Home, and End keep their native
behavior.

Return to last position: any jump records the anchor before the jump. A chip
"Back to where you were" appears for 10 s and `u` triggers it.

Missing book: `/read/{id}` for an id not in the library shows an import prompt
that keeps the requested `chapter` and `loc`. After import, if the hash
matches, the reader opens at that location. If it does not match, the page says
so and offers to open the imported book from its start.

## 10. Accounts and sync

Sync is an addition to the local library and never a requirement. The app asks the server for its
configuration once per visit. A static host has no such endpoint, so sync stays off there and the
sign-in client is never downloaded.

### 10.1 Identity

Supabase Auth handles Google sign-in and issues a short-lived access token to the browser.
The Worker verifies the token's signature with the project's public keys, and checks its issuer,
audience, expiry, and role. The user ID comes only from the verified token, so a request cannot act
on behalf of another user.

Libraries are stored in Cloudflare because the Worker already serves the app, and because the
free Supabase plan pauses a project that is rarely used. Nobody can sign in or renew their hourly
session while the project is paused, so sync stops. The stored libraries are not affected, and the
books in each browser can still be read.

### 10.2 Server data

| Store | Contents | Key |
|---|---|---|
| D1 | Library cards and file sizes, progress, bookmarks | `(user_id, book_id)` in every table |
| KV | EPUB files, covers, and reading order | `users/{user}/{kind}/{book}` |

D1 returns the latest write immediately, which matters for a position that changes every few
seconds. A KV read can be up to a minute behind, which is fine for files that never change.

An upload has three steps. The first request sends the card and the file sizes, and reserves
storage. The limits are checked inside the same SQL statement that writes the reservation, so
parallel uploads cannot exceed them together. The cover and the file follow, and each must match
its announced size. The book appears on other devices only after its file has arrived.

Each user is limited to 300 requests a day that add or remove files, which is enough to import about
100 books. The free KV plan allows 1,000 writes a day for the whole site, and the per-user limit
prevents one user from exhausting that quota. Bookmarks are limited to 100 KB for each book, which is
about 500 bookmarks, and to 2 MB for all books of a user.

A removal and an upload of the same book can overlap. The server therefore marks the book as being
removed, deletes its files, and deletes its record last. An upload checks the record again after it
has stored a file, and deletes that file if the book is being removed. Until the record is gone, the
book counts toward the storage limits, and an interrupted removal can be repeated.

Deleting an account marks it as closed before any data is removed. A device that is still signed in
can then no longer upload to it. If the deletion is interrupted, the server finishes it the next
time the app opens on a device that is still signed in.

Two users who upload the same book get two separate copies. Deduplicating files across accounts would
save storage, but it would let a user infer that someone else has the book.

### 10.3 Local data

Each account has its own IndexedDB database, named after the user id. Books imported without an
account are in a separate database, which also holds the settings and fonts of the device. The app
picks the database when it starts, so signing in or out reloads the page. After the first sign-in,
the library offers to move the earlier books into the account.

Signing out deletes the account's database from the browser. The app first sends any pending changes.
If a book, a position, or a bookmark still has not reached the server, the app lists what would be
lost and asks for confirmation before signing out.

### 10.4 Merging

- **Progress:** The newest record wins, on the server and in the browser.
- **Bookmarks:** Opening a book adds the server's bookmarks to the local ones. A bookmark that was
  deleted while offline can come back this way, but none is lost.
- **Books:** The library exchanges books in both directions when it opens. A book is uploaded until
  it has been marked as synced once. After that, a book that is missing on the server was removed on
  another device. It stays in this browser with the label **Only on this device** and is not
  uploaded again.
- **Removals:** A book that is removed while offline is remembered as removed until the server
  confirms it. Otherwise the next exchange would download it again.

### 10.5 Content security

Book files are untrusted input, and the session token is in the browser's storage. The sanitizer
removes scripts from chapters (section 6.3), and `public/_headers` adds a content security policy
that blocks scripts from any other source as defense in depth.

## 11. Testing

Unit (Vitest, jsdom):

- `location.ts`: encode and decode round trips, missing and malformed params.
- `text-anchor.ts`: offset ↔ node mapping on fixtures with nested inline
  elements, empty text nodes, and offsets at node boundaries and past the end.
- `layout-model.ts`: estimates, measurement, prefix sums, compensation deltas
  for sections above, containing, and below the viewport, typography rescale.
- `window-policy.ts`: mount and unmount with hysteresis, `jumpTo`.
- `opf.ts`, `toc.ts`, `container.ts`: a generated EPUB 2 package with an NCX, a
  generated EPUB 3 package with a navigation document, and edge-case snippets.
- `css-filter.ts`: allowlist, selector scoping, dropped at-rules.
- `process-chapter.ts`: scripts removed, internal links rewritten, external
  links marked, images resolved through a fake session.
- `store/*` with fake-indexeddb: import, duplicate detection, progress save and
  load, remove cascades.

End-to-end (Playwright, Chromium). The suites use a generated book of 600 chapters:

- Scroll forward and backward across chapter boundaries. No placeholder may fill the
  viewport, and the number of mounted sections must stay bounded.
- Reload, open a copied URL, and open the bare book URL. Each must return to the same
  first visible line, including at a scene break shorter than the saved snippet.
- Change the font size and family, and resize the window. The first visible line must
  stay the same.
- Navigate from the table of contents, search, bookmarks, and browser history.
- Import the same file twice, remove a book, and open a link to a book that is not in
  the library.

Accounts and sync (Playwright with the Worker running locally). A small server issues real signed
tokens in place of Supabase:

- Move a library into an account, and continue at the same line on a second device.
- Check that a second user, in another browser or in the same one, sees none of it.
- Interrupt an upload and check that it is repeated. Delete an account and check that only its data
  is gone.
