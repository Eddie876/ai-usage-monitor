import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { UsageCache } from '../src/cache.ts'
import type { UsageCacheStorage } from '../src/cache.ts'
import { UsageProviderError } from '../src/provider.ts'
import type { UsageProvider } from '../src/provider.ts'
import { parseMonitorSettings, parsePlanLabels, parseSettingChange } from '../src/settings.ts'
import { parseSnapshot } from '../src/usage.ts'
import type { ProviderId, UsageSnapshot } from '../src/usage.ts'
import { UsageService } from '../src/usage-service.ts'

const observedAt = Date.UTC(2026, 11, 3)

function snapshot(providerId: ProviderId, source: UsageSnapshot['source'] = 'live'): UsageSnapshot {
  return {
    providerId, source, observedAt, plan: null,
    windows: [{ id: 'session', label: 'Session', group: 'default', kind: 'metered', usedPercent: 27, resetAt: null }],
  }
}

function memoryStorage() {
  const values = new Map<string, unknown>()
  const storage: UsageCacheStorage = {
    async get(key) { return values.get(key) },
    async set(key, value) { values.set(key, structuredClone(value)) },
    async delete(key) { values.delete(key) },
  }
  return { values, storage }
}

function deferredSnapshot() {
  let resolve!: (value: UsageSnapshot) => void
  const promise = new Promise<UsageSnapshot>((complete) => { resolve = complete })
  return { promise, resolve }
}

function state(service: UsageService, id: ProviderId) {
  const provider = service.read().find((item) => item.providerId === id)
  assert.ok(provider)
  return provider
}

test('normalizes known fields and distinguishes unlimited from zero used', () => {
  const { windows: [window] } = snapshot('copilot')
  const valid = { ...snapshot('copilot'), debug: 'discarded', windows: [{ ...window, kind: 'unlimited', usedPercent: 0 }] }
  assert.deepEqual(parseSnapshot(valid, 'copilot'), {
    ...snapshot('copilot'), windows: [{ id: 'session', label: 'Session', group: 'default', resetAt: null, kind: 'unlimited' }],
  })
  assert.equal(parseSnapshot(valid, 'codex'), null)
  assert.equal(parseSnapshot({ ...valid, windows: [window, window] }, 'copilot'), null)
  assert.equal(parseSnapshot({ ...valid, windows: [{ ...window, usedPercent: 101 }] }, 'copilot'), null)
  assert.equal(parseSnapshot({ ...valid, windows: [{ ...window, resetAt: NaN }] }, 'copilot'), null)
  assert.deepEqual(parseSnapshot({ ...valid, windows: [{ ...window, usedPercent: 0 }] }, 'copilot')?.windows,
    [{ ...window, usedPercent: 0 }])
})

test('settings preserve independent flags and reject undeclared writes', () => {
  const settings = parseMonitorSettings({ claude: false, codex: 'false', antigravityClaudeGpt: false, other: true })
  assert.deepEqual(settings, { claude: false, codex: true, antigravity: true, copilot: true, claudeFable: true, antigravityClaudeGpt: false })
  assert.deepEqual(parseSettingChange({ key: 'claudeFable', enabled: false }), { key: 'claudeFable', enabled: false })
  assert.equal(parseSettingChange({ key: 'constructor', enabled: false }), null)
  assert.equal(parseSettingChange({ key: 'claude', enabled: 'false' }), null)
  assert.deepEqual(parsePlanLabels({ claudePlan: ' Team ', antigravityPlan: 'Pro', codexPlan: 'Free' }), { claude: 'Team', antigravity: 'Pro' })
  assert.deepEqual(parsePlanLabels({ claudePlan: 'Team\nPro', antigravityPlan: '' }), {})
  assert.deepEqual(parseSettingChange({ key: 'claudePlan', label: ' Team ' }), { key: 'claudePlan', label: 'Team' })
  assert.deepEqual(parseSettingChange({ key: 'antigravityPlan', label: '' }), { key: 'antigravityPlan', label: '' })
  assert.equal(parseSettingChange({ key: 'claudePlan', label: 'x'.repeat(33) }), null)
})

test('cache restores valid readings, ignores corrupt records, and keeps only allowlisted fields', async () => {
  const { storage, values } = memoryStorage()
  const cache = await UsageCache.load(storage)
  const reading = { ...snapshot('codex'), internal: 'ignored' }
  await cache.save('codex', reading)
  await cache.fail('codex', 'rate-limited')
  values.set('usage-cache:v1:copilot', { snapshot: snapshot('claude'), failure: 'unknown error' })
  values.set('usage-cache:v1:claude', { snapshot: snapshot('claude'), failure: 'signed-out' })
  const restored = await UsageCache.load(storage)
  assert.deepEqual(restored.read('codex'), { snapshot: snapshot('codex'), failure: 'rate-limited' })
  assert.deepEqual(restored.read('copilot'), { snapshot: null, failure: null })
  assert.deepEqual(restored.read('claude'), { snapshot: null, failure: 'signed-out' })
  await restored.fail('codex', 'identity-changed')
  assert.deepEqual((await UsageCache.load(storage)).read('codex'), { snapshot: null, failure: 'identity-changed' })
})

