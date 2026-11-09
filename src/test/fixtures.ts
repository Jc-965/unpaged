import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

export type ZipFiles = Record<string, Uint8Array>;

export type FixtureName = 'authors-pov.epub' | 'circle-of-inevitability.epub';

/** True when the (gitignored) real fixture is present, so suites that need it can skip cleanly. */
export function hasFixture(name: FixtureName): boolean {
  return existsSync(resolve(process.cwd(), 'fixtures', name));
}

const cache = new Map<string, ZipFiles>();

/** Unzips a fixture from fixtures/ once per test run. */
export function loadFixture(name: FixtureName): ZipFiles {
  let files = cache.get(name);
  if (!files) {
    const buf = readFileSync(resolve(process.cwd(), 'fixtures', name));
    files = unzipSync(new Uint8Array(buf));
    cache.set(name, files);
  }
  return files;
}

export function fileText(files: ZipFiles, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`missing ${path}`);
  return strFromU8(bytes);
}
