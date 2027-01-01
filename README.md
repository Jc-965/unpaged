<div align="center">

<img src="public/favicon.svg" alt="" width="64">

# Unpaged

**Read long novels and web serials as one continuous page, and return to the exact sentence where you stopped.**

**[Open Unpaged](https://unpaged.vercel.app)** · [Getting started](#getting-started) · [Using Unpaged](#using-unpaged) · [How it works](#how-it-works) · [Design](docs/design.md) · [Deployment](docs/deploy.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reading-dark.webp">
  <img src="docs/images/reading-light.webp" alt="The first page of Moby Dick in Unpaged, with the toolbar at the top and reading progress at the bottom." width="900">
</picture>

</div>

Unpaged is a browser-based EPUB reader for novels and long web serials. There are no pages to
turn. You scroll from the first chapter to the last, and only the chapters near you are loaded,
so a book with a thousand chapters scrolls as smoothly as a short one. To see how it feels,
[open Unpaged](https://unpaged.vercel.app) and choose **Try a sample book**.

You can use it without an account. Your books and progress then stay in your browser. If you sign
in, the same library is available on all your devices. Sign-in is not available at
[unpaged.vercel.app](https://unpaged.vercel.app) yet, but you can set it up in
[your own deployment](docs/deploy.md).

## Features

- **Exact position:** Unpaged saves the sentence at the top of the screen. It returns to that
  sentence after a reload, a window resize, or a change of font or text size.
- **Library:** Import EPUB files with a button or by dropping them on the page. Each card shows
  your progress and a button to continue.
- **Navigation:** Filter the table of contents, search the whole book, and save bookmarks. After
  a jump, you can go back to where you were.
- **Typography and themes:** Choose the font, size, spacing, column width, and colors for every
  book or for one book only. You can also import a font file.
- **Sync:** Sign in with Google to share books, progress, and bookmarks between your devices.
  Each account has its own private library.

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
has free ones, including the books in these screenshots.

To create a production build, run `pnpm build`. Any static host can serve the `dist/` folder if it
uses HTTPS and returns `index.html` for `/read/*` addresses. Accounts and sync need the Worker,
which [docs/deploy.md](docs/deploy.md) explains how to set up.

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
| `f` | Turn fullscreen on or off |
| `Esc` | Close the open panel |

Space, Page Up, Page Down, and the up and down arrows scroll as they do on any page.

### Settings

Settings apply to every book. Turn on **Apply to this book only** to change one book without
affecting the others. Settings stay on each device, even when you are signed in.

| Group | What you can change |
|---|---|
| Typography | Font, size, weight, line height, letter, word, and paragraph spacing, first-line indent, heading size, alignment, and hyphenation |
| Layout | Column width, margins, padding, space between chapters, and maximum line length |
| Appearance | Light, dark, sepia, or custom colors, background presets, and accent color |
| Reading | Progress display, chapter headings, keyboard shortcuts, reading speed for the time estimate, scrollbar, and image dimming |

### Links

| Address | What it opens |
|---|---|
| `/` | The library |
| `/read/{bookId}` | A book at your saved position |
| `/read/{bookId}?chapter=N&loc=M` | Section N, at character M |
| `/read/{bookId}?chapter=N&frag=id` | Section N, at the element with that id |

The book id comes from the file's contents, so a link works in any browser that has the same
file. If the book isn't in the library yet, Unpaged asks for the file and then opens the linked
position.

### Where your data is stored

| | Without an account | Signed in |
|---|---|---|
| Books, progress, bookmarks | In this browser | In this browser and on the server |
| Settings and imported fonts | In this browser | In this browser |
| Clearing the site's data | Deletes your library | Your library downloads again after you sign in |

Safari may delete a site's data after seven days of Safari use without a visit. Sites added to
the iPhone home screen are exempt.

## How it works

```mermaid
flowchart LR
    F[EPUB file] --> H[SHA-256 book id]
    F --> W[Web Worker unzips the book]
    W --> P[Parse metadata, reading order, and contents]
    H --> I[(IndexedDB)]
    P --> I
    I --> C[Sanitize and style nearby chapters]
    C --> S[One scrolling page]
    S -- position --> I
```

**Importing.** Unpaged hashes the file to create a stable id, which also prevents duplicate
imports. A Web Worker unzips the file and measures the text length of each chapter.

**Scrolling.** Every chapter has a section on the page, but only the sections near the screen
contain text. The rest are empty boxes with an estimated height. When a chapter loads and its
real height is different, Unpaged adjusts the scroll position by the difference, so the text on
the screen doesn't move.

**Remembering your place.** A position is a chapter number and a character offset in that
chapter's text. The offset doesn't depend on the font or the window size, so Unpaged can find the
same sentence in any layout.

**Displaying chapters safely.** Chapter HTML is sanitized with
[DOMPurify](https://github.com/cure53/DOMPurify), which removes scripts. Of the publisher's
CSS, Unpaged keeps formatting that carries meaning, such as italics and centered scene breaks.
Your own font and color settings always take priority.

### Accounts and sync

```mermaid
flowchart LR
    M[Phone] --> W[Cloudflare Worker]
    L[Computer] --> W
    M -. Google sign-in .-> A[Supabase Auth]
    L -. Google sign-in .-> A
    W -- verifies the token --> A
    W --> K[(KV: book files)]
    W --> D[(D1: cards, progress, bookmarks)]
```

Supabase handles the sign-in and gives the browser a signed token. The Worker verifies that token
on every request and only reads or writes data that belongs to its user. The app always reads and
writes your local library first, so it keeps working when you are offline and syncs afterwards.

[docs/design.md](docs/design.md) explains these decisions in detail.

## Project structure

```
unpaged/
├── src/
│   ├── epub/        EPUB parsing, the Web Worker, and search
│   ├── content/     Chapter sanitizing, publisher CSS, and image sizes
│   ├── location/    Reading positions and links
│   ├── reader/      The scrolling page and its height estimates
│   ├── store/       IndexedDB tables for books, progress, bookmarks, and settings
│   ├── sync/        Sign-in and the client for the sync API
│   ├── fonts/       Imported font files
│   └── ui/          Library, account menu, toolbar, and panels
├── functions/api/   Sync API: token check, routes, and storage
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

The unit tests use small books that are generated in memory. They cover EPUB parsing, chapter
sanitizing, reading positions, height estimates, storage, and the sync API. The API tests run the
real SQL against an in-memory SQLite database.

The browser tests need Chromium and a generated book with 600 chapters:

```
pnpm exec playwright install chromium
pnpm fixture:generate
pnpm test:e2e
pnpm test:sync
```

`test:e2e` checks that no empty chapter fills the screen while scrolling, and that reloads, links,
font changes, and window resizes return to the same line. `test:sync` runs the Worker locally and
signs in two users on separate devices. It checks that a library follows its owner and that nobody
else can read it. To run it in WebKit, the engine behind Safari, install that browser with
`pnpm exec playwright install webkit` and run `SYNC_BROWSER=webkit pnpm test:sync`. GitHub Actions
runs all of these tests after every push.

To try accounts yourself without a Supabase project, run `pnpm dev:sync` and open
http://localhost:8788.

## Built with

React, TypeScript, Vite, Tailwind CSS, Dexie, fflate, DOMPurify, Supabase Auth, and Cloudflare
Workers. The tests use Vitest and Playwright.

## License

Unpaged is available under the [MIT License](LICENSE). The text of the sample book, *The Time
Machine*, is in the public domain.
