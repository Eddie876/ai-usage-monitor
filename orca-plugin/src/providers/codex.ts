import { createCliRunner } from '../process.ts'
import type { ProcessInput, RunCli } from '../process.ts'
import { UsageProviderError } from '../provider.ts'
import type { UsageProvider } from '../provider.ts'
import { asRecord } from '../usage.ts'
import type { UsageFailureCode, UsageSnapshot, UsageWindow } from '../usage.ts'
import { isPercent, parseJson, sourceText } from './input.ts'
import { codexExecutables } from './windows.ts'

type Executables = (signal: AbortSignal) => AsyncIterable<string>

export function parseCodexLimits(value: unknown, observedAt: number): UsageSnapshot {
  const result = asRecord(value)
  const groups = asRecord(result?.rateLimitsByLimitId)
  const fallback = asRecord(result?.rateLimits)
  const limits = groups && Object.hasOwn(groups, 'codex')
    ? asRecord(groups.codex)
    : fallback && (fallback.limitId == null || fallback.limitId === 'codex') ? fallback : undefined
  if (!limits) throw new UsageProviderError('invalid-response')

  const windows: UsageWindow[] = []
  for (const id of ['primary', 'secondary']) {
    const window = asRecord(limits[id])
    if (!window || !isPercent(window.usedPercent)) continue
    const reset = window.resetsAt
    const resetAt = typeof reset === 'number' && Number.isSafeInteger(reset) && reset > 0 && reset <= 8.64e12 ? reset * 1000 : null
    const weekly = typeof window.windowDurationMins === 'number' && Number.isInteger(window.windowDurationMins) && window.windowDurationMins >= 10080
    windows.push({ id, label: weekly ? '本週' : '目前時段', group: 'default', kind: 'metered', usedPercent: window.usedPercent, resetAt })
  }
  if (!windows.length) throw new UsageProviderError('invalid-response')
  return { providerId: 'codex', source: 'live', observedAt, plan: sourceText(limits.planType), windows }
}

function codexFailure(error: unknown): UsageFailureCode {
  const message = typeof error === 'string' ? error : asRecord(error)?.message
  if (typeof message === 'string' && /not logged in|authentication required|login required|not authenticated/i.test(message)) return 'signed-out'
  return 'refresh-failed'
}

function codexProtocol() {
  let pending = Buffer.alloc(0)
  let stage: 'initialize' | 'limits' | 'done' = 'initialize'
  let response: { value: unknown } | { failure: UsageFailureCode } | undefined

  function receive(chunk: Buffer, input: ProcessInput): void {
    if (stage === 'done') return
    pending = Buffer.concat([pending, chunk])
    let newline = pending.indexOf(10)
    while (newline >= 0) {
      if (newline > 64 * 1024) throw new UsageProviderError('invalid-response')
      const line = pending.subarray(0, newline).toString('utf8').trim()
      pending = pending.subarray(newline + 1)
      newline = pending.indexOf(10)
      if (!line) continue
      const message = asRecord(parseJson(line))
      if (!message) throw new UsageProviderError('invalid-response')
      if (typeof message.method === 'string' || message.id !== (stage === 'initialize' ? 0 : 1)) continue
      if (Object.hasOwn(message, 'error')) response = { failure: codexFailure(message.error) }
      else if (!asRecord(message.result)) response = { failure: 'invalid-response' }
      else if (stage === 'limits') response = { value: message.result }
      else {
        stage = 'limits'
        input.send(JSON.stringify({ method: 'initialized' }))
        input.send(JSON.stringify({ method: 'account/rateLimits/read', id: 1 }))
      }
      if (response) {
        stage = 'done'
        input.finish()
        return
      }
    }
    if (pending.length > 64 * 1024) throw new UsageProviderError('invalid-response')
  }

  return {
    start(input: ProcessInput) {
      input.send(JSON.stringify({ method: 'initialize', id: 0, params: { clientInfo: { name: 'ai-usage-monitor-orca', version: '0.1.0' } } }))
    },
    receive,
    result: () => response,
    incomplete: () => pending.length > 0,
  }
}

export function createCodexProvider(run: RunCli = createCliRunner(), executables: Executables = codexExecutables): UsageProvider {
  return {
    id: 'codex', refreshMode: 'automatic',
    async fetchUsage(signal) {
      const deadline = performance.now() + 30_000
      for await (const executable of executables(signal)) {
        signal.throwIfAborted()
        const duration = Math.ceil(deadline - performance.now())
        if (duration <= 0) throw new UsageProviderError('timeout')
        const protocol = codexProtocol()
        const result = await run('codex', executable, duration, signal, protocol)
        if (result.code === 90) continue
        if (result.code === 91) throw new UsageProviderError('timeout')
        if (result.code === 93) throw new UsageProviderError('invalid-response')
        const response = protocol.result()
        if (response && 'failure' in response) throw new UsageProviderError(response.failure)
        if (response) return parseCodexLimits(response.value, Date.now())
        if (protocol.incomplete()) throw new UsageProviderError('invalid-response')
        throw new UsageProviderError(codexFailure(result.error))
      }
      throw new UsageProviderError('unavailable')
    },
  }
}
