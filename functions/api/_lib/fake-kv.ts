import type { Kv, KvListResult } from './kv.ts';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

/** In-memory KV for tests. Values are stored as strings or copied ArrayBuffers. */
export class FakeKv implements Kv {
  readonly store = new Map<string, { value: string | ArrayBuffer; metadata?: unknown }>();

  get(key: string, type: 'text'): Promise<string | null>;
  get(key: string, type: 'json'): Promise<unknown>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  async get(key: string, type: 'text' | 'json' | 'arrayBuffer'): Promise<unknown> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (type === 'arrayBuffer') return typeof entry.value === 'string' ? toArrayBuffer(new TextEncoder().encode(entry.value)) : entry.value.slice(0);
    const text = typeof entry.value === 'string' ? entry.value : new TextDecoder().decode(entry.value);
    return type === 'json' ? JSON.parse(text) : text;
  }
  async getWithMetadata(key: string, _type: 'arrayBuffer'): Promise<{ value: ArrayBuffer | null; metadata: unknown }> {
    const entry = this.store.get(key);
    if (!entry) return { value: null, metadata: null };
    const value: ArrayBuffer = typeof entry.value === 'string' ? toArrayBuffer(new TextEncoder().encode(entry.value)) : entry.value.slice(0);
    return { value, metadata: entry.metadata ?? null };
  }
  async put(key: string, value: string | ArrayBuffer, options?: { metadata?: unknown }) {
    this.store.set(key, { value: typeof value === 'string' ? value : value.slice(0), metadata: options?.metadata });
  }
  async delete(key: string) {
    this.store.delete(key);
  }
  async list(options: { prefix: string; cursor?: string }): Promise<KvListResult> {
    const all = [...this.store.keys()].filter((k) => k.startsWith(options.prefix)).sort();
    // Two keys per page exercises cursor handling.
    const start = options.cursor ? Number(options.cursor) : 0;
    const page = all.slice(start, start + 2);
    const next = start + 2;
    return next < all.length ? { keys: page.map((name) => ({ name })), list_complete: false, cursor: String(next) } : { keys: page.map((name) => ({ name })), list_complete: true };
  }
}
