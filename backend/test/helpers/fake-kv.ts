// An in-memory Workers KV stand-in with what the OAuth library uses: get (text or json), put with
// expirationTtl and metadata, delete, and list by prefix with cursor pages. Expiry is honoured
// against Date.now(), so tests with fake timers see keys lapse.

type StoredValue = { value: string; expiresAtMs: number | null; metadata: unknown };

export function makeFakeKv() {
  const entries = new Map<string, StoredValue>();
  let writeCount = 0;

  function liveEntry(key: string): StoredValue | undefined {
    const stored = entries.get(key);
    if (stored === undefined) {
      return undefined;
    }
    if (stored.expiresAtMs !== null && stored.expiresAtMs <= Date.now()) {
      entries.delete(key);
      return undefined;
    }
    return stored;
  }

  async function get(key: string, options?: { type?: string } | string) {
    const stored = liveEntry(key);
    if (stored === undefined) {
      return null;
    }
    const type = typeof options === "string" ? options : options?.type;
    if (type === "json") {
      return JSON.parse(stored.value);
    }
    return stored.value;
  }

  async function put(key: string, value: string | ArrayBuffer, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }) {
    writeCount += 1;
    const text = typeof value === "string" ? value : new TextDecoder().decode(value);
    let expiresAtMs: number | null = null;
    if (options?.expirationTtl !== undefined) {
      expiresAtMs = Date.now() + options.expirationTtl * 1000;
    } else if (options?.expiration !== undefined) {
      expiresAtMs = options.expiration * 1000;
    }
    entries.set(key, { value: text, expiresAtMs, metadata: options?.metadata ?? null });
  }

  async function remove(key: string) {
    entries.delete(key);
  }

  async function list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 1000;
    const start = options.cursor === undefined ? 0 : Number(options.cursor);
    const matching = Array.from(entries.keys()).filter(function startsWithPrefix(key) {
      return key.startsWith(prefix) && liveEntry(key) !== undefined;
    });
    matching.sort();
    const page = matching.slice(start, start + limit);
    const keys = page.map(function describeKey(name) {
      const stored = entries.get(name) as StoredValue;
      const expiration = stored.expiresAtMs === null ? undefined : Math.floor(stored.expiresAtMs / 1000);
      return { name, expiration, metadata: stored.metadata ?? undefined };
    });
    const nextStart = start + page.length;
    const listComplete = nextStart >= matching.length;
    return { keys, list_complete: listComplete, cursor: listComplete ? undefined : String(nextStart) };
  }

  function keys(): string[] {
    return Array.from(entries.keys()).filter(function isLive(key) {
      return liveEntry(key) !== undefined;
    });
  }

  function writes(): number {
    return writeCount;
  }

  return { get, put, delete: remove, list, keys, writes };
}

export type FakeKv = ReturnType<typeof makeFakeKv>;
