import { expect, test } from '@playwright/test';
import { FIXTURE, currentLocation, firstVisibleText, importBook, waitForProgressWrite, waitForReady, wheelThrough } from './helpers.ts';

test.describe('library', () => {
  test('a visitor without a file can open the sample book and continue it later', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try a sample book' }).click();
    await page.waitForURL(/\/read\/[0-9a-f]{32}/);
    await waitForReady(page);
    await expect(page.getByRole('heading', { name: 'The Time Machine' })).toBeVisible();
    await wheelThrough(page, 12, 800);
    await expect(page.getByText('The Time Traveller (for so it will be convenient to speak of him)')).toBeAttached();
    await waitForProgressWrite(page);

    await page.goto('/');
    await expect(page.locator('li')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Continue reading' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try a sample book' })).toHaveCount(0);
  });

  test('explains when the sample book cannot be loaded', async ({ page }) => {
    await page.route('**/sample/*.epub', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: 'Try a sample book' }).click();
    await expect(page.getByText('Could not load the sample book. Check your connection and try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try a sample book' })).toBeEnabled();
  });

  test('saves progress, shows it on the card, and Continue reading returns to the same line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 35, 800);
    const line = await firstVisibleText(page);
    const where = await currentLocation(page);

    // Leave through the toolbar, which flushes the position before navigating.
    await page.mouse.move(400, 300);
    await page.mouse.move(420, 320);
    await page.getByRole('button', { name: 'Library' }).click();
    await page.waitForSelector('button[aria-label^="Open"]');
    const card = page.locator('li').first();
    await expect(card.getByText(/% · .* · today/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Continue reading' })).toBeVisible();

    await card.getByRole('button', { name: 'Continue reading' }).click();
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(500);
    expect(await currentLocation(page)).toEqual(where);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('progress survives a full page reload of the library', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    await waitForProgressWrite(page);
    const line = await firstVisibleText(page);

    await page.goto('/');
    await page.reload();
    await page.waitForSelector('button[aria-label^="Open"]');
    await page.getByRole('button', { name: 'Continue reading' }).click();
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(500);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('importing the same file again does not create a second book or lose progress', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    await waitForProgressWrite(page);
    const line = await firstVisibleText(page);

    await page.goto('/');
    await page.waitForSelector('button[aria-label^="Open"]');
    await page.setInputFiles('input[type=file]', FIXTURE);
    await expect(page.getByText(/already in your library/)).toBeVisible();
    expect(await page.locator('li').count()).toBe(1);

    await page.getByRole('button', { name: 'Continue reading' }).first().click();
    await page.waitForSelector('.chapter-body');
    await waitForReady(page);
    await page.waitForTimeout(400);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('removing a book deletes it from the library', async ({ page }) => {
    await importBook(page);
    await page.goto('/');
    await page.waitForSelector('button[aria-label^="Open"]');
    page.once('dialog', (d) => void d.accept());
    await page.locator('li').first().hover();
    await page.getByRole('button', { name: /^Remove / }).click();
    await expect(page.getByText('No books yet.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('No books yet.')).toBeVisible();
  });
});
