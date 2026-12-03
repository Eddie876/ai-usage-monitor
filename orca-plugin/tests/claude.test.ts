import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { UsageCache } from '../src/cache.ts'
import { createClaudeProvider } from '../src/providers/claude.ts'
import { parseMonitorSettings } from '../src/settings.ts'
import { UsageService } from '../src/usage-service.ts'

async function fixture(context: TestContext) {
  const parent = await realpath(tmpdir())
  const root = await mkdtemp(join(parent, 'orca-claude-test-'))
  context.after(async () => {
    const directory = await realpath(root)
    assert.equal(dirname(directory), parent)
    assert.equal(directory, root)
    await rm(directory, { recursive: true })
  })
  const roaming = join(root, 'roaming')
  const local = join(root, 'local')
  const classic = join(roaming, 'Claude', 'plan-usage-history.json')
  const standalone = join(local, 'Claude-Data', 'claude_pzs8sxrjxfjjc', 'plan-usage-history.json')
  const msix = join(local, 'Packages', 'Claude_fixture', 'LocalCache', 'Roaming', 'Claude', 'plan-usage-history.json')
  return { roots: { roaming, local }, classic, standalone, msix, provider: createClaudeProvider({ roaming, local }) }
}

async function writeHistory(path: string, samples: unknown[], modifiedAt?: number): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  const json = JSON.stringify({ samples })
  await writeFile(path, json)
  if (modifiedAt !== undefined) await utimes(path, modifiedAt / 1000, modifiedAt / 1000)
  return json
}

const signal = new AbortController().signal

test('Claude selects the newest file from the three Desktop layouts and reads the latest quota sample', async (context) => {
  const { classic, msix, standalone, provider } = await fixture(context)
  const now = Date.now()
  await writeHistory(classic, [{ t: now, u: { fh: 80 } }], now - 4000)
  await writeHistory(standalone, [{ t: now, u: { fh: 90 } }], now - 2000)
  const json = await writeHistory(msix, [
    { t: now - 1000, org: 'scope-a', u: { fh: 0, sd: 26, fable: 80 }, plan: 'Team', resetsAt: now + 1000 },
    { t: now - 2000, org: 'scope-a', u: { fh: 13, sd: 12 } },
    { t: 'invalid', u: { fh: 92 } },
  ], now)
  await mkdir(join(dirname(msix), 'config.json'))
  await mkdir(join(dirname(msix), 'Local State'))

  const result = await provider.fetchUsage(signal)
  assert.deepEqual(result, {
    providerId: 'claude', source: 'history', observedAt: now - 1000, plan: null,
    windows: [
      { id: 'fh', label: '目前時段', group: 'default', kind: 'metered', usedPercent: 0, resetAt: null },
      { id: 'sd', label: '本週', group: 'default', kind: 'metered', usedPercent: 26, resetAt: null },
    ],
  })
  assert.equal(await readFile(msix, 'utf8'), json)
  await writeHistory(msix, [
    { t: now - 1000, org: 'scope-a', u: { fh: 0, sd: 26 } },
    { t: now, org: 'scope-a', u: { fh: 35, sd: 47 } },
  ], now)
  const updated = await provider.fetchUsage(signal)
  assert.equal(updated.observedAt, now)
  assert.deepEqual(updated.windows.map((window) => window.kind === 'metered' && window.usedPercent), [35, 47])
  await utimes(standalone, (now + 2000) / 1000, (now + 2000) / 1000)
  const fallback = await provider.fetchUsage(signal)
  assert.deepEqual(fallback.windows.map((window) => [window.id, window.kind === 'metered' && window.usedPercent]), [['fh', 90]])
})

test('missing, cancelled, oversized and malformed history is reported without falling back to an older file', async (context) => {
  const { classic, standalone, provider } = await fixture(context)
  const now = Date.now()
  await assert.rejects(provider.fetchUsage(signal), { code: 'unavailable' })
  await assert.rejects(provider.fetchUsage(AbortSignal.abort()), { name: 'AbortError' })
  await writeHistory(classic, [{ t: now, u: { fh: 20 } }], now - 2000)
  await writeHistory(standalone, [], now)
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
  await writeFile(standalone, Buffer.alloc(4 * 1024 * 1024 + 1, ' '))
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
  await writeFile(standalone, Buffer.from([0x7b, 0xff, 0x7d]))
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
  await writeFile(standalone, '{')
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
})

test('Claude retains valid individual windows without inferring any values', async (context) => {
  const { classic, provider } = await fixture(context)
  const now = Date.now()
  await writeHistory(classic, [{ t: now, u: { fh: 101, sd: 100 } }])
  assert.deepEqual((await provider.fetchUsage(signal)).windows, [
    { id: 'sd', label: '本週', group: 'default', kind: 'metered', usedPercent: 100, resetAt: null },
  ])
  await writeHistory(classic, [{ t: now - 1000, u: { fh: 10 } }, { t: now, u: { fh: '20', sd: -1 } }])
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
  await writeHistory(classic, [{ t: now - 1000, u: { fh: 20 } }, { t: now + 120_000, u: { fh: 30 } }])
  await assert.rejects(provider.fetchUsage(signal), { code: 'invalid-response' })
})

test('a newer organization marker blocks old quota even in a new Worker', async (context) => {
  const { classic, roots, provider } = await fixture(context)
  const now = Date.now()
  const old = { t: now - 2000, org: 'scope-a', u: { fh: 20 } }
  await writeHistory(classic, [old, { t: now - 1000, org: 'scope-b' }])
  await assert.rejects(provider.fetchUsage(signal), { code: 'identity-changed' })
  await assert.rejects(createClaudeProvider(roots).fetchUsage(signal), { code: 'identity-changed' })
  await writeHistory(classic, [old, { t: now - 1000, org: 'scope-b', u: { sd: 40 } }])
  assert.deepEqual((await provider.fetchUsage(signal)).windows.map((window) => window.id), ['sd'])
})

test('Claude retains same-organization failures, but a detected identity switch clears the cache', async (context) => {
  const { classic, provider } = await fixture(context)
  const now = Date.now()
  const store = new Map<string, unknown>()
  const cache = await UsageCache.load({
    async get(key) { return store.get(key) },
    async set(key, entry) { store.set(key, entry) },
    async delete(key) { store.delete(key) },
  })
  const service = new UsageService([provider], cache, parseMonitorSettings({}), () => now)
  context.after(() => service.dispose())
  const state = () => service.read().find(({ providerId }) => providerId === 'claude')

  await writeHistory(classic, [{ t: now - (30 * 60_000 + 1), org: 'scope-a', u: { fh: 20 } }])
  await service.refreshAutomatic()
  assert.equal(state()?.status, 'stale')
  assert.equal(state()?.failure, null)

  await writeHistory(classic, [{ t: now - 2000, org: 'SCOPE-A', u: {} }])
  await service.refreshAutomatic()
  assert.equal(state()?.status, 'stale')
  assert.equal(state()?.failure, 'invalid-response')
  assert.ok(state()?.snapshot)

  await writeHistory(classic, [{ t: now - 1000, org: 'scope-b', u: {} }])
  await service.refreshAutomatic()
  assert.deepEqual(state(), { providerId: 'claude', status: 'error', snapshot: null, failure: 'identity-changed' })
  assert.deepEqual(store.get('usage-cache:v1:claude'), { snapshot: null, failure: 'identity-changed' })
})
