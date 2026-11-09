/**
 * Cloudflare Worker entry: the sync API under /api and the built app as static assets for
 * everything else. The same router serves Pages Functions, so either hosting model works.
 */
import { handle, type Env as ApiEnv } from '../functions/api/_lib/router.ts';

interface Env extends ApiEnv {
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handle(request, env);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
