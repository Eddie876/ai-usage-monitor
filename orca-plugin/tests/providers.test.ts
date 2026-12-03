import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CliResult, ProcessInput, RunCli } from '../src/process.ts'
import { createAntigravityProvider, parseAntigravityUsage, supportsAgyUsage } from '../src/providers/antigravity.ts'
import { createCodexProvider, parseCodexLimits } from '../src/providers/codex.ts'
import { createCopilotProvider, parseCopilotBridge } from '../src/providers/copilot.ts'

const codexFile = 'C:\\Tools\\codex.exe'
const agyFile = 'C:\\Tools\\agy.exe'
const now = Date.UTC(2026, 11, 3)
const signal = () => new AbortController().signal
const cliResult = (output = '', code = 0, error = ''): CliResult => ({ code, output, error, stderrBytes: Buffer.byteLength(error) })
const primary = { usedPercent: 27, resetsAt: now / 1000 + 300, windowDurationMins: 300 }
const secondary = { usedPercent: 66, resetsAt: -1, windowDurationMins: 10080 }

test('Codex prefers the codex bucket and supports the legacy single-bucket shape', () => {
  const limits = { primary, secondary, planType: 'team' }
  const current = parseCodexLimits({ rateLimitsByLimitId: { codex: limits, other: {} }, rateLimits: { primary: { usedPercent: 99 } } }, now)
  const legacy = parseCodexLimits({ rateLimits: { ...limits, limitId: 'codex' } }, now)
  assert.deepEqual(current, legacy)
  assert.deepEqual(current.windows, [
    { id: 'primary', label: '目前時段', group: 'default', kind: 'metered', usedPercent: 27, resetAt: now + 300_000 },
    { id: 'secondary', label: '本週', group: 'default', kind: 'metered', usedPercent: 66, resetAt: null },
  ])
  assert.equal(current.plan, 'team')
  assert.throws(() => parseCodexLimits({ rateLimits: { ...limits, limitId: 'other' } }, now), { code: 'invalid-response' })
  assert.throws(() => parseCodexLimits({ rateLimits: { primary: { usedPercent: 101 } } }, now), { code: 'invalid-response' })
})

test('Codex waits for initialize and handles fragmented JSONL, unrelated notifications and launch fallback', async () => {
  const calls: string[] = []
  const methods: string[] = []
  let finished = false
  const run: RunCli = async (operation, path, timeout, _signal, protocol) => {
    assert.equal(operation, 'codex')
    assert.ok(timeout > 0 && timeout <= 30_000)
    calls.push(path)
    if (calls.length === 1) return cliResult('', 90)
    assert.ok(protocol)
    const io: ProcessInput = {
      send(line) { methods.push(JSON.parse(line).method) }, close() {}, finish() { finished = true },
    }
    protocol.start(io)
    protocol.receive(Buffer.from('{"method":"account/updated","params":{}}\r\n{"id":0,'), io)
    assert.deepEqual(methods, ['initialize'])
    protocol.receive(Buffer.from('"result":{}}\n'), io)
    assert.deepEqual(methods, ['initialize', 'initialized', 'account/rateLimits/read'])
    protocol.receive(Buffer.from(`${JSON.stringify({ id: 99, result: {} })}\n${JSON.stringify({ id: 1, result: { rateLimits: { primary } } })}\n`), io)
    return cliResult()
  }
  const provider = createCodexProvider(run, async function* () { yield 'C:\\Apps\\codex.exe'; yield codexFile })
  const reading = await provider.fetchUsage(signal())
  assert.deepEqual(calls, ['C:\\Apps\\codex.exe', codexFile])
  assert.equal(reading.windows.length, 1)
  assert.equal(finished, true)
})

test('Codex maps sign-out and rejects oversized or truncated JSONL', async () => {
  async function query(output: string) {
    const run: RunCli = async (_operation, _path, _timeout, _signal, protocol) => {
      assert.ok(protocol)
      const io: ProcessInput = { send() {}, close() {}, finish() {} }
      protocol.start(io)
      protocol.receive(Buffer.from(output), io)
      return cliResult()
    }
    return createCodexProvider(run, async function* () { yield codexFile }).fetchUsage(signal())
  }
  await assert.rejects(query('{"id":0,"error":{"message":"not logged in"}}\n'), { code: 'signed-out' })
  await assert.rejects(query('{"id":0,"result":{}}'), { code: 'invalid-response' })
  await assert.rejects(query('x'.repeat(64 * 1024 + 1)), { code: 'invalid-response' })
})

