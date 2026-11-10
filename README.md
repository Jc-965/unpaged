# Reader

Reader is a browser-based EPUB reader for long novels and web novels. It
renders a whole book as one continuously scrolling page, remembers the exact
sentence a reader stopped at, and encodes every reading position in the URL.
Books, progress, bookmarks, and settings are stored in the browser's
IndexedDB. Nothing is uploaded anywhere.

The architecture and the reasoning behind it are in [docs/design.md](docs/design.md).

## How it works

Importing a book reads the file, hashes it with SHA-256 to produce a stable
id, and refuses to import the same bytes twice. A Web Worker unzips the EPUB
with fflate and reports the plain-text length of every chapter. The main thread
parses the package document, the table of contents, and the cover, then stores
the card data, the reading order, and the raw file in three IndexedDB tables.

Opening a book loads the stored file into a fresh worker and renders one
`<section>` per spine item. Only the sections near the viewport hold content.
The others are empty placeholders whose heights come from a layout model that
estimates each chapter from its character count and learns the real ratio of
pixels to characters as chapters are measured. Placeholders far from the
viewport are compressed to a constant height so that a book with thousands of
chapters never approaches the browser's layout limits.

Two `IntersectionObserver`s decide which sections mount and unmount, with a
wide margin between the two so scrolling back and forth over a boundary does
not thrash. Chapter markup is parsed as XHTML, sanitized with DOMPurify,
rewritten so that images come from blob URLs and internal links are
intercepted, and cached. Publisher CSS is reduced to an allowlist of
formatting properties and scoped under the chapter body, so the reader's
typography always wins while italics, small caps, centered scene breaks, and
indented verse survive.

When the site is deployed with its API (see Deployment), every import uploads
the book, progress is pushed while reading, and opening the library on
another device pulls the books and positions it does not have yet.

A reading position is a spine index plus a character offset into that
chapter's rendered text, which survives any change of font, size, width, or
window. At the end of every scroll the reader samples the first visible line,
converts it to an offset, and saves it to IndexedDB after a short debounce.
The address stays `/read/{bookId}` while reading; the position is written to
history state and to the sync API when the page hides, the tab closes, or the
reader returns to the library. Opening a book, following a deep link, changing
typography, and resizing the window all restore a position by resolving the
offset against the rendered DOM and scrolling by the exact difference, before
the frame paints.

## Project structure

