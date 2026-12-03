import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { UsageProviderError } from '../provider.ts'
import type { UsageProvider } from '../provider.ts'
import { asRecord } from '../usage.ts'
import type { UsageSnapshot, UsageWindow } from '../usage.ts'
import { isPercent, parseJson, sourceText } from './input.ts'
import { readBoundedUtf8 } from './read-file.ts'

const historyFile = 'plan-usage-history.json'
const maxBytes = 4 * 1024 * 1024
type HistoryRoots = { roaming?: string; local?: string }
type HistoryReading = { scope: string | null; snapshot: UsageSnapshot | null; identityChanged: boolean }

async function probePath<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') return undefined
    throw error
  }
}

async function findHistoryFile(roots: HistoryRoots, signal: AbortSignal): Promise<string | undefined> {
  const directories: string[] = []
  if (roots.roaming && isAbsolute(roots.roaming)) directories.push(join(roots.roaming, 'Claude'))
  if (roots.local && isAbsolute(roots.local)) {
    directories.push(join(roots.local, 'Claude-Data', 'claude_pzs8sxrjxfjjc'))
    const packages = join(roots.local, 'Packages')
    const entries = await probePath(readdir(packages, { withFileTypes: true })) ?? []
    for (const entry of entries) {
      if (entry.isDirectory() && /^Claude_/i.test(entry.name)) {
        directories.push(join(packages, entry.name, 'LocalCache', 'Roaming', 'Claude'))
      }
    }
  }

  let latest: { file: string; modifiedAt: number } | undefined
  for (const directory of directories) {
    signal.throwIfAborted()
    const file = join(directory, historyFile)
    const info = await probePath(stat(file))
    if (info?.isFile() && (!latest || info.mtimeMs > latest.modifiedAt)) latest = { file, modifiedAt: info.mtimeMs }
  }
  signal.throwIfAborted()
  return latest?.file
}

function parseHistory(text: string, now: number): HistoryReading {
  const samples = asRecord(parseJson(text))?.samples
  if (!Array.isArray(samples)) throw new UsageProviderError('invalid-response')
  let latestQuota: { at: number; scope: string | null; usage: unknown } | undefined
  let latestScope: { at: number; scope: string } | undefined

  for (const value of samples) {
    const sample = asRecord(value)
    const at = sample?.t
    if (!sample || typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) continue
    const scope = sourceText(sample.org)?.toLowerCase() ?? null
    if (scope && (!latestScope || at >= latestScope.at)) latestScope = { at, scope }
    if (Object.hasOwn(sample, 'u') && (!latestQuota || at > latestQuota.at)) {
      latestQuota = { at, scope, usage: sample.u }
    }
  }

  if (latestScope && latestQuota && latestScope.at >= latestQuota.at && latestScope.scope !== latestQuota.scope) {
    return { scope: latestScope.scope, snapshot: null, identityChanged: true }
  }

  const scope = latestQuota ? latestQuota.scope : latestScope?.scope ?? null
  if (!latestQuota || latestQuota.at > now + 60_000) return { scope, snapshot: null, identityChanged: false }
  const usage = asRecord(latestQuota.usage)
  const windows: UsageWindow[] = []
  for (const [id, label] of [['fh', '目前時段'], ['sd', '本週']] as const) {
    const usedPercent = usage?.[id]
    if (isPercent(usedPercent)) windows.push({ id, label, group: 'default', kind: 'metered', usedPercent, resetAt: null })
  }
  const snapshot: UsageSnapshot | null = windows.length
    ? { providerId: 'claude', source: 'history', observedAt: latestQuota.at, plan: null, windows }
    : null
  return { scope, snapshot, identityChanged: false }
}

export function createClaudeProvider(roots: HistoryRoots = { roaming: process.env.APPDATA, local: process.env.LOCALAPPDATA }): UsageProvider {
  let lastScope: string | null = null
  return {
    id: 'claude', refreshMode: 'automatic',
    async fetchUsage(signal) {
      signal.throwIfAborted()
      const file = await findHistoryFile(roots, signal)
      if (!file) throw new UsageProviderError('unavailable')
      const reading = parseHistory(await readBoundedUtf8(file, maxBytes, signal), Date.now())
      signal.throwIfAborted()
      if (reading.snapshot) {
        lastScope = reading.scope
        return reading.snapshot
      }
      if (reading.identityChanged || (lastScope && reading.scope && lastScope !== reading.scope)) {
        lastScope = reading.scope
        throw new UsageProviderError('identity-changed')
      }
      throw new UsageProviderError('invalid-response')
    },
  }
}
