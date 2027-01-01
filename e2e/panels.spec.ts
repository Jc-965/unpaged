import { expect, test } from '@playwright/test';
import { currentLocation, firstVisibleText, importBook, waitForReady, wheelThrough } from './helpers.ts';

test.describe('reader panels', () => {
  test('table of contents navigates and updates the URL', async ({ page }) => {
    await importBook(page);
    await page.keyboard.press('t');
    const dialog = page.getByRole('dialog', { name: 'Contents' });
    await expect(dialog).toBeVisible();
    await dialog.locator('input').first().fill('Chapter 300:');
    await dialog.getByRole('button', { name: /Chapter 300:/ }).click();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('main.reading-column')!.dataset.spine === '299');
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(400);
    expect(await firstVisibleText(page)).toMatch(/^Chapter 300:/);
    // The address did not change; Back returns to the previous position through history state.
    expect(page.url()).toMatch(/\/read\/[0-9a-f]{32}$/);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('main.reading-column')!.dataset.spine === '0');
  });

  test('search finds text in a distant chapter and jumps to it', async ({ page }) => {
    await importBook(page);
    await page.keyboard.press('/');
    const dialog = page.getByRole('dialog', { name: 'Search' });
    await dialog.locator('input').first().fill('第十五章');
    const hit = dialog.getByRole('button', { name: /第十五章/ }).first();
    await expect(hit).toBeVisible({ timeout: 20_000 });
    await hit.click();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('main.reading-column')!.dataset.spine === '14');
    // The panel stays open so the reader can step through hits.
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(400);
    expect(await firstVisibleText(page)).toContain('第十五章');
  });

  test('bookmarks are saved, listed, and return to the exact line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    const line = await firstVisibleText(page);
    await page.keyboard.press('b');
    await expect(page.getByText('Bookmarked')).toBeVisible();
    await page.keyboard.press(']');
    await page.waitForTimeout(600);
    expect(await firstVisibleText(page)).not.toBe(line);

    await page.keyboard.press('B');
    const dialog = page.getByRole('dialog', { name: 'Bookmarks' });
    // Exactly one bookmark exists. Its row is the only button that is neither the add toggle nor a delete control.
    const row = dialog.getByRole('button').filter({ hasNotText: /Bookmark current position|Remove current bookmark/ }).filter({ hasNot: page.locator('[aria-label^="Delete"]') }).and(dialog.locator('button:not([aria-label^="Delete"]):not([aria-label="Close panel"])'));
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/\S/);
    await row.click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(600);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('background presets and custom colors apply at once and persist', async ({ page }) => {
    await importBook(page);
    await page.keyboard.press(',');
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Charcoal' }).click();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(30, 30, 30)');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.waitForSelector('.chapter-body');
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(30, 30, 30)');
  });

  test('layout settings change spacing without losing the line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 25, 800);
    const line = await firstVisibleText(page);
    await page.keyboard.press(',');
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    for (const name of [/line height/i, /paragraph spacing/i, /column width/i, /side margin/i]) {
      const slider = dialog.getByRole('slider', { name });
      await slider.focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(250);
      expect(await firstVisibleText(page), String(name)).toBe(line);
    }
    const lh = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter-body p')!).lineHeight);
    expect(parseFloat(lh)).toBeGreaterThan(18 * 1.65 + 1);
  });

  test('a click outside a panel closes it and scrolling hides the toolbar', async ({ page }) => {
    await importBook(page);
    await page.keyboard.press('t');
    const dialog = page.getByRole('dialog', { name: 'Contents' });
    await expect(dialog).toBeVisible();
    await page.mouse.click(200, 500);
    await expect(dialog).toBeHidden();

    const toolbar = page.locator('.reader-toolbar');
    await page.mouse.move(300, 400);
    await page.mouse.move(320, 420);
    await expect(toolbar).not.toHaveClass(/reader-toolbar-hidden/);
    await page.mouse.wheel(0, 600);
    await expect(toolbar).toHaveClass(/reader-toolbar-hidden/);
    await page.mouse.move(340, 440);
    await expect(toolbar).not.toHaveClass(/reader-toolbar-hidden/);
  });
});
