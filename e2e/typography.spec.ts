import { expect, test } from '@playwright/test';
import { currentLocation, firstVisibleText, importBook, waitForReady, wheelThrough } from './helpers.ts';

test.describe('typography', () => {
  test('changing font size and family keeps the first visible line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 30, 800);
    const before = await firstVisibleText(page);

    await page.keyboard.press(',');
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const slider = dialog.getByRole('slider', { name: /font size/i });
    await slider.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    expect(await firstVisibleText(page)).toBe(before);

    await dialog.getByRole('button', { name: 'Georgia' }).click();
    await page.waitForTimeout(400);
    expect(await firstVisibleText(page)).toBe(before);
    const family = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).fontFamily);
    expect(family).toMatch(/Georgia/);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(800);
    expect(await firstVisibleText(page)).toBe(before);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).fontFamily)).toMatch(/Georgia/);
  });

  test('resizing the window keeps the first visible line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 30, 800);
    const before = await firstVisibleText(page);
    await page.setViewportSize({ width: 700, height: 600 });
    await page.waitForTimeout(600);
    expect(await firstVisibleText(page)).toBe(before);
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.waitForTimeout(600);
    expect(await firstVisibleText(page)).toBe(before);
  });

  test('resizing keeps the position when earlier chapters reflow too', async ({ page }) => {
    await importBook(page);
    // Past the first chapter, a new width also changes the height of the chapter above the screen.
    await wheelThrough(page, 12, 800);
    for (let step = 0; step < 5; step++) {
      await page.mouse.wheel(0, 1700 + step * 137);
      await page.waitForTimeout(700);
      const [text, where] = [await firstVisibleText(page), await currentLocation(page)];
      for (const size of [{ width: 700, height: 600 }, { width: 1200, height: 900 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(600);
        expect(await currentLocation(page), `step ${step}, width ${size.width}`).toEqual(where);
        expect(await firstVisibleText(page), `step ${step}, width ${size.width}`).toBe(text);
      }
    }
  });

  test('publisher styles do not override the reader font', async ({ page }) => {
    await importBook(page);
    const family = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).fontFamily);
    expect(family).toMatch(/Verdana/);
    const size = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).fontSize);
    expect(size).toBe('18px');
    const color = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).color);
    expect(color).not.toBe('rgb(255, 0, 0)');
  });
});
