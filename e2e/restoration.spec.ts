import { expect, test } from '@playwright/test';
import { currentLocation, firstVisibleText, importBook, waitForProgressWrite, waitForReady, wheelThrough } from './helpers.ts';

test.describe('location restoration', () => {
  test('the address stays constant while reading and a reload returns to the same line', async ({ page }) => {
    const id = await importBook(page);
    const before = page.url();
    await wheelThrough(page, 25, 800);
    await waitForProgressWrite(page);
    expect(page.url()).toBe(before);
    expect(page.url()).toMatch(new RegExp(`/read/${id}$`));
    const line = await firstVisibleText(page);
    const where = await currentLocation(page);

    await page.reload();
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(800);
    expect(await firstVisibleText(page)).toBe(line);
    expect(await currentLocation(page)).toEqual(where);
  });

  test('a pasted deep link opens the same passage in a new tab', async ({ page, context }) => {
    await importBook(page);
    await wheelThrough(page, 40, 800);
    const line = await firstVisibleText(page);
    const where = await currentLocation(page);
    const link = `${page.url()}?chapter=${where.spine}&loc=${where.offset}`;

    const other = await context.newPage();
    await other.goto(link);
    await other.waitForSelector('.chapter-body');
    await waitForReady(other);
    await other.waitForTimeout(800);
    expect(await firstVisibleText(other)).toBe(line);
    // Once restored, the address drops the position again.
    expect(other.url()).toBe(page.url());
    await other.close();
  });

  test('a bare book URL resumes the saved position', async ({ page }) => {
    const id = await importBook(page);
    await wheelThrough(page, 30, 800);
    await waitForProgressWrite(page);
    const line = await firstVisibleText(page);
    const where = await currentLocation(page);

    await page.goto(`/read/${id}`);
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(500);
    expect(await currentLocation(page)).toEqual(where);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('a reload keeps a position at a scene break', async ({ page }) => {
    // A scene break is shorter than the saved snippet, so the snippet spans line breaks and indentation.
    const id = await importBook(page);
    await page.goto(`/read/${id}?chapter=49&frag=break`);
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    // Opening a link does not save progress. A small scroll does.
    await page.mouse.move(600, 450);
    await page.mouse.wheel(0, 4);
    await page.waitForTimeout(400);
    await waitForProgressWrite(page);
    const where = await currentLocation(page);
    expect(await firstVisibleText(page)).toBe('* * *');

    await page.goto(`/read/${id}`);
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(500);
    expect(await currentLocation(page)).toEqual(where);
    expect(await firstVisibleText(page)).toBe('* * *');
  });

  test('deep links into an unloaded chapter land on the requested offset', async ({ page }) => {
    const id = await importBook(page);
    await page.goto(`/read/${id}?chapter=250&loc=1200`);
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(500);
    const where = await currentLocation(page);
    expect(where.spine).toBe(250);
    // The restored offset is the first character of the visible line, close to the request.
    expect(Math.abs(where.offset - 1200)).toBeLessThan(200);
    const inView = await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>('section[data-spine="250"]')!;
      const r = s.getBoundingClientRect();
      return !!s.firstElementChild && r.top < window.innerHeight && r.bottom > 0;
    });
    expect(inView).toBe(true);
  });

  test('a reload after opening a link stays at the linked passage and keeps the saved position', async ({ page }) => {
    const id = await importBook(page);
    await wheelThrough(page, 8, 800);
    await waitForProgressWrite(page);
    const saved = await currentLocation(page);
    for (const [spine, offset] of [[60, 0], [61, 900], [62, 1500], [63, 0]]) {
      await page.goto(`/read/${id}?chapter=${spine}&loc=${offset}`);
      await waitForReady(page);
      await waitForProgressWrite(page);
      await page.reload();
      await waitForReady(page);
      await page.waitForTimeout(500);
      expect(await currentLocation(page), `chapter ${spine}`).toEqual({ spine, offset });
    }
    // The link was only looked at, so the book itself still opens at the saved position.
    await page.goto('/');
    await page.getByRole('button', { name: 'Continue reading' }).click();
    await waitForReady(page);
    await page.waitForTimeout(500);
    expect(await currentLocation(page)).toEqual(saved);
  });

  test('restores the start, middle and end of a chapter', async ({ page }) => {
    const id = await importBook(page);
    for (const loc of [0, 3000, 999_999]) {
      await page.goto(`/read/${id}?chapter=120&loc=${loc}`);
      await page.waitForSelector('.chapter-body');
      await waitForReady(page);
      await waitForProgressWrite(page);
      const text = await firstVisibleText(page);
      const where = await currentLocation(page);
      await page.reload();
      await page.waitForSelector('.chapter-body');
      await waitForReady(page);
      await page.waitForTimeout(800);
      expect(await firstVisibleText(page), `loc ${loc}`).toBe(text);
      expect(await currentLocation(page), `loc ${loc}`).toEqual(where);
    }
  });

  test('browser back returns to the position before a chapter jump', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    const before = await firstVisibleText(page);
    const whereBefore = await currentLocation(page);
    await page.keyboard.press(']');
    await page.waitForFunction((s) => Number(document.querySelector<HTMLElement>('main.reading-column')!.dataset.spine) !== s, whereBefore.spine);
    await page.waitForTimeout(600);
    expect(await firstVisibleText(page)).not.toBe(before);
    await page.goBack();
    await page.waitForTimeout(800);
    expect(await firstVisibleText(page)).toBe(before);
  });
});
