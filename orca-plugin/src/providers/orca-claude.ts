import { createCliRunner } from '../process.ts'
import type { RunCli } from '../process.ts'
import { UsageProviderError } from '../provider.ts'
import type { UsageProvider } from '../provider.ts'
import { asRecord, isTimestamp } from '../usage.ts'
import type { UsageFailureCode, UsageSnapshot, UsageWindow } from '../usage.ts'
import { createClaudeProvider } from './claude.ts'
import { isPercent, parseJson, sourceText } from './input.ts'
import { orcaExecutable } from './windows.ts'

type Locator = (signal: AbortSignal) => Promise<string | undefined>
type Reading = { scope: string | null } & ({ snapshot: UsageSnapshot } | { failure: UsageFailureCode })

function accountScope(value: unknown): string | null {
  const account = asRecord(value)
  if (account?.runtime !== 'host' && account?.runtime !== 'wsl') return null
  const id = account.accountId === null ? null : sourceText(account.accountId)
  if (account.accountId !== null && !id) return null
  const distro = account.runtime === 'wsl' ? sourceText(account.wslDistro) : null
  if (account.runtime === 'wsl' && !distro) return null
  return JSON.stringify([account.runtime, distro, id])
}

function claudeFailure(status: unknown, kind: unknown): UsageFailureCode {
  switch (kind) {
    case 'missing-credentials':
    case 'stale-token':
    case 'refreshable-credentials-without-token':
    case 'delegated-refresh-required':
    case 'missing-scope':
    case 'no-subscription': return 'signed-out'
    case 'rate-limited': return 'rate-limited'
    case 'parse': return 'invalid-response'
    default: return status === 'unavailable' || status === 'idle' ? 'unavailable' : 'refresh-failed'
  }
}

export function parseOrcaClaude(text: string, now: number): Reading {
  const envelope = asRecord(parseJson(text))
  if (envelope?.ok === false) return { scope: null, failure: 'unavailable' }
  const limits = asRecord(asRecord(envelope?.result)?.rateLimits)
  if (envelope?.ok !== true || !limits) return { scope: null, failure: 'invalid-response' }
  if (limits.claude === null) return { scope: null, failure: 'unavailable' }
  const claude = asRecord(limits.claude)
  if (claude?.provider !== 'claude') return { scope: null, failure: 'invalid-response' }

  const metadata = asRecord(claude.usageMetadata)
  const readingScope = accountScope(metadata?.readingAccount)
  const attemptedScope = accountScope(metadata?.attemptedAccount)
  // Orca keeps the last good windows while rate-limited; showing them beats falling back to older Desktop history.
  const rateLimited = metadata?.failureKind === 'rate-limited'
  if (!rateLimited && ((claude.status !== 'ok' && claude.status !== 'fetching') || claude.error != null)) {
    return { scope: attemptedScope ?? readingScope, failure: claudeFailure(claude.status, metadata?.failureKind) }
  }
  const scope = readingScope ?? attemptedScope
  if (readingScope && attemptedScope && readingScope !== attemptedScope) {
    return { scope: attemptedScope, failure: 'identity-changed' }
  }

  const windows: UsageWindow[] = []
  for (const [id, label, group] of [
    ['session', '目前時段', 'default'], ['weekly', '本週', 'default'], ['fableWeekly', '本週 Fable', 'claude-fable'],
  ] as const) {
    const window = asRecord(claude[id])
    if (!isPercent(window?.usedPercent)) continue
    windows.push({
      id, label, group, kind: 'metered', usedPercent: window.usedPercent,
      resetAt: isTimestamp(window.resetsAt) ? window.resetsAt : null,
    })
  }
  if (!windows.length) return { scope, failure: rateLimited ? 'rate-limited' : claude.status === 'fetching' ? 'unavailable' : 'invalid-response' }
  const observedAt = claude.updatedAt
  if (!isTimestamp(observedAt) || observedAt > now + 60_000) return { scope, failure: 'invalid-response' }
  return {
    scope,
    snapshot: { providerId: 'claude', source: 'orca', observedAt, plan: sourceText(claude.planType, 32), windows },
  }
}

export function createOrcaClaudeProvider(
  run: RunCli = createCliRunner(),
  locate: Locator = orcaExecutable,
  history: UsageProvider = createClaudeProvider(),
): UsageProvider {
  let lastScope: string | null = null
  return {
    id: 'claude',
    refreshMode: 'automatic',
    async fetchUsage(signal) {
      signal.throwIfAborted()
      let failure: UsageFailureCode = 'unavailable'
      const executable = await locate(signal)
      signal.throwIfAborted()
      if (executable) {
        const result = await run('orca-accounts', executable, 8000, signal)
        signal.throwIfAborted()
        if (result.code === 91) throw new UsageProviderError('timeout')
        if (result.code === 93) throw new UsageProviderError('invalid-response')
        if (result.output) {
          const reading = parseOrcaClaude(result.output, Date.now())
          const switched = lastScope !== null && reading.scope !== null && reading.scope !== lastScope
          if (reading.scope) lastScope = reading.scope
          if ('snapshot' in reading && result.code === 0) return reading.snapshot
          if (switched) throw new UsageProviderError('identity-changed')
          failure = 'failure' in reading ? reading.failure : 'refresh-failed'
        } else if (result.code !== 90) failure = 'refresh-failed'
      }

      if (failure !== 'unavailable' && failure !== 'signed-out') throw new UsageProviderError(failure)
      try {
        return await history.fetchUsage(signal)
      } catch (error) {
        if (failure === 'signed-out' && error instanceof UsageProviderError && error.code === 'unavailable') {
          throw new UsageProviderError(failure)
        }
        throw error
      }
    },
  }
}
