import type { SyncStatus } from '../../sync/sync.ts';

/** One line describing where the library lives: this browser only, or synced through the API. */
export function SyncBadge({ status }: { status: SyncStatus }) {
  switch (status.state) {
    case 'on':
      return (
        <span title={status.lastError ? `Last sync problem: ${status.lastError}` : 'Books and progress sync through your private site'}>
          <span aria-hidden="true" style={{ color: status.lastError ? '#d97706' : '#16a34a' }}>
            ●
          </span>{' '}
          synced as {status.email}
          {status.lastError ? ' (last sync failed)' : ''}
        </span>
      );
    case 'signed-out':
      return (
        <span>
          <span aria-hidden="true" style={{ color: '#d97706' }}>
            ●
          </span>{' '}
          sync paused,{' '}
          <a href={window.location.href} className="underline">
            sign in again
          </a>
        </span>
      );
    case 'error':
      return (
        <span title={status.message}>
          <span aria-hidden="true" style={{ color: '#dc2626' }}>
            ●
          </span>{' '}
          sync unavailable
        </span>
      );
    case 'off':
      return <span>stored in this browser only</span>;
    default:
      return null;
  }
}
