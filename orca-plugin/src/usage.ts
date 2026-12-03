export const providerIds = ['claude', 'codex', 'antigravity', 'copilot'] as const
export type ProviderId = (typeof providerIds)[number]

const sources = ['live', 'history', 'bridge', 'orca'] as const
const groups = ['default', 'claude-fable', 'antigravity-claude-gpt'] as const
export type UsageSource = (typeof sources)[number]
export type QuotaGroup = (typeof groups)[number]

type WindowBase = { id: string; label: string; group: QuotaGroup; resetAt: number | null }
export type UsageWindow = WindowBase & (
  | { kind: 'metered'; usedPercent: number }
  | { kind: 'unlimited' }
)

export type UsageSnapshot = {
  providerId: ProviderId
  source: UsageSource
  observedAt: number
  plan: string | null
  windows: UsageWindow[]
}

const failureCodes = [
  'unavailable', 'signed-out', 'identity-changed', 'rate-limited', 'timeout', 'invalid-response', 'refresh-failed',
] as const
export type UsageFailureCode = (typeof failureCodes)[number]

export type UsageState = {
  providerId: ProviderId
  status: 'disabled' | 'unavailable' | 'empty' | 'fresh' | 'stale' | 'error'
  snapshot: UsageSnapshot | null
  failure: UsageFailureCode | null
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
}

function isMember<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.some((entry) => entry === value)
}

export function isFailureCode(value: unknown): value is UsageFailureCode {
  return isMember(failureCodes, value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && value.trim().length > 0
}

export function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15
}

function parseWindow(value: unknown): UsageWindow | null {
  const window = asRecord(value)
  if (!window) return null
  const { id, label, group, resetAt, kind, usedPercent } = window
  if (!isText(id) || !isText(label) || !isMember(groups, group) || (resetAt !== null && !isTimestamp(resetAt))) return null
  const base = { id, label, group, resetAt }
  if (kind === 'unlimited') return { ...base, kind }
  if (kind === 'metered' && typeof usedPercent === 'number' && Number.isFinite(usedPercent) && usedPercent >= 0 && usedPercent <= 100) {
    return { ...base, kind, usedPercent }
  }
  return null
}

export function parseSnapshot(value: unknown, expected: ProviderId): UsageSnapshot | null {
  const snapshot = asRecord(value)
  if (!snapshot) return null
  const { providerId, source, observedAt, plan, windows } = snapshot
  if (providerId !== expected || !isMember(sources, source) || !isTimestamp(observedAt) || (plan !== null && !isText(plan)) ||
      !Array.isArray(windows) || windows.length === 0 || windows.length > 64) return null

  const normalized: UsageWindow[] = []
  const ids = new Set<string>()
  for (const value of windows) {
    const window = parseWindow(value)
    if (!window || ids.has(window.id)) return null
    ids.add(window.id)
    normalized.push(window)
  }
  return { providerId: expected, source, observedAt, plan, windows: normalized }
}

export function isObservationStale(snapshot: UsageSnapshot, now: number): boolean {
  const age = now - snapshot.observedAt
  return ((snapshot.source === 'history' || snapshot.source === 'orca') && age > 30 * 60_000) ||
    (snapshot.source === 'bridge' && age > 5 * 60_000)
}

export function isStale(snapshot: UsageSnapshot, now: number): boolean {
  return isObservationStale(snapshot, now) ||
    snapshot.windows.some(({ resetAt }) => resetAt !== null && resetAt <= now)
}
