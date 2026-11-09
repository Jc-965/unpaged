/// <reference lib="webworker" />
/**
 * Web Worker that owns the unzipped EPUB for one reading session.
 * Protocol: the main thread posts {id, type, ...} and receives {id, ok, result} or {id, ok: false, error}.
 */
import { strFromU8, unzipSync } from 'fflate';
import { lookup, sourceOps } from './book-source.ts';

export type WorkerRequest =
  | { id: number; type: 'open'; buffer: ArrayBuffer }
  | { id: number; type: 'paths' }
  | { id: number; type: 'text'; path: string }
  | { id: number; type: 'bytes'; path: string }
  | { id: number; type: 'summarize'; paths: string[] }
  | { id: number; type: 'search'; paths: string[]; query: string; limit: number };

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

let files: Record<string, Uint8Array> = {};

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    switch (msg.type) {
      case 'open':
        files = unzipSync(new Uint8Array(msg.buffer));
        reply(msg.id, Object.keys(files).length);
        break;
      case 'paths':
        reply(msg.id, Object.keys(files));
        break;
      case 'text': {
        const b = lookup(files, msg.path);
        reply(msg.id, b ? strFromU8(b) : undefined);
        break;
      }
      case 'bytes': {
        const b = lookup(files, msg.path);
        if (!b) {
          reply(msg.id, undefined);
        } else {
          // Copy so the worker keeps its own buffer for later requests.
          const copy = b.slice();
          ctx.postMessage({ id: msg.id, ok: true, result: copy } satisfies WorkerResponse, [copy.buffer]);
        }
        break;
      }
      case 'summarize':
        reply(msg.id, sourceOps.summarize(files, msg.paths));
        break;
      case 'search':
        reply(msg.id, sourceOps.search(files, msg.paths, msg.query, msg.limit));
        break;
    }
  } catch (err) {
    ctx.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse);
  }
};

function reply(id: number, result: unknown) {
  ctx.postMessage({ id, ok: true, result } satisfies WorkerResponse);
}