test('cache write rejection does not lose memory state and identity invalidation attempts deletion', async () => {
  const { storage, values } = memoryStorage()
  values.set('usage-cache:v1:codex', { snapshot: snapshot('codex'), failure: null })
  storage.set = async () => { throw new Error('disk unavailable') }
  const cache = await UsageCache.load(storage)
  await cache.fail('codex', 'rate-limited')
  assert.deepEqual(cache.read('codex'), { snapshot: snapshot('codex'), failure: 'rate-limited' })
  await cache.fail('codex', 'signed-out')
  assert.equal(values.has('usage-cache:v1:codex'), false)
  assert.deepEqual(cache.read('codex'), { snapshot: null, failure: 'signed-out' })
})

test('global refresh excludes Antigravity and disabled providers while failures stay isolated', async () => {
  const { storage } = memoryStorage()
  const calls: ProviderId[] = []
  const adapters = (['codex', 'copilot', 'claude', 'antigravity'] as const).map<UsageProvider>((id) => ({
    id, refreshMode: 'automatic',
    async fetchUsage() {
      calls.push(id)
      if (id === 'claude') throw new Error('raw provider error')
      return snapshot(id)
    },
  }))
  const service = new UsageService(adapters, await UsageCache.load(storage), parseMonitorSettings({ copilot: false }), () => observedAt)
  await service.refreshAutomatic()
  assert.deepEqual(calls, ['claude', 'codex'])
  assert.equal(state(service, 'codex').status, 'fresh')
  assert.deepEqual(state(service, 'claude'), { providerId: 'claude', status: 'error', snapshot: null, failure: 'refresh-failed' })
  assert.equal(state(service, 'copilot').status, 'disabled')
  assert.equal(state(service, 'antigravity').status, 'empty')
  await service.refreshAntigravity()
  assert.deepEqual(calls, ['claude', 'codex', 'antigravity'])
  await service.dispose()
})

test('computes history and bridge staleness and marks reported resets with a fake clock', async () => {
  const { storage } = memoryStorage()
  const cache = await UsageCache.load(storage)
  const snapshots = [snapshot('claude', 'history'), snapshot('copilot', 'bridge'), snapshot('codex')]
  snapshots[2].windows[0].resetAt = observedAt + 60_000
  const adapters = snapshots.map<UsageProvider>((reading) => ({ id: reading.providerId, refreshMode: 'automatic', async fetchUsage() { return reading } }))
  let now = observedAt
  const service = new UsageService(adapters, cache, parseMonitorSettings(null), () => now)
  await service.refreshAutomatic()
  assert.equal(state(service, 'codex').status, 'fresh')
  now += 60_000
  assert.equal(state(service, 'codex').status, 'stale')
  now = observedAt + 5 * 60_000 + 1
  assert.equal(state(service, 'copilot').status, 'stale')
  assert.equal(state(service, 'claude').status, 'fresh')
  now = observedAt + 30 * 60_000 + 1
  assert.equal(state(service, 'claude').status, 'stale')
  await service.dispose()
})

test('shares concurrent refreshes while a cancelled caller cannot cancel another caller', async () => {
  const { storage } = memoryStorage()
  const pending = deferredSnapshot()
  let count = 0
  let requestSignal: AbortSignal | undefined
  const adapter: UsageProvider = {
    id: 'codex', refreshMode: 'automatic', fetchUsage(signal) { count++; requestSignal = signal; return pending.promise },
  }
  const service = new UsageService([adapter], await UsageCache.load(storage), parseMonitorSettings(null), () => observedAt)
  const first = new AbortController()
  const cancelled = service.refreshAutomatic(first.signal)
  const other = service.refreshAutomatic()
  await setImmediate()
  first.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.equal(requestSignal?.aborted, false)
  pending.resolve(snapshot('codex'))
  await other
  assert.equal(count, 1)
  assert.equal(state(service, 'codex').status, 'fresh')
  await service.dispose()
})

