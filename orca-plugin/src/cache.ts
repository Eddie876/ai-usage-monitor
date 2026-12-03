import { asRecord, isFailureCode, parseSnapshot, providerIds } from './usage.ts'
import type { ProviderId, UsageFailureCode, UsageSnapshot } from './usage.ts'

type CacheEntry = { snapshot: UsageSnapshot | null; failure: UsageFailureCode | null }

export interface UsageCacheStorage {
  get(key: string): Promise<unknown>
  set(key: string, entry: CacheEntry): Promise<void>
  delete(key: string): Promise<void>
}

function cacheKey(id: ProviderId): string {
  return `usage-cache:v1:${id}`
}

function requiresClear(failure: UsageFailureCode | null): boolean {
  return failure === 'signed-out' || failure === 'identity-changed'
}

export class UsageCache {
  readonly #entries = new Map<ProviderId, CacheEntry>()
  readonly #storage: UsageCacheStorage

  private constructor(storage: UsageCacheStorage) {
    this.#storage = storage
  }

  static async load(storage: UsageCacheStorage): Promise<UsageCache> {
    const cache = new UsageCache(storage)
    await Promise.all(providerIds.map(async (id) => {
      try {
        const record = asRecord(await storage.get(cacheKey(id)))
        if (!record) return
        const failure = isFailureCode(record.failure) ? record.failure : null
        const snapshot = requiresClear(failure) ? null : parseSnapshot(record.snapshot, id)
        if (snapshot || failure) cache.#entries.set(id, { snapshot, failure })
      } catch {
        // One unreadable storage key does not prevent monitoring the other providers.
      }
    }))
    return cache
  }

  read(id: ProviderId): CacheEntry {
    return structuredClone(this.#entries.get(id) ?? { snapshot: null, failure: null })
  }

  async save(id: ProviderId, snapshot: UsageSnapshot): Promise<void> {
    const normalized = parseSnapshot(snapshot, id)
    if (!normalized) throw new TypeError('Invalid usage snapshot')
    await this.#write(id, { snapshot: normalized, failure: null })
  }

  async fail(id: ProviderId, failure: UsageFailureCode): Promise<void> {
    const snapshot = requiresClear(failure) ? null : this.#entries.get(id)?.snapshot ?? null
    await this.#write(id, { snapshot, failure })
  }

  async #write(id: ProviderId, entry: CacheEntry): Promise<void> {
    this.#entries.set(id, entry)
    try {
      await this.#storage.set(cacheKey(id), entry)
    } catch {
      if (requiresClear(entry.failure)) {
        // Prefer removing an obsolete snapshot to leaving it on disk without its invalidation.
        await this.#storage.delete(cacheKey(id)).catch(() => undefined)
      }
    }
  }
}
