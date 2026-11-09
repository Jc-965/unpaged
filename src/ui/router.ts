import { useSyncExternalStore } from 'react';

/**
 * A minimal History API router. React re-renders only on `navigate` and `popstate`.
 * `replaceUrlSilently` updates the address bar during scrolling without any render.
 */

export interface Route {
  pathname: string;
  search: string;
}

const listeners = new Set<() => void>();
let current: Route = read();

function read(): Route {
  return { pathname: window.location.pathname, search: window.location.search };
}

function publish() {
  current = read();
  for (const l of listeners) l();
}

window.addEventListener('popstate', publish);

export function subscribeRoute(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getRoute(): Route {
  return current;
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeRoute, getRoute);
}

export function navigate(url: string, opts: { replace?: boolean; state?: unknown } = {}): void {
  if (opts.replace) history.replaceState(opts.state ?? null, '', url);
  else history.pushState(opts.state ?? null, '', url);
  publish();
}

/** Replaces the URL without notifying React subscribers. Used for scroll-driven updates. */
export function replaceUrlSilently(url: string, state?: unknown): void {
  if (window.location.pathname + window.location.search === url) return;
  history.replaceState(state ?? history.state, '', url);
  current = read();
}

/** Pushes a history entry without notifying React subscribers. Used for in-reader jumps. */
export function pushUrlSilently(url: string, state?: unknown): void {
  history.pushState(state ?? null, '', url);
  current = read();
}
