# Deploying Unpaged with accounts

Unpaged works on its own as a static site. This guide sets up the optional sync API, which lets
users sign in with Google and synchronize their books, progress, and bookmarks across devices.

The setup uses the following services, all of which offer a free plan:

| Service | Purpose |
|---|---|
| Cloudflare Workers | Serves the app and the sync API |
| Cloudflare KV and D1 | KV stores book files. D1 stores book metadata, progress, and bookmarks |
| Supabase Auth | Handles Google sign-in and stores user accounts |

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Supabase Auth
    participant W as Worker
    participant D as KV and D1
    B->>S: Sign in with Google
    S-->>B: Signed access token
    B->>W: Request with the token
    W->>S: Load the public signing keys (cached)
    W->>W: Verify the token and read the user ID
    W->>D: Read or write that user's data only
    D-->>B: Books, progress, bookmarks
```

## 1. Create the storage

Fork or clone this repository. From the project folder, sign in to Cloudflare and create the KV
namespace and the D1 database:

```
pnpm install
pnpm cf:login
pnpm wrangler kv namespace create unpaged-books
pnpm wrangler d1 create unpaged
```

Each `create` command prints an ID. Add both IDs to `wrangler.jsonc`, and keep the binding names
`BOOKS` and `DB`. The Worker creates its database tables on first use.

## 2. Deploy the Worker

```
pnpm run deploy
```

The app is now available at `https://unpaged.<your-subdomain>.workers.dev`. Until sign-in is
configured, it stores books in the browser and shows **Sync unavailable**.

## 3. Set up Google sign-in

1. Create a [Supabase](https://supabase.com) project.
2. In the Supabase dashboard, open **Authentication > URL Configuration**. Set the **Site URL**
   to your app's address and add the same address, ending with `/`, to the **Redirect URLs**.
3. In the [Google Auth Platform](https://console.cloud.google.com/auth/overview), enter the app
   name and a support email, and choose **External** as the audience.
4. Under **Clients**, create an OAuth client of the type **Web application**. Add your app's
   address to the authorized JavaScript origins, and
   `https://<project-id>.supabase.co/auth/v1/callback` to the authorized redirect URIs.
5. In Supabase, open **Authentication > Sign In / Providers > Google**, turn it on, and enter the
   client ID and client secret from Google.
6. Publish the app under **Audience** in the Google Auth Platform. Before that, only the test
   users you list there can sign in.

The Worker verifies tokens with the project's public keys. If your project still uses the older
JWT secret, open **Settings > JWT Keys** in Supabase and switch to an asymmetric signing key.

## 4. Configure the Worker

In the Worker's **Settings**, add these under **Variables and Secrets**:

| Name | Value | Type |
|---|---|---|
| `SUPABASE_URL` | `https://<project-id>.supabase.co` | Text |
| `SUPABASE_PUBLISHABLE_KEY` | The publishable key, which starts with `sb_publishable_` | Text |
| `SUPABASE_SECRET_KEY` | A secret key, which starts with `sb_secret_`. Used only to delete accounts | Secret |
| `CONTACT_EMAIL` | The address shown in the privacy policy and the terms | Text |
| `USER_STORAGE_MB` | Storage limit per user, in megabytes. Defaults to 200 | Text, optional |
| `TOTAL_STORAGE_MB` | Total storage limit for all users, in megabytes. Defaults to 900 | Text, optional |

Sync stays off until the first four are set. The `keep_vars` option in `wrangler.jsonc` preserves
these values between deployments, so they don't need to be in the repository.

If your Supabase project uses its own domain, add that domain to `connect-src` in
`public/_headers`.

## 5. Verify the deployment

1. Open the app and choose **Sign in**. After you return from Google, the library shows **Synced
   as** followed by your email address.
2. Import a book and read a few pages.
3. Sign in on a second device. The book appears with the same progress and downloads when you
   open it.
4. Sign in with a different Google account. Its library is empty.

## Before you invite other users

Your deployment will store other people's email addresses and books, so review these points first:

- **Policies:** The app includes a privacy policy and terms in `src/ui/LegalPage.tsx`. They
  describe what the code stores, but they are a starting point and not legal advice. Adapt them to
  your situation.
- **Copyright:** People can upload books that they don't have the right to share. Nobody else can
  open them, but you should respond to copyright reports. In the United States, the safe harbor for
  hosting providers requires a [registered agent](https://www.copyright.gov/dmca-directory/).
- **Limits:** Choose storage limits that fit your plan. When the total is reached, new books stay
  on the device that imported them, and everything else keeps syncing.

## How sync behaves

| Event | What happens |
|---|---|
| A user signs in | The app switches to that account's library and offers to add books previously imported in that browser |
| A book is imported | The file, its cover, and its card are uploaded. If the upload fails, the card shows **Only on this device** and the app retries later |
| The chapter changes | Progress is sent immediately |
| Reading within a chapter | Progress is sent at most every 20 seconds |
| The page is hidden, or the reader returns to the library | Progress is sent immediately |
| Two devices have different positions | The most recent position is kept |
| A book is removed | It is deleted from that device and from the server. Other devices keep their copy, marked **Only on this device**, until it is removed there |
| A user signs out | The account's library is removed from that browser and stays on the server |
| An account is deleted | All its data and its sign-in record are deleted |

Reading settings stay on each device, because a phone and a computer usually need different text
sizes.

## Limits

The following free-plan limits are the most relevant. Check the current values for
[Workers](https://developers.cloudflare.com/workers/platform/limits/),
[KV](https://developers.cloudflare.com/kv/platform/limits/),
[D1](https://developers.cloudflare.com/d1/platform/limits/), and
[Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase).

| Resource | Free plan | Practical effect |
|---|---|---|
| KV storage | 1 GB | About 150 novels of 6 MB each, across all users |
| KV value size | 25 MB | A larger book stays on the device that imported it |
| KV writes | 1,000 per day | Each imported book uses up to three writes. The app limits each user to 300 requests a day that add or remove books |
| KV deletions | 1,000 per day | Each removed book uses three deletions, and deleting an account uses up to three for each of its books |
| D1 rows written | 100,000 per day | Progress is sent at most three times a minute within a chapter |
| Supabase projects | Paused after 7 days with little activity | Signed-in users need an active project to renew their session every hour |

For more storage, move the files from KV to an R2 bucket. Only the `BOOKS` calls in
`functions/api/_lib/router.ts` need to change.

## Deploying from GitHub

Cloudflare Workers Builds can deploy every push to `main`. Connect the repository in the Worker's
**Settings** and use these values:

| Field | Value |
|---|---|
| Build command | `pnpm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

## Running it locally

```
pnpm dev:sync
```

This serves the app and the API at http://localhost:8788 with local storage and two test users, Ada
and Ben. A mock authentication server replaces Supabase, so you don't need any external accounts.

`functions/api/[[path]].ts` exposes the same API as Cloudflare Pages Functions, for deployments that
use a Pages project instead.
