# Deploying a private, synced copy

This guide describes how the reader is published as a website that only one
person can open, on a phone and a Mac, with books and reading progress kept
in sync between them. The code is in a private GitHub repository and the site
runs on Cloudflare as a Worker with static assets, behind Cloudflare Access,
with Workers KV as storage. Everything fits inside the free tiers.

## 1. How the pieces fit

```
Phone or Mac browser
        │  https://reader.example.workers.dev
        ▼
Cloudflare Access          Asks who you are, refuses everyone else,
        │                  and sets a signed cookie for the session.
        ▼
Cloudflare Worker          wrangler.jsonc: worker/index.ts plus dist/ as
        │                  static assets. Built and deployed from GitHub
        │                  on every push to main (Workers Builds).
        ├─ /api/*          functions/api/_lib/router.ts verifies the Access
        │                  cookie's signature, then reads and writes storage.
        └─ everything else dist/, with index.html for /read/* paths.
        │
        ├─ Workers KV      Namespace reader-books, bound as BOOKS. Holds each
        │                  EPUB, its metadata, and its cover.
        └─ D1              Database reader, bound as DB. Holds reading
                           progress and bookmarks. Reading settings stay
                           per device and are never uploaded.
```

The app works without the API (it then says "stored in this browser only").
When the API answers, imports upload the book, progress is pushed as soon as
the chapter changes, otherwise at most every 20 seconds, and immediately when
the page hides or the reader returns to the library. Opening the library, or
bringing a tab back to the foreground, pulls progress made elsewhere; a reader
left open on one device offers to continue where the other device stopped. A
book imported on the Mac appears on the phone and downloads when first opened.

Progress sits in D1 rather than KV on purpose: KV reads can lag a write by up
to a minute, D1 reads see the latest write at once.

## 2. The private GitHub repository

The code is at https://github.com/Jc-965/reader, visibility private. Only the
code is there: the EPUB files in `fixtures/` and everything stored in the
browser stay off GitHub. Every push to `main` builds and deploys the Worker.

```
git add -A
git commit -m "Describe the change"
git push
```

## 3. The Worker

Workers & Pages, then `reader`. The Settings tab holds the Git connection:

| Field | Value |
|---|---|
| Git repository | `Jc-965/reader`, production branch `main` |
| Build command | `pnpm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

`wrangler.jsonc` in the repository is the source of truth for the Worker:
the entry file, the assets directory, the KV binding, and the three Access
variables. The dashboard shows bindings and variables as read-only for a
Worker deployed this way, so edit the file and push.

## 4. Cloudflare Access

The Worker's Access tab shows "Worker Access: All traffic" with "Require
login on every URL: production and previews". The linked Access application
is managed under Zero Trust, Access controls, Applications. Its policy must
include only you. The reliable rule is Include, Emails, your address. The
automatic "Cloudflare account members" rule also resolves to you alone as
long as nobody else is invited to the Cloudflare account.

The Access tab also shows the two values the API checks on every request:

| Value | Where it goes |
|---|---|
| AUD tag | `ACCESS_AUD` in `wrangler.jsonc` |
| JWKS address `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` | the `<team>` part is `ACCESS_TEAM_DOMAIN` |

`ALLOWED_EMAIL` is the address the policy allows. The API refuses every
request until the first two are set, and it verifies the Access cookie's
signature against the team's published keys, so even a loosened Access
policy cannot expose the library to anyone the Worker does not recognise.

Access sessions last 24 hours by default. The application's settings allow
up to one month, which keeps the phone from asking for a code every day.

## 5. Storage

Workers & Pages, then KV: the namespace `reader-books` is bound as `BOOKS`.
Workers & Pages, then D1: the database `reader` is bound as `DB`. Both
bindings are in `wrangler.jsonc`. The Worker creates its two tables
(`progress`, `bookmarks`) on first use, so no migration step exists.

## 6. Check it

Open the site on the Mac and sign in. The library header should read "synced
as you@example.com". Import a book and read a few pages. Open the same
address on the phone, sign in, and the book card appears with the same
progress. Tap "Continue reading", wait for the one-time download, and the
same line is on screen. On the phone, use Share, then Add to Home Screen, to
get a standalone app icon.

## 7. Limits and costs

| Resource | Free allowance | What it means here |
|---|---|---|
| KV storage | 1 GB | roughly 150 novels of 6 MB |
| KV value size | 25 MB | a book above this stays on the device that imported it, with a notice |
| KV writes | 1,000 per day | only imports and removals write to KV |
| KV reads | 100,000 per day | far beyond personal use |
| D1 rows written | 100,000 per day | progress pushes, at most three a minute while reading |
| D1 rows read | 5 million per day | far beyond personal use |
| Worker requests | 100,000 per day | far beyond personal use |
| Access | 50 users | one is used |

If the library outgrows KV, the file routes in `functions/api/_lib/router.ts`
can move the `file:` and `cover:` keys to an R2 bucket without changing the
client. Without a `DB` binding the API falls back to keeping progress in KV.

## 8. Deploying from the Mac instead of from GitHub

```
pnpm cf:login
pnpm deploy
```

`pnpm deploy` builds and runs `wrangler deploy` with the same configuration
file, so the result is identical to a Git build.

## 9. Running the Worker locally

```
pnpm cf:dev
```

This builds the app and serves it with the Worker at http://localhost:8788
against a local KV emulation, with `DEV_BYPASS=true` so no Access login is
needed. The ordinary `pnpm dev` server has no API and runs in local-only
mode.

## 10. Cloudflare Pages

`functions/api/[[path]].ts` makes the same API available as Pages Functions,
for anyone who prefers a Pages project. The Worker is what this deployment
uses.
