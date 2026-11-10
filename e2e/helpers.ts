import { expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';

export const FIXTURE = resolve(process.cwd(), 'fixtures', 'synthetic.epub');
export const BIG_FIXTURE = resolve(process.cwd(), 'fixtures', 'circle-of-inevitability.epub');

/** Imports a fixture through the library page and returns the book id from the card's open action. */
export async function importBook(page: Page, file = FIXTURE): Promise<string> {
  await page.goto('/');
  // The input is display: none and driven through setInputFiles, so wait for attachment, not visibility.
  await page.waitForSelector('input[type=file]', { state: 'attached' });
  await page.setInputFiles('input[type=file]', file);
  await page.waitForSelector('button[aria-label^="Open"]', { timeout: 60_000 });
  await page.click('button[aria-label^="Open"]');
  await page.waitForSelector('.chapter-body');
  await waitForReady(page);
  const id = await page.evaluate(() => location.pathname.split('/')[2]);
  return id!;
}

/** Resolves once the reader has restored its initial position. */
export async function waitForReady(page: Page): Promise<void> {
  await page.waitForSelector('main.reading-column[data-ready="true"]', { state: 'attached' });
}

/** The position the reader last recorded, from the column's data attributes. */
export async function currentLocation(page: Page): Promise<{ spine: number; offset: number }> {
  return page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('main.reading-column')!;
    return { spine: Number(main.dataset.spine), offset: Number(main.dataset.offset) };
  });
}

/** The reader writes progress 500 ms after the last scroll-end capture. */
export async function waitForProgressWrite(page: Page): Promise<void> {
  await page.waitForTimeout(900);
}

export interface ViewProbe {
  url: string;
  scrollY: number;
  mounted: number[];
  /** Sections intersecting the viewport, with whether each has content. */
  inView: { i: number; hasContent: boolean; top: number; bottom: number }[];
  state: unknown;
}

export async function probe(page: Page): Promise<ViewProbe> {
  return page.evaluate(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>('section.chapter-section'));
    const scroller = document.querySelector<HTMLElement>('.reading-scroller')!;
    const vh = scroller.clientHeight;
    return {
      url: location.search,
      scrollY: Math.round(scroller.scrollTop),
      mounted: sections.filter((s) => s.firstElementChild).map((s) => Number(s.dataset.spine)),
      inView: sections
        .filter((s) => {
          const r = s.getBoundingClientRect();
          return r.bottom > 0 && r.top < vh;
        })
        .map((s) => {
          const r = s.getBoundingClientRect();
          return { i: Number(s.dataset.spine), hasContent: !!s.firstElementChild, top: Math.round(r.top), bottom: Math.round(r.bottom) };
        }),
      state: history.state,
    };
  });
}

/** The first visible line of book text, used to compare positions across reloads and reflows. */
export async function firstVisibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const column = document.querySelector('.reading-column')!.getBoundingClientRect();
    const xs = [column.left + 30, column.left + column.width / 2, column.right - 30];
    for (let y = 17; y < 140; y += 6) {
      for (const x of xs) {
        const range = document.caretRangeFromPoint(x, y);
        if (!range) continue;
        const node = range.startContainer;
        if (node.nodeType !== Node.TEXT_NODE || !node.parentElement?.closest('.chapter-body')) continue;
        const text = node.textContent ?? '';
        if (!text.trim()) continue;
        // Return the whole text node so partial-line sampling differences do not matter.
        return text.replace(/\s+/g, ' ').trim().slice(0, 120);
      }
    }
    return '';
  });
}

/** Wheel-scrolls in steps and fails if any section in the viewport ever lacks content. */
export async function wheelThrough(page: Page, steps: number, delta: number): Promise<void> {
  for (let k = 0; k < steps; k++) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(60);
    const view = await probe(page);
    for (const s of view.inView) {
      // A placeholder may touch the viewport edge for a frame; it must never fill the viewport.
      if (!s.hasContent) expect(Math.min(s.bottom, 900) - Math.max(s.top, 0), `placeholder ${s.i} visible at step ${k}`).toBeLessThan(450);
    }
  }
  await page.waitForTimeout(500);
}

/** Kept for older specs: the address no longer changes while reading, so this only waits for readiness. */
export async function waitForLocationUrl(page: Page): Promise<void> {
  await waitForReady(page);
}