```
reader/
├── docs/
│   └── design.md               Architecture, data model, and the reasons behind each decision
│
├── e2e/                        Playwright suites: scrolling, restoration, typography, panels, library
├── fixtures/                   EPUB test books (ignored by git, see Testing)
├── functions/api/              The sync API (see docs/deploy.md)
│   ├── [[path]].ts             Pages Functions entry point
│   └── _lib/                   Access JWT verification, KV routes, tests
├── worker/index.ts             Worker entry point: the API plus static assets
├── wrangler.jsonc              Worker configuration, KV binding, Access variables
├── scripts/
│   └── make-fixture.mjs        Generates a synthetic EPUB with hundreds of chapters
│
├── src/
│   ├── epub/                   EPUB parsing and resource access, no DOM rendering
│   │   ├── container.ts        META-INF/container.xml to the package path
│   │   ├── opf.ts              Package document to metadata, manifest, spine, cover
│   │   ├── toc.ts              Navigation document or NCX to a TocEntry tree
│   │   ├── text.ts             Tag stripping and entity handling without a DOM
│   │   ├── hash.ts             SHA-256 book ids, with a fallback for plain http
│   │   ├── book-worker.ts      Web Worker that owns the unzipped book
│   │   ├── worker-source.ts    Main-thread client for the worker
│   │   ├── book-source.ts      Source interface, inline implementation, search
│   │   ├── book-session.ts     Chapter cache, blob URLs, publisher CSS injection
│   │   └── parse-book.ts       Builds the library record for an opened file
│   │
│   ├── content/                Chapter HTML to safe, styled markup
│   │   ├── process-chapter.ts  Parsing, sanitizing, link and image rewriting
│   │   ├── css-filter.ts       Publisher CSS to allowlisted, scoped CSS
│   │   └── image-size.ts       Intrinsic sizes from PNG, JPEG, GIF, WebP headers
│   │
│   ├── location/               Reading positions, independent of React
│   │   ├── location.ts         URL encoding and decoding
│   │   ├── text-anchor.ts      DOM positions to character offsets and back
│   │   └── visible-anchor.ts   The first visible line in the viewport
│   │
│   ├── reader/                 Rendering and virtualization
│   │   ├── layout-model.ts     Heights, estimates, prefix sums, compensation
│   │   ├── window-policy.ts    Which sections hold content
│   │   ├── Reader.tsx          Sections, observers, restoration, URL and progress sync
│   │   ├── ChapterSection.tsx  One spine item
│   │   └── reader-status.ts    Status published to the chrome
│   │
│   ├── store/                  Persistence
│   │   ├── db.ts               Dexie schema
│   │   ├── library.ts          Import, list, remove
│   │   ├── progress.ts         Debounced progress saves
│   │   ├── bookmarks.ts
│   │   └── settings.ts         Global and per-book settings
│   │
│   ├── fonts/fonts.ts          Custom font files through the FontFace API
│   ├── sync/sync.ts            Best-effort mirror of the library to the sync API
│   ├── ui/                     Application chrome
│   │   ├── App.tsx, router.ts  Shell and a History API router
│   │   ├── library/            Library page, import, book cards
│   │   └── reader/             Toolbar, drawer, contents, bookmarks, search, settings
│   ├── index.css               Theme variables and chapter typography
│   └── types.ts                Shared record types
│
├── index.html
├── package.json
├── playwright.config.ts
├── vite.config.ts
└── tsconfig*.json              App, Node tooling, and Pages Functions projects
```

## Requirements

- Node.js 22 or later
- pnpm 10 or later
- A current desktop browser. Chromium, Safari, and Firefox on macOS are the
  targets. The app must run on `localhost` or over HTTPS for the import hash
  to use the browser's native SHA-256; on plain `http://` it falls back to a
  JavaScript implementation.

## Installation

```
pnpm install
```

The Playwright suites also need a browser build:

```
pnpm exec playwright install chromium
```

## Configuration

There is no configuration file. Everything a reader can change is in the
settings drawer, and every setting is stored in IndexedDB. The global layer
applies to every book, and the "Apply to this book only" switch writes to a
per-book layer that overrides it.

| Group | Settings |
|---|---|
| Typography | Font family (Verdana, Arial, Helvetica, Inter, System UI, Georgia, Times New Roman, any installed family, or an imported font file), size, weight, line height, letter spacing, word spacing, paragraph spacing, first-line indent, heading size, alignment, hyphenation |
| Layout | Column width or full width, side margins, vertical padding, chapter spacing, maximum line length |
| Appearance | Light, dark, sepia, or custom theme, background color presets, background and text color, accent color |
| Reading | Progress display, chapter headings, keyboard shortcuts, reading speed for the time estimate, scrollbar visibility, image dimming |

## Running

```
pnpm dev
```

```
  VITE v8.3.6  ready in 224 ms

  ➜  Local:   http://localhost:5173/
```

Open the address, import an EPUB with the button or by dropping the file
anywhere on the library page, and click the cover or "Start reading". The
production build is a static site:

```
pnpm build
pnpm preview
```

## URLs and keyboard shortcuts

| Route | Meaning |
|---|---|
| `/` | The library |
| `/read/{bookId}` | Resume the book at its saved position (the address shown while reading) |
| `/read/{bookId}?chapter=N&loc=M` | Open spine item N at character offset M |
| `/read/{bookId}?chapter=N&frag=id` | Open spine item N at the element with that id |

