import { expect, test } from '@playwright/test';
import { firstVisibleText, importBook, probe, waitForLocationUrl, wheelThrough } from './helpers.ts';

test.describe('location restoration', () => {
  test('reload returns to the same first visible line and the URL encodes the position', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 25, 800);
    await waitForLocationUrl(page);
    const before = await firstVisibleText(page);
    const url = page.url();
    expect(url).toMatch(/\/read\/[0-9a-f]{32}\?chapter=\d+&loc=\d+$/);

    await page.reload();
    await page.waitForSelector('.chapter-body');
    await page.waitForTimeout(800);
    const after = await firstVisibleText(page);
    expect(after).toBe(before);
    expect(page.url()).toBe(url);
  });

  test('a copied URL opens the same passage in a new tab', async ({ page, context }) => {
    await importBook(page);
    await wheelThrough(page, 40, 800);
    await waitForLocationUrl(page);
    const before = await firstVisibleText(page);
    const url = page.url();

    const other = await context.newPage();
    await other.goto(url);
    await other.waitForSelector('.chapter-body');
    await other.waitForTimeout(800);
    expect(await firstVisibleText(other)).toBe(before);
    await other.close();
  });

  test('a bare book URL resumes the saved position', async ({ page }) => {
    const id = await importBook(page);
    await wheelThrough(page, 30, 800);
    await waitForLocationUrl(page);
    await page.waitForTimeout(800); // progress debounce
    const before = await firstVisibleText(page);
    const saved = await probe(page);

    await page.goto(`/read/${id}`);
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    await page.waitForTimeout(500);
    const resumed = await probe(page);
    expect(resumed.url).toBe(saved.url);
    expect(await firstVisibleText(page)).toBe(before);
  });

  test('deep links into an unloaded chapter land on the requested offset', async ({ page }) => {
    const id = await importBook(page);
    await page.goto(`/read/${id}?chapter=250&loc=1200`);
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    await page.waitForTimeout(500);
    const view = await probe(page);
    const params = new URLSearchParams(view.url);
    expect(params.get('chapter')).toBe('250');
    // The scroll-end capture rewrites loc to the start of the visible line, close to the request.
    expect(Math.abs(Number(params.get('loc')) - 1200)).toBeLessThan(200);
    expect(view.inView.some((s) => s.i === 250 && s.hasContent)).toBe(true);
  });

  test('restores the start, middle and end of a chapter', async ({ page }) => {
    const id = await importBook(page);
    for (const loc of [0, 3000, 999_999]) {
      await page.goto(`/read/${id}?chapter=120&loc=${loc}`);
      await page.waitForSelector('.chapter-body');
      await waitForLocationUrl(page);
      await page.waitForTimeout(500);
      const text = await firstVisibleText(page);
      const url = page.url();
      await page.reload();
      await page.waitForSelector('.chapter-body');
      await page.waitForTimeout(800);
      expect(await firstVisibleText(page), `loc ${loc}`).toBe(text);
      expect(page.url()).toBe(url);
    }
  });

  test('browser back returns to the position before a chapter jump', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    await waitForLocationUrl(page);
    const before = await firstVisibleText(page);
    const urlBefore = page.url();
    await page.keyboard.press(']');
    await page.waitForFunction((u) => location.href !== u, urlBefore);
    await page.waitForTimeout(600);
    const jumped = await firstVisibleText(page);
    expect(jumped).not.toBe(before);
    await page.goBack();
    await page.waitForTimeout(800);
    expect(await firstVisibleText(page)).toBe(before);
  });
});
