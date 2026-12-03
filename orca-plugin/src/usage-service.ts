import type { UsageCache } from './cache.ts'
import { UsageProviderError } from './provider.ts'
import type { UsageProvider } from './provider.ts'
import type { MonitorSettings } from './settings.ts'
import { isFailureCode, isStale, parseSnapshot, providerIds } from './usage.ts'
import type { ProviderId, UsageSnapshot, UsageState } from './usage.ts'

type Flight = { controller: AbortController; result: Promise<void>; drained: Promise<void>; callers: number; finished: boolean }

function waitFor<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const abort = () => reject(signal.reason)
    const cleanup = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    promise.then((value) => { cleanup(); resolve(value) }, (error) => { cleanup(); reject(error) })
  })
}

export class UsageService {
  readonly #providers = new Map<ProviderId, UsageProvider>()
  readonly #flights = new Map<ProviderId, Flight>()
  readonly #cache: UsageCache
  readonly #now: () => number
  readonly #timeoutMs: (id: ProviderId) => number
  #settings: MonitorSettings
  #disposed = false

  constructor(
    providers: readonly UsageProvider[],
    cache: UsageCache,
    settings: MonitorSettings,
    now = Date.now,
    timeoutMs: (id: ProviderId) => number = (id) => id === 'antigravity' ? 25_000 : 30_000,
  ) {
    for (const provider of providers) {
      if (this.#providers.has(provider.id)) throw new Error(`Duplicate provider: ${provider.id}`)
      this.#providers.set(provider.id, provider)
    }
    this.#cache = cache
    this.#now = now
    this.#timeoutMs = timeoutMs
    this.#settings = { ...settings }
  }

  applySettings(settings: MonitorSettings): void {
    this.#settings = { ...settings }
    for (const [id, flight] of this.#flights) {
      if (!settings[id]) flight.controller.abort()
    }
  }

  cancel(id: ProviderId): void {
    this.#flights.get(id)?.controller.abort()
  }

  read(): UsageState[] {
    return providerIds.map((id) => this.#readProvider(id))
  }

  async refreshAutomatic(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    const automatic = providerIds.filter((id) => id !== 'antigravity' && this.#providers.get(id)?.refreshMode === 'automatic')
    await Promise.all(automatic.map((id) => this.#refresh(id, signal)))
  }

  async refreshAntigravity(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    await this.#refresh('antigravity', signal)
  }

  async dispose(): Promise<void> {
    this.#disposed = true
    for (const flight of this.#flights.values()) flight.controller.abort()
    await Promise.allSettled([...this.#flights.values()].map((flight) => flight.drained))
  }

  #readProvider(id: ProviderId): UsageState {
    const empty = { providerId: id, snapshot: null, failure: null }
    if (!this.#settings[id]) return { ...empty, status: 'disabled' }
    if (!this.#providers.has(id)) return { ...empty, status: 'unavailable' }

    const { snapshot, failure } = this.#cache.read(id)
    const now = this.#now()
    if (!snapshot || snapshot.observedAt > now + 60_000) {
      return { ...empty, failure, status: failure ? 'error' : 'empty' }
    }
    return { providerId: id, snapshot, failure, status: failure || isStale(snapshot, now) ? 'stale' : 'fresh' }
  }

  async #refresh(id: ProviderId, signal?: AbortSignal): Promise<void> {
    const provider = this.#providers.get(id)
    if (!provider || this.#disposed || !this.#settings[id]) return
    signal?.throwIfAborted()
    const flight = this.#flights.get(id) ?? this.#start(provider)
    flight.callers++
    try {
      await waitFor(flight.result, signal)
    } finally {
      flight.callers--
      if (flight.callers === 0 && !flight.finished) flight.controller.abort()
    }
  }

  #start(provider: UsageProvider): Flight {
    const controller = new AbortController()
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), this.#timeoutMs(provider.id))
    const signal = AbortSignal.any([controller.signal, deadline.signal])
    const request = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return provider.fetchUsage(signal)
    })
    const stopTimer = () => clearTimeout(timer)
    void request.then(stopTimer, stopTimer)
    const result = this.#record(provider.id, request, signal, controller.signal, deadline.signal).finally(() => {
      stopTimer()
      flight.finished = true
    })
    const drained = Promise.allSettled([request, result]).then(() => { this.#flights.delete(provider.id) })
    const flight: Flight = { controller, result, drained, callers: 0, finished: false }
    this.#flights.set(provider.id, flight)
    return flight
  }

  async #record(id: ProviderId, request: Promise<UsageSnapshot>, signal: AbortSignal, cancellation: AbortSignal, deadline: AbortSignal): Promise<void> {
    try {
      const snapshot = parseSnapshot(await waitFor(request, signal), id)
      signal.throwIfAborted()
      if (!snapshot || snapshot.observedAt > this.#now() + 60_000) throw new UsageProviderError('invalid-response')
      await this.#cache.save(id, snapshot)
    } catch (error) {
      if (cancellation.aborted) return
      const failure = deadline.aborted ? 'timeout'
        : error instanceof UsageProviderError && isFailureCode(error.code) ? error.code : 'refresh-failed'
      await this.#cache.fail(id, failure)
    }
  }
}
