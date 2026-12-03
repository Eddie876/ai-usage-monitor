import { createCliRunner } from '../process.ts'
import type { CliResult, RunCli } from '../process.ts'
import { UsageProviderError } from '../provider.ts'
import type { UsageProvider } from '../provider.ts'
import { asRecord } from '../usage.ts'
import type { UsageSnapshot, UsageWindow } from '../usage.ts'
import { isoTimestamp, parseJson, sourceText } from './input.ts'
import { agyExecutable } from './windows.ts'

type Executable = (signal: AbortSignal) => Promise<string | undefined>

export function supportsAgyUsage(version: string): boolean {
  const text = version.trim()
  if (!/^\d+(?:\.\d+){1,3}$/.test(text)) return false
  const versions = text.split('.').map(Number)
  if (versions.some((part) => !Number.isSafeInteger(part))) return false
  const [major, minor, patch = 0] = versions
  return major > 1 || (major === 1 && (minor > 1 || (minor === 1 && patch >= 11)))
}

export function parseAntigravityUsage(text: string, observedAt: number): UsageSnapshot {
  const result = asRecord(parseJson(text))
  const command = asRecord(result?.command)
  const groups = asRecord(command?.data)?.groups
  if (result?.status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(groups) || groups.length > 64) {
    throw new UsageProviderError('invalid-response')
  }

  const rankedGroups = groups.map((value, index) => {
    const group = asRecord(value)
    const name = sourceText(group?.name, 80)
    return { group, name, index, order: name === 'Gemini Models' ? 0 : name === 'Claude and GPT models' ? 1 : 2 }
  }).sort((a, b) => a.order - b.order)
  const windows: UsageWindow[] = []
  for (const { group, name, index, order } of rankedGroups) {
    const buckets = group?.buckets
    if (!Array.isArray(buckets) || buckets.length > 64) continue
    const groupName = order === 0 ? 'Gemini' : order === 1 ? 'Claude / GPT' : name ?? '模型額度'
    const groupWindows: { order: number; window: UsageWindow }[] = []
    for (const [position, value] of buckets.entries()) {
      const bucket = asRecord(value)
      const remaining = bucket?.remaining_fraction
      if (!bucket || bucket.disabled === true || bucket.enabled === false || typeof remaining !== 'number' ||
          !Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue
      const windowName = bucket.window
      const rank = windowName === 'five-hour' || windowName === 'five_hour' || windowName === '5h' ? 0 : windowName === 'weekly' ? 1 : 2
      const name = sourceText(bucket.name, 80)
      const label = rank === 0 ? `目前時段 ${groupName}` : rank === 1 ? `本週 ${groupName}` : name ? `${groupName} · ${name}` : groupName
      groupWindows.push({ order: rank, window: {
        id: `${index}:${position}`, label, group: order === 1 ? 'antigravity-claude-gpt' : 'default', kind: 'metered',
        usedPercent: (1 - remaining) * 100, resetAt: isoTimestamp(bucket.reset_time),
      } })
    }
    windows.push(...groupWindows.sort((a, b) => a.order - b.order).map(({ window }) => window))
    if (windows.length > 64) throw new UsageProviderError('invalid-response')
  }
  if (!windows.length) throw new UsageProviderError('invalid-response')
  return { providerId: 'antigravity', source: 'live', observedAt, plan: null, windows }
}

function checkExit(result: CliResult): void {
  if (result.code === 90) throw new UsageProviderError('unavailable')
  if (result.code === 91) throw new UsageProviderError('timeout')
  if (result.code === 93) throw new UsageProviderError('invalid-response')
  if (/authentication required/i.test(result.error) || /authentication required/i.test(result.output)) {
    throw new UsageProviderError('signed-out')
  }
  if (result.code !== 0) throw new UsageProviderError('refresh-failed')
}

export function createAntigravityProvider(run: RunCli = createCliRunner(), locate: Executable = agyExecutable): UsageProvider {
  return {
    id: 'antigravity', refreshMode: 'manual',
    async fetchUsage(signal) {
      const deadline = performance.now() + 25_000
      const executable = await locate(signal)
      signal.throwIfAborted()
      if (!executable) throw new UsageProviderError('unavailable')
      async function call(operation: 'agy-version' | 'agy-usage', path: string) {
        signal.throwIfAborted()
        const remaining = Math.ceil(deadline - performance.now())
        if (remaining <= 0) throw new UsageProviderError('timeout')
        const result = await run(operation, path, remaining, signal)
        checkExit(result)
        return result.output
      }
      if (!supportsAgyUsage(await call('agy-version', executable))) throw new UsageProviderError('unavailable')
      return parseAntigravityUsage(await call('agy-usage', executable), Date.now())
    },
  }
}
