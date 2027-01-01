import { expect, test, type Browser, type Page } from '@playwright/test';
import { currentLocation, firstVisibleText, FIXTURE, importBook, waitForProgressWrite, waitForReady, wheelThrough } from '../e2e/helpers.ts';

const CARD = 'button[aria-label^="Open"]';

/**
 * A separate browser profile, like another device. Fails the test on script errors and blocked content.
 * WebKit also reports a request that was canceled by leaving the page, which is not an error in the app.
 */
async function newDevice(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (err) => {
    if (!/due to access control checks/.test(err.message)) expect.soft(err.message, 'page error').toBe('');
  });
  page.on('console', (message) => {
    if (/Content Security Policy/.test(message.text())) expect.soft(message.text(), 'blocked content').toBe('');
  });
  await page.goto('/');
  return page;
}

async function signIn(page: Page, user: 'ada' | 'ben'): Promise<void> {
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.getByRole('link', { name: `${user}@example.com` }).click();
  await expect(page.getByText(`synced as ${user}@example.com`)).toBeVisible();
}

async function openAccount(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Account', exact: true }).click();
}

/** The access token the page holds, to call the API directly. */
function token(page: Page): Promise<string> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem('unpaged.session')!) as { access_token: string }).access_token);
}

test.describe.configure({ mode: 'serial' });

let ada: Page;
let adaPhone: Page;
let ben: Page;
let bookId: string;

test('a book imported before signing in can be added to the account', async ({ browser }) => {
  ada = await newDevice(browser);
  await expect(ada.getByText('stored in this browser only')).toBeVisible();
  bookId = await importBook(ada);
  await wheelThrough(ada, 20, 800);
  await ada.keyboard.press('b');
  await waitForProgressWrite(ada);
  await ada.goto('/');

  await signIn(ada, 'ada');
  await expect(ada.locator(CARD)).toHaveCount(0);
  // The position is not sent yet, as when the reader opens a book while the library is still syncing.
  await ada.route('**/api/progress', (route) => route.abort());
  await ada.getByRole('button', { name: 'Add to my account' }).click();
  await expect(ada.locator(CARD)).toHaveCount(1);
  await expect(ada.getByText('Only on this device')).toHaveCount(0);
  await expect(ada.getByText('before signing in')).toHaveCount(0);
  await openAccount(ada);
  await expect(ada.getByText('2 of 200 MB used')).toBeVisible();
  await ada.unroute('**/api/progress');
});

test('another device gets the book, the position, and the bookmark', async ({ browser }) => {
  await ada.goto(`/read/${bookId}`);
  await waitForReady(ada);
  await ada.waitForTimeout(500);
  const line = await firstVisibleText(ada);
  const where = await currentLocation(ada);

  adaPhone = await newDevice(browser);
  await signIn(adaPhone, 'ada');
  await adaPhone.locator(CARD).click();
  await waitForReady(adaPhone);
  await adaPhone.waitForTimeout(500);
  expect(await currentLocation(adaPhone)).toEqual(where);
  expect(await firstVisibleText(adaPhone)).toBe(line);
  await adaPhone.keyboard.press('B');
  await expect(adaPhone.getByRole('button', { name: 'Delete bookmark' })).toHaveCount(1);
  await adaPhone.keyboard.press('Escape');
});

test('reading further on one device moves the other', async () => {
  await wheelThrough(adaPhone, 25, 800);
  await waitForProgressWrite(adaPhone);
  const where = await currentLocation(adaPhone);
  // Moving the mouse brings back the toolbar that scrolling hid.
  await adaPhone.mouse.move(300, 300);
  await adaPhone.mouse.move(320, 320);
  await adaPhone.getByRole('button', { name: 'Library' }).click();
  await expect(adaPhone.locator(CARD)).toHaveCount(1);
  await adaPhone.waitForTimeout(500);

  await ada.goto(`/read/${bookId}`);
  await waitForReady(ada);
  await ada.waitForTimeout(500);
  expect(await currentLocation(ada)).toEqual(where);
});

test('another user sees an empty library and cannot reach the first user\'s files', async ({ browser }) => {
  ben = await newDevice(browser);
  await signIn(ben, 'ben');
  await expect(ben.getByText('No books yet.')).toBeVisible();
  const get = async (path: string, bearer?: string) => (await ben.request.get(`/api/${path}`, bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : {})).status();
  expect(await get(`books/${bookId}/file`, await token(ada))).toBe(200);
  expect(await get(`books/${bookId}/file`, await token(ben))).toBe(404);
  expect(await get(`progress/${bookId}`, await token(ben))).toBe(404);
  expect(await get(`books/${bookId}/file`)).toBe(401);
  expect(await get(`books/${bookId}/file`, `${await token(ada)}x`)).toBe(401);
});

