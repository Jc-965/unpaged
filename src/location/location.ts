import type { Location, NavTarget } from '../types.ts';

export const READ_PREFIX = '/read/';

/** Parses `chapter`, `loc`, and `frag` query parameters. Missing or malformed values are omitted. */
export function parseLocationParams(search: string): Partial<NavTarget> {
  const params = new URLSearchParams(search);
  const out: Partial<NavTarget> = {};
  const spine = toIndex(params.get('chapter'));
  const offset = toIndex(params.get('loc'));
  const frag = params.get('frag');
  if (spine !== undefined) out.spine = spine;
  if (offset !== undefined) out.offset = offset;
  if (frag) out.fragment = frag;
  return out;
}

/** A parsed target is usable only with a spine index. */
export function targetFromParams(search: string): NavTarget | undefined {
  const p = parseLocationParams(search);
  return p.spine === undefined ? undefined : (p as NavTarget);
}

function toIndex(value: string | null): number | undefined {
  if (value === null || !/^\d{1,9}$/.test(value)) return undefined;
  return Number(value);
}

/**
 * Builds `/read/{bookId}?chapter=N&loc=M`. A target with a fragment and no offset gets `frag=`
 * instead of `loc=`. With no target the URL is bare.
 */
export function buildReaderUrl(bookId: string, target?: NavTarget | Location): string {
  const base = `${READ_PREFIX}${encodeURIComponent(bookId)}`;
  if (!target) return base;
  const params = new URLSearchParams();
  params.set('chapter', String(target.spine));
  const t = target as NavTarget;
  if (t.offset !== undefined) params.set('loc', String(Math.max(0, Math.floor(t.offset))));
  else if (t.fragment) params.set('frag', t.fragment);
  return `${base}?${params.toString()}`;
}

/** Extracts the book id from a `/read/{id}` pathname, or undefined. */
export function bookIdFromPath(pathname: string): string | undefined {
  if (!pathname.startsWith(READ_PREFIX)) return undefined;
  const rest = pathname.slice(READ_PREFIX.length).split('/')[0] ?? '';
  return rest ? decodeURIComponent(rest) : undefined;
}

export function sameLocation(a: Location | undefined, b: Location | undefined): boolean {
  return !!a && !!b && a.spine === b.spine && a.offset === b.offset;
}
