import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunCli } from '../src/process.ts'
import { UsageProviderError } from '../src/provider.ts'
import type { UsageProvider } from '../src/provider.ts'
import { createOrcaClaudeProvider, parseOrcaClaude } from '../src/providers/orca-claude.ts'
import { isObservationStale } from '../src/usage.ts'
import type { UsageSnapshot } from '../src/usage.ts'

const now = Date.now()
const executable = 'C:\\Tools\\Orca\\resources\\bin\\orca.exe'
const account = (accountId: string) => ({ accountId, runtime: 'host', wslDistro: null })
const window = (usedPercent: number, resetsAt: number | null) => ({ usedPercent, resetsAt, resetDescription: 'ignored' })
const initial = {
  provider: 'claude', status: 'ok', error: null, updatedAt: now - 60_000, planType: 'team',
  session: window(0, now + 10_000), weekly: window(71.5, now + 120_000), fableWeekly: window(20, null),
  usageMetadata: { readingAccount: account('sample-account') },
}
const payload = (reading: unknown) => JSON.stringify({
  ok: true,
  result: { claude: { accounts: [{ email: 'synthetic@example.invalid' }] }, rateLimits: { claude: reading } },
})
const missingLogin = {
  provider: 'claude', status: 'unavailable', error: 'No subscription plan — API key billing',
  updatedAt: now, session: null, weekly: null,
  usageMetadata: { failureKind: 'missing-credentials', attemptedAccount: account('sample-account') },
}
const cachedHistory: UsageSnapshot = {
  providerId: 'claude', source: 'history', observedAt: now - 1800_000, plan: null,
  windows: [{ id: 'fh', label: '目前時段', group: 'default', kind: 'metered', usedPercent: 62, resetAt: null }],
}
const signal = new AbortController().signal

test('normalizes Orca quota with original timestamps and reports Fable independently', () => {
  const reading = parseOrcaClaude(payload(initial), now)
  assert.ok('snapshot' in reading)
  assert.deepEqual(reading.snapshot, {
    providerId: 'claude', source: 'orca', observedAt: initial.updatedAt, plan: 'team',
    windows: [
      { id: 'session', label: '目前時段', group: 'default', kind: 'metered', usedPercent: 0, resetAt: now + 10_000 },
      { id: 'weekly', label: '本週', group: 'default', kind: 'metered', usedPercent: 71.5, resetAt: now + 120_000 },
      { id: 'fableWeekly', label: '本週 Fable', group: 'claude-fable', kind: 'metered', usedPercent: 20, resetAt: null },
    ],
  })
  assert.doesNotMatch(JSON.stringify(reading.snapshot), /synthetic@example|sample-account|ignored/)
  assert.equal(isObservationStale(reading.snapshot, initial.updatedAt + 30 * 60_000), false)
  assert.equal(isObservationStale(reading.snapshot, initial.updatedAt + 30 * 60_000 + 1), true)
})

test('validates CLI success, in-flight windows, and account attribution', () => {
  assert.throws(() => parseOrcaClaude('invalid JSON', now), { code: 'invalid-response' })
  assert.deepEqual(parseOrcaClaude(payload(null), now), { scope: null, failure: 'unavailable' })
  assert.deepEqual(parseOrcaClaude(payload({ ...initial, status: 'fetching' }), now), parseOrcaClaude(payload(initial), now))
  assert.ok('failure' in parseOrcaClaude(payload({ ...initial, updatedAt: now + 61_000 }), now))
  const mixed = parseOrcaClaude(payload({
    ...initial, usageMetadata: { ...initial.usageMetadata, attemptedAccount: account('new-account') },
  }), now)
  assert.ok('failure' in mixed)
  assert.equal(mixed.failure, 'identity-changed')
})

test('prefers Orca, falls back for missing login, and clears readings on a known account change', async () => {
  let reply = payload(initial)
  let calls = 0
  const run: RunCli = async (operation, path, timeout, received) => {
    assert.deepEqual([operation, path, timeout, received], ['orca-accounts', executable, 8000, signal])
    return { code: 0, output: reply, error: '', stderrBytes: 0 }
  }
  const fallback: UsageProvider = { id: 'claude', refreshMode: 'automatic', async fetchUsage() { calls++; return cachedHistory } }
  const provider = createOrcaClaudeProvider(run, async () => executable, fallback)
  assert.equal((await provider.fetchUsage(signal)).source, 'orca')
  assert.equal(calls, 0)
  reply = payload(missingLogin)
  assert.equal(await provider.fetchUsage(signal), cachedHistory)
  assert.equal(calls, 1)
  reply = payload({ ...missingLogin, usageMetadata: { failureKind: 'missing-credentials', attemptedAccount: account('new-account') } })
  await assert.rejects(provider.fetchUsage(signal), { code: 'identity-changed' })
  assert.equal(calls, 1)
  const limited = { ...initial, status: 'error', error: 'raw private details', usageMetadata: { failureKind: 'rate-limited' } }
  reply = payload(limited)
  const kept = await provider.fetchUsage(signal)
  assert.equal(kept.source, 'orca')
  assert.deepEqual(kept.windows.map((item) => item.kind === 'metered' ? item.usedPercent : null), [0, 71.5, 20])
  reply = payload({ ...limited, session: null, weekly: null, fableWeekly: null })
  await assert.rejects(provider.fetchUsage(signal), { code: 'rate-limited', message: 'rate-limited' })
  assert.equal(calls, 1)
})

test('reports missing subscription without history and does not mask timeout or cancellation', async () => {
  const history: UsageProvider = {
    id: 'claude', refreshMode: 'automatic',
    async fetchUsage() { throw new UsageProviderError('unavailable') },
  }
  const absent = createOrcaClaudeProvider(async () => ({
    code: 0, output: payload(missingLogin), error: '', stderrBytes: 0,
  }), async () => executable, history)
  await assert.rejects(absent.fetchUsage(signal), { code: 'signed-out' })
  const timed = createOrcaClaudeProvider(async () => ({
    code: 91, output: '', error: '', stderrBytes: 0,
  }), async () => executable, history)
  await assert.rejects(timed.fetchUsage(signal), { code: 'timeout' })
  await assert.rejects(timed.fetchUsage(AbortSignal.abort()), { name: 'AbortError' })
})
