import { expect, test } from '@playwright/test';
import { FIXTURE, firstVisibleText, importBook, waitForLocationUrl, wheelThrough } from './helpers.ts';

test.describe('library', () => {
  test('saves progress, shows it on the card, and Continue reading returns to the same line', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 35, 800);
    await waitForLocationUrl(page);
    const line = await firstVisibleText(page);
    const url = page.url();

    // Leave through the toolbar, which flushes the position before navigating.
    await page.mouse.move(400, 10);
    await page.getByRole('button', { name: '← Library' }).click();
    await page.waitForSelector('button[aria-label^="Open"]');
    const card = page.locator('li').first();
    await expect(card.getByText(/% · .* · today/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Continue reading' })).toBeVisible();

    await card.getByRole('button', { name: 'Continue reading' }).click();
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    await page.waitForTimeout(500);
    expect(page.url()).toBe(url);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('progress survives a full page reload of the library', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    await waitForLocationUrl(page);
    await page.waitForTimeout(800);
    const line = await firstVisibleText(page);

    await page.goto('/');
    await page.reload();
    await page.waitForSelector('button[aria-label^="Open"]');
    await page.getByRole('button', { name: 'Continue reading' }).click();
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    await page.waitForTimeout(500);
    expect(await firstVisibleText(page)).toBe(line);
  });

  test('importing the same file again does not create a second book or lose progress', async ({ page }) => {
    await importBook(page);
    await wheelThrough(page, 20, 800);
    await waitForLocationUrl(page);
    await page.waitForTimeout(800);
    const url = page.url();

    await page.goto('/');
    await page.waitForSelector('button[aria-label^="Open"]');
    await page.setInputFiles('input[type=file]', FIXTURE);
    await expect(page.getByText(/already in your library/)).toBeVisible();
    expect(await page.locator('li').count()).toBe(1);

    await page.getByRole('button', { name: 'Continue reading' }).first().click();
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    await page.waitForTimeout(400);
    expect(page.url()).toBe(url);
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
