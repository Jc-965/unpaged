# Deploying a private, synced copy

This guide publishes the reader as a website that only one person can open,
on a phone and a Mac, with books and reading progress kept in sync between
them. It uses a private GitHub repository for the code and Cloudflare for
hosting, login, and storage. Everything below fits inside the free tiers.

## 1. How the pieces fit

```
Phone or Mac browser
        │  https://reader-xxx.pages.dev
        ▼
Cloudflare Access          Asks for your email, sends a one-time code,
        │                  refuses everyone else. Sets a signed cookie.
        ▼
Cloudflare Pages           Serves the built app (dist/).
        │  /api/*
        ▼
Pages Functions            functions/api/[[path]].ts. Verifies the Access
        │                  cookie's signature, then reads and writes KV.
        ▼
Workers KV                 One namespace, bound as BOOKS. Holds each EPUB,
                           its metadata and cover, progress, bookmarks,
                           and settings.
```

The app works without the API (it then says "stored in this browser only").
When the API answers, imports upload the book, every save of progress is
pushed at most once every 30 seconds and immediately when the page hides, and
opening the library pulls books and progress from the other device. A book
imported on the Mac appears on the phone and downloads when first opened.

## 2. The private GitHub repository

The code is at https://github.com/Jc-965/reader, visibility private. Only the
code is there: the EPUB files in `fixtures/` and everything stored in the
browser stay off GitHub. To push later changes:

```
git add -A
git commit -m "Describe the change"
git push
```

## 3. Create the Cloudflare Pages project

1. Sign up or sign in at https://dash.cloudflare.com. No domain is needed.
2. Go to Workers & Pages, then Create, then Pages, then Connect to Git.
3. Authorise the Cloudflare GitHub app for the `reader` repository and pick it.
4. Build settings:

   | Field | Value |
   |---|---|
   | Framework preset | None |
   | Build command | `pnpm build` |
   | Build output directory | `dist` |
   | Environment variable `NODE_VERSION` | `22` |

5. Save and Deploy. The first build takes about a minute and ends with a URL
   like `https://reader-abc.pages.dev`. The site is public at this moment and
   has no sync yet. The next two sections fix both.

## 4. Lock the site to your email with Cloudflare Access

1. In the Pages project, open Settings, then General, and find
   "Access policy". Click Enable. Cloudflare creates a Zero Trust
   organisation on the free plan if you have none, and an Access application
   that covers `*.reader-abc.pages.dev` and `reader-abc.pages.dev`.
2. Click Manage policies (or open Zero Trust, then Access, then
   Applications, and find the application named after the project).
3. Edit the policy so that the Include rule is "Emails" with your address,
   and remove any broader rule. Save.
4. On the application's Overview tab copy the "Application Audience (AUD)
   Tag". Also note your team domain: it is the first part of
   `https://<team>.cloudflareaccess.com`, shown under Zero Trust, Settings,
   Custom Pages.

Opening the site now shows a Cloudflare login page. Enter your email, type
the code it sends, and the reader loads. The cookie lasts 24 hours by default;
the session duration can be raised to 1 month in the application settings so
the phone rarely asks again.

## 5. Create the storage and connect it

1. Workers & Pages, then KV, then Create a namespace. Name it `reader-books`.
2. In the Pages project, Settings, then Bindings, add a KV namespace binding
   with variable name `BOOKS` pointing at `reader-books`. Add it for
   Production (and Preview if you use preview deployments).
3. Still under Settings, add these environment variables for Production:

   | Variable | Value |
   |---|---|
   | `ACCESS_TEAM_DOMAIN` | the `<team>` part of `https://<team>.cloudflareaccess.com` |
   | `ACCESS_AUD` | the Application Audience tag copied above |
   | `ALLOWED_EMAIL` | your email address |

4. Deployments, then Retry deployment (or push any commit) so the new
   bindings take effect.

The API refuses every request until `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are
set, and it checks the signature of the Access cookie on every call, so even a
misconfigured Access policy cannot expose your books.

## 6. Check it

Open the site on the Mac. The library header should read "synced as
you@example.com". Import a book and read a few pages. Open the same address
on the phone, sign in with the emailed code, and the book card appears with
the same progress. Tap "Continue reading", wait for the one-time download, and
the same line is on screen. On the phone, use Share, then Add to Home Screen,
to get a standalone app icon.

## 7. Limits and costs

| Resource | Free allowance | What it means here |
|---|---|---|
| KV storage | 1 GB | roughly 150 novels of 6 MB |
| KV value size | 25 MB | a book above this stays on the device that imported it, with a notice |
| KV writes | 1,000 per day | progress is pushed at most twice a minute while reading |
| KV reads | 100,000 per day | far beyond personal use |
| Pages Functions | 100,000 requests per day | far beyond personal use |
| Access | 50 users | one is used |

If the library outgrows KV, the file routes in `functions/api/_lib/router.ts`
can move the `file:` and `cover:` keys to an R2 bucket without changing the
client.

## 8. Deploying from the Mac instead of from GitHub

The Git integration is the simplest path. For a one-off deployment from the
command line, log in once and run the deploy script:

```
pnpm cf:login
pnpm deploy
```

Bindings and variables live in the Pages project settings. The repository
deliberately has no `wrangler.toml`: with one present, Cloudflare takes
bindings from the file and makes the dashboard fields read-only.

## 9. Running the API locally

```
pnpm cf:dev
```

This builds the app and serves it with the Functions at
http://localhost:8788 against a local KV emulation, with `DEV_BYPASS=true`
so no Access login is needed. The ordinary `pnpm dev` server has no API and
runs in local-only mode.