The address does not change while reading. A link with a position is honoured
when opened and then replaced with the bare form. Opening such a link in a
browser that does not have the book shows an import prompt and resumes the
requested position once the same file is imported.

| Key | Action |
|---|---|
| `t` | Contents |
| `B` | Bookmarks |
| `b` | Add or remove a bookmark at the current position |
| `/` | Search |
| `,` | Settings |
| `f` | Fullscreen |
| `[` and `]`, or `←` and `→` | Previous and next chapter |
| `u` | Return to the position before the last jump |
| `Escape` | Close the drawer |

The browser's own keys (space, arrows, Page Up and Down, Home, End) are left
alone.

## Testing

Unit tests run in jsdom with an in-memory IndexedDB and use the two real EPUB
fixtures in `fixtures/` when present:

```
pnpm test
```

```
 Test Files  19 passed (19)
      Tests  131 passed (131)
```

They cover EPUB parsing against both real fixtures and synthetic packages,
URL encoding, offset mapping on nested markup, the layout model and window
policy, the CSS filter, chapter sanitizing and rewriting, image header
parsing, settings layering, progress debouncing, library import and removal,
and the pure logic behind each panel.

The end-to-end suites build the app, serve it, and drive Chromium through the
import, scrolling, restoration, typography, panel, and library flows. They
need the synthetic fixture, which is generated rather than committed:

```
pnpm fixture:generate
pnpm test:e2e
```

```
  24 passed (1.6m)
```

The suites assert that no placeholder ever fills the viewport while scrolling
forward or backward, that the mounted section count stays bounded and the
document height stays far below engine limits over a long read, that a reload,
a copied URL, a bare book URL, a deep link into an unloaded chapter, a font
change, and a window resize all return to the same first visible line, that
Back returns to the position before a jump, that the table of contents,
search, and bookmarks navigate correctly, that background presets apply and
persist, that progress shows on the library card and "Continue reading"
resumes the same line, that importing the same file again adds no second
copy, and that a deep link opened in a browser without the book resumes once
the file is imported.

`fixtures/*.epub` is ignored by git. The unit tests that read
`authors-pov.epub` and `circle-of-inevitability.epub` are skipped when those
files are absent.

## Development

```
pnpm typecheck      # tsc -b over the app, the config, and the e2e suites
pnpm test:watch     # Vitest in watch mode
pnpm fixture:generate 2000   # a 2000-chapter fixture for stress testing
```

The rules that keep the modules honest: `src/epub/` and `src/location/` never
import React, `layout-model.ts` and `window-policy.ts` are pure and unit
tested, only `Reader.tsx` scrolls the window, and only `store/progress.ts`
writes the progress table.

## Deployment

`pnpm build` writes a static site to `dist/`. On its own it is a local-only
reader: any static host that serves `index.html` for `/read/*` paths and uses
HTTPS will do.

For a private site that syncs books, progress, and bookmarks between a phone
and a Mac (reading settings stay per device, since a phone and a Mac want
different sizes), the repository also contains a small sync API that stores
everything in Workers KV behind Cloudflare Access. `worker/index.ts` and `wrangler.jsonc`
deploy it as a Cloudflare Worker with the built app as static assets, and
`functions/api/` exposes the same API as Pages Functions for a Pages project.
[docs/deploy.md](docs/deploy.md) describes the live deployment. When the API
is present the library header reads "synced as you@example.com"; otherwise it
reads "stored in this browser only".

Safari deletes script-writable storage for sites not visited in seven days of
Safari use. With sync enabled the books are re-downloaded on demand, and a
site added to the iPhone home screen is exempt from the rule.

## Code style

TypeScript strict mode with `noUncheckedIndexedAccess`. Comments state a
contract or an invariant and never narrate the code. Prose in docs and
comments avoids em dashes and semicolons.

## License

Personal project, no license granted.