test('signing out removes the library, and a second user of the same browser starts empty', async () => {
  await ada.goto('/');
  await expect(ada.locator(CARD)).toHaveCount(1);
  await openAccount(ada);
  await ada.getByRole('button', { name: 'Sign out' }).click();
  await expect(ada.getByText('stored in this browser only')).toBeVisible();
  await expect(ada.locator(CARD)).toHaveCount(0);
  expect(await ada.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual(['reader']);

  await signIn(ada, 'ben');
  await expect(ada.getByText('No books yet.')).toBeVisible();
  await openAccount(ada);
  await ada.getByRole('button', { name: 'Sign out' }).click();
  await signIn(ada, 'ada');
  await expect(ada.locator(CARD)).toHaveCount(1);
});

test('a bookmark made while offline is sent later, and signing out warns about it until then', async () => {
  await ada.locator(CARD).click();
  await waitForReady(ada);
  const before = (await (await ada.request.get(`/api/bookmarks/${bookId}`, { headers: { Authorization: `Bearer ${await token(ada)}` } })).json()) as unknown[];
  await ada.route('**/api/**', (route) => route.abort());
  await wheelThrough(ada, 6, 800);
  await ada.keyboard.press('b');
  await waitForProgressWrite(ada);
  await ada.mouse.move(300, 300);
  await ada.mouse.move(320, 320);
  await ada.getByRole('button', { name: 'Library' }).click();
  const warning = ada.waitForEvent('dialog').then(async (dialog) => {
    await dialog.dismiss();
    return dialog.message();
  });
  await openAccount(ada);
  await ada.getByRole('button', { name: 'Sign out' }).click();
  expect(await warning).toContain('Progress or bookmarks that have not synced');

  await ada.unroute('**/api/**');
  await ada.reload();
  await expect
    .poll(async () => ((await (await ada.request.get(`/api/bookmarks/${bookId}`, { headers: { Authorization: `Bearer ${await token(ada)}` } })).json()) as unknown[]).length)
    .toBe(before.length + 1);
});

test('a second tab never shows or changes the library of the previous user', async () => {
  const tab = await ada.context().newPage();
  await tab.goto(`/read/${bookId}`);
  await waitForReady(tab);
  await openAccount(ada);
  await ada.getByRole('button', { name: 'Sign out' }).click();
  await expect(ada.getByText('stored in this browser only')).toBeVisible();
  await expect(tab.getByText('stored in this browser only')).toBeVisible();
  await expect(tab.locator(CARD)).toHaveCount(0);

  await signIn(ada, 'ben');
  await expect(tab.getByText('synced as ben@example.com')).toBeVisible();
  expect(await ada.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name?.includes('11111111')))).toEqual([]);
  await tab.close();
  await openAccount(ada);
  await ada.getByRole('button', { name: 'Sign out' }).click();
  await signIn(ada, 'ada');
  await expect(ada.locator(CARD)).toHaveCount(1);
});

test('a book removed while offline stays removed', async () => {
  await ben.setInputFiles('input[type=file]', FIXTURE);
  await expect(ben.locator(CARD)).toHaveCount(1);
  await expect(ben.getByText(/Uploading|Only on this device/)).toHaveCount(0);
  await ben.route('**/api/**', (route) => route.abort());
  ben.once('dialog', (dialog) => void dialog.accept());
  await ben.getByRole('button', { name: /^Remove/ }).click({ force: true });
  await expect(ben.locator(CARD)).toHaveCount(0);
  await ben.unroute('**/api/**');
  await ben.reload();
  await expect.poll(async () => (await (await ben.request.get('/api/books', { headers: { Authorization: `Bearer ${await token(ben)}` } })).json()) as unknown[]).toEqual([]);
  await expect(ben.getByText('No books yet.')).toBeVisible();
});

test('a book that did not reach the server is uploaded later', async () => {
  await ben.route('**/api/books/*/file', (route) => route.abort());
  await ben.setInputFiles('input[type=file]', FIXTURE);
  await expect(ben.getByText('Only on this device')).toBeVisible();
  const warning = ben.waitForEvent('dialog').then(async (dialog) => {
    await dialog.dismiss();
    return dialog.message();
  });
  await openAccount(ben);
  await ben.getByRole('button', { name: 'Sign out' }).click();
  expect(await warning).toContain('Only on this device');

  await ben.unroute('**/api/books/*/file');
  await ben.reload();
  await expect(ben.locator(CARD)).toHaveCount(1);
  await expect(ben.getByText('Only on this device')).toHaveCount(0);
});

test('deleting an account removes its data and leaves the other account alone', async () => {
  const adaToken = await token(ada);
  await openAccount(ada);
  ada.once('dialog', (dialog) => void dialog.accept());
  await ada.getByRole('button', { name: 'Delete account' }).click();
  await expect(ada.getByText('stored in this browser only')).toBeVisible();
  const books = async (bearer: string) => (await ada.request.get('/api/books', { headers: { Authorization: `Bearer ${bearer}` } })).json();
  expect(await books(adaToken)).toEqual({ error: 'This account was deleted' });
  expect(await books(await token(ben))).toHaveLength(1);
});

test('the privacy policy and the terms name a contact', async () => {
  for (const path of ['/privacy', '/terms']) {
    await ben.goto(path);
    await expect(ben.getByRole('link', { name: 'owner@example.com' })).toBeVisible();
  }
});