const agyReport = JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
  { name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 0.5 }] },
  { name: 'Gemini Models', buckets: [
    { window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-08T00:00:00Z' },
    { window: '5h', remaining_fraction: 0, reset_time: '1970-01-01T00:00:00Z' },
    { window: '5h', remaining_fraction: 1.1 }, { window: '5h', remaining_fraction: 1, disabled: true },
  ] },
] } } })

test('Antigravity keeps recognized quota groups, validates percentages and does not infer resets', () => {
  const windows = parseAntigravityUsage(agyReport, now).windows
  assert.deepEqual(windows.map((item) => [item.label, item.group, item.kind === 'metered' && item.usedPercent, item.resetAt]), [
    ['目前時段 Gemini', 'default', 100, null],
    ['本週 Gemini', 'default', 25, Date.UTC(2026, 11, 8)],
    ['本週 Claude / GPT', 'antigravity-claude-gpt', 50, null],
  ])
  assert.throws(() => parseAntigravityUsage('{"status":"SUCCESS","usage":{"total_tokens":12}}', now), { code: 'invalid-response' })
})

test('Antigravity only issues /usage after the noninteractive version gate', async () => {
  const calls: string[] = []
  let version = '1.1.10'
  const run: RunCli = async (operation, path, timeout) => {
    assert.equal(path, agyFile)
    assert.ok(timeout > 0 && timeout <= 25_000)
    calls.push(operation)
    return cliResult(operation === 'agy-version' ? version : agyReport)
  }
  const provider = createAntigravityProvider(run, async () => agyFile)
  assert.equal(provider.refreshMode, 'manual')
  assert.equal(supportsAgyUsage('1.1.11'), true)
  assert.equal(supportsAgyUsage('1.1.11-preview'), false)
  await assert.rejects(provider.fetchUsage(signal()), { code: 'unavailable' })
  assert.deepEqual(calls, ['agy-version'])
  version = '1.1.11'
  assert.equal((await provider.fetchUsage(signal())).windows.length, 3)
  assert.deepEqual(calls, ['agy-version', 'agy-version', 'agy-usage'])
})

const bridge = (observedAt = now) => ({
  version: 1, account: 'synthetic-account', plan: 'individual_pro_plus', observedAt: new Date(observedAt).toISOString(),
  resetAt: '2027-01-01T00:00:00.000Z', usedPercent: 60,
})

test('Copilot v1 keeps usage semantics and filters session errors and account labels', () => {
  const reading = parseCopilotBridge(`\uFEFF${JSON.stringify(bridge())}`, now)
  assert.equal(reading.plan, 'Pro+')
  assert.equal(reading.source, 'bridge')
  assert.deepEqual(reading.windows[0], { id: 'premium-requests', label: '本月', group: 'default', kind: 'metered', usedPercent: 60, resetAt: Date.UTC(2027, 0, 1) })
  assert.equal(Object.hasOwn(reading, 'account'), false)
  const unlimited = parseCopilotBridge(JSON.stringify({ ...bridge(), unlimited: true, usedPercent: null, resetAt: '2027-02-30T00:00:00Z', plan: 'unknown' }), now)
  assert.equal(unlimited.windows[0].kind, 'unlimited')
  assert.equal(unlimited.windows[0].resetAt, null)
  assert.equal(unlimited.plan, null)
  assert.throws(() => parseCopilotBridge(JSON.stringify(bridge(now + 60_001)), now), { code: 'invalid-response' })
  assert.throws(() => parseCopilotBridge(JSON.stringify({ version: 1, error: 'GitHub 登入已變更，正在重新確認。' }), now), { code: 'identity-changed' })
  assert.throws(() => parseCopilotBridge(JSON.stringify({ version: 1, error: '已中斷 Copilot 連接。' }), now), { code: 'signed-out' })
})

test('Copilot Adapter reads a bounded local file and never mutates it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-copilot-test-'))
  const file = join(directory, 'copilot-usage.json')
  try {
    const provider = createCopilotProvider(file)
    await assert.rejects(provider.fetchUsage(signal()), { code: 'unavailable' })
    const content = JSON.stringify(bridge())
    await writeFile(file, content)
    assert.equal((await provider.fetchUsage(signal())).observedAt, now)
    assert.equal(await readFile(file, 'utf8'), content)
    await writeFile(file, ' '.repeat(64 * 1024 + 1))
    await assert.rejects(provider.fetchUsage(signal()), { code: 'invalid-response' })
  } finally {
    await rm(file, { force: true })
    await rmdir(directory)
  }
})
