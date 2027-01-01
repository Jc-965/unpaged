/**
 * Which account's library this browser shows. The choice is read once, when the page loads, because
 * the open database depends on it. Changing it means loading the page again.
 */
const KEY = 'unpaged.account';

function read(): string | undefined {
  try {
    return localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The account this page was opened for, or undefined for the library without an account. */
export const account = read();

/** Remembers the account for the next page load. Other open tabs are told by the browser. */
export function chooseAccount(userId: string | undefined): void {
  if (userId) localStorage.setItem(KEY, userId);
  else localStorage.removeItem(KEY);
}

/** Loads the library of the chosen account. */
export function openLibrary(): void {
  location.assign('/');
}

/** Calls `listener` when another tab signs in or out, so that this page no longer shows the right library. */
export function onAccountChange(listener: () => void): void {
  window.addEventListener('storage', (event) => {
    if ((event.key === KEY || event.key === null) && read() !== account) listener();
  });
}
