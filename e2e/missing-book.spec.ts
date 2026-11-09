import { expect, test } from '@playwright/test';
import { FIXTURE, firstVisibleText, importBook, probe, waitForLocationUrl, wheelThrough } from './helpers.ts';

test.describe('deep links to a book this browser does not have', () => {
  test('importing the same file resumes the linked position', async ({ page, browser }) => {
    await importBook(page);
    await wheelThrough(page, 30, 800);
    await waitForLocationUrl(page);
    const line = await firstVisibleText(page);
    const url = page.url();

    // A second browser profile has an empty library.
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const other = await context.newPage();
    await other.goto(url);
    await expect(other.getByText('This book is not in your library')).toBeVisible();
    const entriesAtPrompt = await other.evaluate(() => history.length);
    await other.setInputFiles('input[type=file]', FIXTURE);
    await other.waitForSelector('.chapter-body');
    await waitForLocationUrl(other);
    await other.waitForTimeout(600);
    expect(other.url()).toBe(url);
    expect(await firstVisibleText(other)).toBe(line);
    // The prompt is replaced, not pushed, so Back goes to wherever the tab came from, not the prompt.
    expect(await other.evaluate(() => history.length)).toBe(entriesAtPrompt);
    await context.close();
  });

  test('a different file can still open at the linked chapter index', async ({ page }) => {
    await page.goto('/read/0000000000000000000000000000dead?chapter=3&loc=50');
    await expect(page.getByText('This book is not in your library')).toBeVisible();
    await page.setInputFiles('input[type=file]', FIXTURE);
    await expect(page.getByText(/contents differ from the book in the link/)).toBeVisible();
    await page.getByRole('button', { name: 'Open at section 4 anyway' }).click();
    await page.waitForSelector('.chapter-body');
    await waitForLocationUrl(page);
    const view = await probe(page);
    expect(new URLSearchParams(view.url).get('chapter')).toBe('3');
    expect(view.inView.some((s) => s.i === 3 && s.hasContent)).toBe(true);
  });
});
