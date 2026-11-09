import { expect, test } from '@playwright/test';
import { firstVisibleText, importBook, probe, waitForLocationUrl, wheelThrough } from './helpers.ts';

test.describe('continuous scrolling', () => {
  test('scrolls forward and backward across chapter boundaries without blanks or jumps', async ({ page }) => {
    await importBook(page);
    const start = await probe(page);
    expect(start.inView.some((s) => s.hasContent)).toBe(true);

    // Forward through several chapters.
    await wheelThrough(page, 60, 700);
    const forward = await probe(page);
    expect(forward.scrollY).toBeGreaterThan(start.scrollY + 30_000);
    const chapterAfterForward = Number(new URLSearchParams(forward.url).get('chapter'));
    expect(chapterAfterForward).toBeGreaterThanOrEqual(4);
    expect(forward.mounted.length).toBeLessThanOrEqual(16);
    expect(forward.mounted.length).toBeGreaterThanOrEqual(2);

    // Backward across the same boundaries.
    await wheelThrough(page, 30, -700);
    const back = await probe(page);
    const chapterAfterBack = Number(new URLSearchParams(back.url).get('chapter'));
    expect(chapterAfterBack).toBeLessThan(chapterAfterForward);
    expect(back.mounted.length).toBeLessThanOrEqual(16);
  });

  test('scroll position does not jump when a chapter above the viewport is remounted', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 50, 700);
    await waitForLocationUrl(page);
    const before = await firstVisibleText(page);
    // Scroll back slowly in small steps; sections above re-enter and must not move the text.
    for (let k = 0; k < 20; k++) {
      await page.mouse.wheel(0, -40);
      await page.waitForTimeout(30);
    }
    for (let k = 0; k < 20; k++) {
      await page.mouse.wheel(0, 40);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(400);
    const after = await firstVisibleText(page);
    expect(after).toBe(before);
  });

  test('keeps the mounted set bounded over a long read', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 150, 1200);
    const view = await probe(page);
    expect(view.mounted.length).toBeLessThanOrEqual(16);
    expect(Number(new URLSearchParams(view.url).get('chapter'))).toBeGreaterThan(20);
    // Far placeholders are compressed, so the document stays far below engine limits.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height).toBeLessThan(2_000_000);
  });
});
