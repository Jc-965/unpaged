/** Path helpers for hrefs inside an EPUB zip. All results are zip-relative, percent-decoded, and never start with "/". */

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

/** Splits "a/b.xhtml#frag?x" into the path and the fragment (without "#"). */
export function splitFragment(href: string): { path: string; fragment?: string } {
  const hash = href.indexOf('#');
  const path = hash === -1 ? href : href.slice(0, hash);
  const fragment = hash === -1 ? undefined : href.slice(hash + 1);
  return fragment ? { path, fragment } : { path };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Resolves `href` against `baseDir` (a directory path inside the zip, "" for the root).
 * Handles "./", "../", repeated slashes, and percent-encoding. Drops any fragment or query.
 */
export function resolvePath(baseDir: string, href: string): string {
  const { path } = splitFragment(href);
  const noQuery = path.split('?')[0] ?? '';
  const decoded = safeDecode(noQuery).normalize('NFC');
  const raw = decoded.startsWith('/') ? decoded.slice(1) : `${baseDir}/${decoded}`;
  const out: string[] = [];
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** True for hrefs that point outside the book. */
export function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}
