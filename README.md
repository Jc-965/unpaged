<div align="center">

<img src="public/favicon.svg" alt="" width="64">

# Unpaged

**A continuous-scroll EPUB reader for novels and web serials, with precise reading-position restoration and customizable typography.**

**[Open Unpaged](https://unpaged.vercel.app)** · [Getting started](#getting-started) · [Using Unpaged](#using-unpaged) · [How it works](#how-it-works) · [Design](docs/design.md) · [Deployment](docs/deploy.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reading-dark.webp">
  <img src="docs/images/reading-light.webp" alt="The first page of Moby Dick in Unpaged, with the toolbar at the top and reading progress at the bottom." width="900">
</picture>

</div>

Unpaged lets you read an entire book in one continuous scrolling view. Chapter virtualization
renders only the content near your viewport, keeping rendering costs manageable even in very long
books. [Open Unpaged](https://unpaged.vercel.app) and choose **Try a sample book** to explore the
reading experience without importing an EPUB.

No account is required. Books, reading progress, and bookmarks are stored locally in your browser
by default. Google sign-in, which synchronizes a library across devices, is optional. It is not yet
available on the public site at [unpaged.vercel.app](https://unpaged.vercel.app), but you can enable
it in [your own deployment](docs/deploy.md).

## Features

- **Precise reading-position restoration:** Resume at the same passage after reopening a book,
  resizing the window, or changing typography.
- **Library:** Import EPUB files through a file picker or drag and drop, and track your progress in
  each book.
- **Navigation:** Filter the table of contents, search the full text, and save bookmarks. Return to
  your previous reading position after navigating to another chapter or search result.
- **Typography and themes:** Customize fonts, spacing, column width, and themes globally or for
  individual books. You can also import your own font files.
- **Optional sync:** In deployments with accounts enabled, sign in with Google to synchronize your
  library, reading progress, and bookmarks across devices. Each account has a separate library that
  other users cannot access.

**Library**

<img src="docs/images/library.webp" alt="The library of a signed-in user, with four book covers, their progress, and buttons to start or continue reading." width="100%">

**Settings**

<img src="docs/images/settings.webp" alt="The settings panel open beside a book in the sepia theme." width="100%">

**On a phone**

<table>
<tr>
<td width="33%"><img src="docs/images/phone-library.webp" alt="The library on a phone."></td>
<td width="33%"><img src="docs/images/phone-reading.webp" alt="Chapter 1 of Moby Dick on a phone."></td>
<td width="33%"><img src="docs/images/phone-contents.webp" alt="The table of contents on a phone."></td>
</tr>
<tr>
<td align="center"><b>Library</b></td>
<td align="center"><b>Reading</b></td>
<td align="center"><b>Contents</b></td>
</tr>
</table>

## Getting started

You need [Node.js](https://nodejs.org) 22.13 or later, [pnpm](https://pnpm.io) 10 or later, and a
current version of Chrome, Safari, or Firefox.

```
git clone https://github.com/Jc-965/unpaged.git
cd unpaged
pnpm install
pnpm dev
```

Open http://localhost:5173 and import an EPUB. [Project Gutenberg](https://www.gutenberg.org)
offers free EPUBs, including the books in these screenshots.

To create a production build, run `pnpm build`. You can serve the `dist/` folder from any static
host that supports HTTPS and returns `index.html` for `/read/*` routes. Accounts and sync require
the Cloudflare Worker described in [docs/deploy.md](docs/deploy.md).

## Using Unpaged

### Keyboard shortcuts

| Key | Action |
|---|---|
| `t` | Open the table of contents |
| `/` | Search the book |
| `b` | Add or remove a bookmark |
| `B` | Open the bookmarks |
| `[` and `]`, or `←` and `→` | Go to the previous or next chapter |
| `u` | Return to your position before the last jump |
| `,` | Open the settings |
| `f` | Toggle fullscreen |
| `Esc` | Close the open panel |

Space, Page Up, Page Down, and the up and down arrow keys keep their standard scrolling behavior.

### Settings

Settings apply to every book by default. Turn on **Apply to this book only** to customize one book
without affecting the others. Settings are stored per device and are not synchronized.

| Group | Options |
|---|---|
| Typography | Font, size, weight, line height, letter, word, and paragraph spacing, first-line indent, heading size, alignment, and hyphenation |
| Layout | Column width, margins, padding, space between chapters, and maximum line length |
| Appearance | Light, dark, sepia, or custom colors, background presets, and accent color |
| Reading | Progress display, chapter headings, keyboard shortcuts, reading speed for the time estimate, scrollbar, and image dimming |

### Links

| URL | Opens |
|---|---|
| `/` | The library |
| `/read/{bookId}` | A book at your saved position |
| `/read/{bookId}?chapter=N&loc=M` | Section N, at character M |
| `/read/{bookId}?chapter=N&frag=id` | Section N, at the element with that ID |

Book IDs are derived from the file contents, so a link works in any browser that has the same EPUB.
If the book isn't in the library yet, Unpaged prompts for the file and then opens the linked
position.

### Where your data is stored

| | Without an account | Signed in |
|---|---|---|
| Books, progress, and bookmarks | In this browser | In this browser and on the server |
| Settings and imported fonts | In this browser | In this browser |
| After clearing site data | Your library is deleted | Your synced library is restored when you sign in |

Safari may delete a site's data after seven days of Safari use without a visit to that site. Sites
added to the iPhone home screen are exempt.

## How it works

```mermaid
flowchart LR
    F[EPUB file] --> H[SHA-256 book ID]
    F --> W[Web Worker unzips the book]
    W --> P[Parse metadata, reading order, and contents]
    H --> I[(IndexedDB)]
    P --> I
    I --> C[Sanitize and style nearby chapters]
    C --> S[Continuous scroll view]
    S -- reading position --> I
```

**Importing.** Each EPUB is identified by a SHA-256 content hash, providing a stable book ID and
preventing duplicate imports. A Web Worker unzips the file and measures the text length of each
chapter.

**Chapter virtualization.** The reader virtualizes chapters around the viewport. Unrendered chapters
are represented by height-estimated placeholders, preserving the continuous scroll layout. When a
rendered chapter's measured height differs from its estimate, scroll-position compensation preserves
the reader's visible position.

**Position restoration.** Reading positions are stored as chapter indices and character offsets
rather than pixel coordinates, allowing the reader to restore the same text position across
typography and viewport changes.

**Sanitizing and styling.** Chapter HTML is sanitized with
[DOMPurify](https://github.com/cure53/DOMPurify), which removes scripts. Publisher styles are
selectively preserved where they convey meaning, such as emphasis and scene breaks, while
reader-defined typography and colors take precedence.

### Accounts and sync

```mermaid
flowchart LR
    M[Phone] --> W[Cloudflare Worker]
    L[Computer] --> W
    M -. Google sign-in .-> A[Supabase Auth]
    L -. Google sign-in .-> A
    W -- verifies the token --> A
    W --> K[(KV: book files)]
    W --> D[(D1: book metadata, progress, bookmarks)]
```

Supabase Auth handles authentication and issues a signed access token, which the Cloudflare Worker
verifies on each authenticated request. The user ID comes from the verified token, and every read or
write is scoped to that user. The app is local-first: it always reads from and writes to the local
library, so you can keep reading offline and changes sync when the connection returns.

[docs/design.md](docs/design.md) explains these decisions in detail.

## Project structure

```
unpaged/
├── src/
│   ├── epub/        EPUB parsing, the Web Worker, and search
│   ├── content/     Chapter sanitizing, publisher CSS, and image sizes
│   ├── location/    Reading positions and deep links
│   ├── reader/      Scrolling, chapter virtualization, and layout estimates
│   ├── store/       IndexedDB tables for books, progress, bookmarks, and settings
│   ├── sync/        Sign-in and the client for the sync API
│   ├── fonts/       Imported font files
│   └── ui/          Library, account menu, toolbar, and panels
├── functions/api/   Sync API: token verification, routes, and storage
├── worker/          Worker entry point that serves the app and the API
├── e2e/             Browser tests for reading
├── e2e-sync/        Browser tests for accounts and sync
├── scripts/         Test book and icon generators, and the local sync server
└── docs/            Design and deployment guides
```

## Testing

```
pnpm typecheck
pnpm test
```

The unit tests use small EPUBs generated in memory. They cover EPUB parsing, chapter sanitizing,
reading positions, height estimates, storage, and the sync API. The API tests run the actual SQL
queries against an in-memory SQLite database.

The browser tests require Chromium and a generated 600-chapter book:

```
pnpm exec playwright install chromium
pnpm fixture:generate
pnpm test:e2e
pnpm test:sync
```

`test:e2e` verifies that placeholders never fill the viewport while scrolling and that reloads,
links, font changes, and window resizes restore the same line. `test:sync` runs the Worker locally
with two users on separate simulated devices. The tests verify cross-device synchronization and
account-level data isolation. To run them in WebKit, the engine behind Safari, install it with
`pnpm exec playwright install webkit` and run `SYNC_BROWSER=webkit pnpm test:sync`. GitHub Actions
runs all of these tests on every push to `main` and on pull requests.

To try accounts locally without a Supabase project, run `pnpm dev:sync` and open
http://localhost:8788.

## Built with

React, TypeScript, Vite, Tailwind CSS, Dexie, fflate, DOMPurify, Supabase Auth, and Cloudflare
Workers. The tests use Vitest and Playwright.

## License

Unpaged is available under the [MIT License](LICENSE). The text of the sample book, *The Time
Machine*, is in the public domain.