test('discarded results cannot overwrite the cache after a rapid disable and re-enable', async () => {
  const { storage } = memoryStorage()
  const pending = deferredSnapshot()
  let count = 0
  let requestSignal: AbortSignal | undefined
  const adapter: UsageProvider = {
    id: 'codex', refreshMode: 'automatic', fetchUsage(signal) {
      count++
      requestSignal = signal
      return count === 1 ? pending.promise : Promise.resolve(snapshot('codex'))
    },
  }
  const service = new UsageService([adapter], await UsageCache.load(storage), parseMonitorSettings(null), () => observedAt)
  const first = service.refreshAutomatic()
  await setImmediate()
  service.applySettings(parseMonitorSettings({ codex: false }))
  assert.equal(requestSignal?.aborted, true)
  assert.equal(state(service, 'codex').status, 'disabled')
  service.applySettings(parseMonitorSettings(null))
  await service.refreshAutomatic()
  assert.equal(count, 1)
  pending.resolve(snapshot('codex'))
  await first
  await setImmediate()
  assert.equal(state(service, 'codex').status, 'empty')
  await service.refreshAutomatic()
  assert.equal(count, 2)
  assert.equal(state(service, 'codex').status, 'fresh')
  await service.dispose()
})

test('cancelling the only caller aborts the adapter without recording a failure', async () => {
  const { storage } = memoryStorage()
  const pending = deferredSnapshot()
  let requestSignal: AbortSignal | undefined
  const adapter: UsageProvider = {
    id: 'codex', refreshMode: 'automatic', fetchUsage(signal) { requestSignal = signal; return pending.promise },
  }
  const service = new UsageService([adapter], await UsageCache.load(storage), parseMonitorSettings(null), () => observedAt)
  const caller = new AbortController()
  const refresh = service.refreshAutomatic(caller.signal)
  await setImmediate()
  caller.abort()
  await assert.rejects(refresh, { name: 'AbortError' })
  assert.equal(requestSignal?.aborted, true)
  pending.resolve(snapshot('codex'))
  await service.dispose()
  assert.deepEqual(state(service, 'codex'), { providerId: 'codex', status: 'empty', snapshot: null, failure: null })
})

test('timeout keeps a stale snapshot and does not allow overlap with a draining adapter', async () => {
  const { storage } = memoryStorage()
  const cache = await UsageCache.load(storage)
  await cache.save('codex', snapshot('codex'))
  const pending = deferredSnapshot()
  let requestSignal: AbortSignal | undefined
  let count = 0
  const adapter: UsageProvider = {
    id: 'codex', refreshMode: 'automatic', fetchUsage(signal) { count++; requestSignal = signal; return pending.promise },
  }
  const service = new UsageService([adapter], cache, parseMonitorSettings(null), () => observedAt, () => 25)
  await service.refreshAutomatic()
  assert.equal(requestSignal?.aborted, true)
  assert.deepEqual(state(service, 'codex'), { providerId: 'codex', status: 'stale', snapshot: snapshot('codex'), failure: 'timeout' })
  await service.refreshAutomatic()
  assert.equal(count, 1)
  pending.resolve(snapshot('codex'))
  await service.dispose()
  assert.equal(state(service, 'codex').failure, 'timeout')
})

test('a rejected identity clears the current reading and persists the invalidation', async () => {
  const { storage } = memoryStorage()
  const cache = await UsageCache.load(storage)
  await cache.save('copilot', snapshot('copilot', 'bridge'))
  const adapter: UsageProvider = {
    id: 'copilot', refreshMode: 'automatic', async fetchUsage() { throw new UsageProviderError('identity-changed') },
  }
  const service = new UsageService([adapter], cache, parseMonitorSettings(null), () => observedAt)
  await service.refreshAutomatic()
  assert.deepEqual(state(service, 'copilot'), { providerId: 'copilot', status: 'error', snapshot: null, failure: 'identity-changed' })
  assert.deepEqual((await UsageCache.load(storage)).read('copilot'), { snapshot: null, failure: 'identity-changed' })
  await service.dispose()
})

test('keeps the previous reading when an adapter supplies a future or mismatched snapshot', async () => {
  const { storage } = memoryStorage()
  const cache = await UsageCache.load(storage)
  await cache.save('codex', snapshot('codex'))
  let reading = { ...snapshot('codex'), observedAt: observedAt + 60_001 }
  const adapter: UsageProvider = { id: 'codex', refreshMode: 'automatic', async fetchUsage() { return reading } }
  const service = new UsageService([adapter], cache, parseMonitorSettings(null), () => observedAt)
  await service.refreshAutomatic()
  assert.deepEqual(state(service, 'codex'), { providerId: 'codex', status: 'stale', snapshot: snapshot('codex'), failure: 'invalid-response' })
  reading = snapshot('claude')
  await service.refreshAutomatic()
  assert.equal(state(service, 'codex').failure, 'invalid-response')
  reading = snapshot('codex')
  await service.refreshAutomatic()
  assert.equal(state(service, 'codex').status, 'fresh')
  await service.dispose()
})
