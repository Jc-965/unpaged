import type { BookSource, SearchHit } from './book-source.ts';
import type { WorkerRequest, WorkerResponse } from './book-worker.ts';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/** Omit that distributes over a union instead of collapsing it to the shared keys. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Request = DistributiveOmit<WorkerRequest, 'id'>;

/** Main-thread client for book-worker.ts. One instance per opened book. */
export class WorkerBookSource implements BookSource {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private opened: Promise<void>;

  constructor(buffer: ArrayBuffer) {
    this.worker = new Worker(new URL('./book-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker error'));
      this.pending.clear();
    };
    this.opened = this.call({ type: 'open', buffer }, [buffer]).then(() => undefined);
  }

  private call(req: Request, transfer: Transferable[] = []): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...req }, transfer);
    });
  }

  private async ready<T>(req: Request): Promise<T> {
    await this.opened;
    return this.call(req) as Promise<T>;
  }

  paths() {
    return this.ready<string[]>({ type: 'paths' });
  }
  text(path: string) {
    return this.ready<string | undefined>({ type: 'text', path });
  }
  bytes(path: string) {
    return this.ready<Uint8Array | undefined>({ type: 'bytes', path });
  }
  summarize(paths: string[]) {
    return this.ready<{ chars: number[]; titles: (string | undefined)[] }>({ type: 'summarize', paths });
  }
  search(paths: string[], query: string, limit: number) {
    return this.ready<SearchHit[]>({ type: 'search', paths, query, limit });
  }
  close() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('closed'));
    this.pending.clear();
  }
}

/** Picks the worker source in browsers and the inline one where workers are missing (tests). */
export async function openBookSource(buffer: ArrayBuffer): Promise<BookSource> {
  if (typeof Worker === 'undefined') {
    const { InlineBookSource } = await import('./book-source.ts');
    return new InlineBookSource(buffer);
  }
  return new WorkerBookSource(buffer);
}
