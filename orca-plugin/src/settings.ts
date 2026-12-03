import { asRecord } from './usage.ts'
import type { ProviderId } from './usage.ts'
import { sourceText } from './providers/input.ts'

const defaults = {
  claude: true, codex: true, antigravity: true, copilot: true,
  claudeFable: true, antigravityClaudeGpt: true,
}

export type MonitorSettings = typeof defaults
export type MonitorSettingKey = keyof MonitorSettings
const planProviders = { claudePlan: 'claude', antigravityPlan: 'antigravity' } as const
type PlanSettingKey = keyof typeof planProviders
export type PlanLabels = Partial<Record<ProviderId, string>>
export type MonitorSettingChange = { key: MonitorSettingKey; enabled: boolean } | { key: PlanSettingKey; label: string }

export function isMonitorSettingKey(value: unknown): value is MonitorSettingKey {
  return typeof value === 'string' && Object.hasOwn(defaults, value)
}

function isPlanSettingKey(value: unknown): value is PlanSettingKey {
  return typeof value === 'string' && Object.hasOwn(planProviders, value)
}

export function isUsageSettingKey(value: unknown): boolean {
  return isMonitorSettingKey(value) || isPlanSettingKey(value)
}

export function parseMonitorSettings(value: unknown): MonitorSettings {
  const settings = asRecord(value)
  const result = { ...defaults }
  for (const key of Object.keys(defaults)) {
    if (!isMonitorSettingKey(key)) continue
    const enabled = settings?.[key]
    if (typeof enabled === 'boolean') result[key] = enabled
  }
  return result
}

export function parsePlanLabels(value: unknown): PlanLabels {
  const settings = asRecord(value)
  const labels: PlanLabels = {}
  for (const key of Object.keys(planProviders)) {
    if (!isPlanSettingKey(key)) continue
    const label = sourceText(settings?.[key], 32)
    if (label) labels[planProviders[key]] = label
  }
  return labels
}

export function parseSettingChange(value: unknown): MonitorSettingChange | null {
  const change = asRecord(value)
  if (!change) return null
  if (isMonitorSettingKey(change.key) && typeof change.enabled === 'boolean') {
    return { key: change.key, enabled: change.enabled }
  }
  if (isPlanSettingKey(change.key) && typeof change.label === 'string') {
    const label = sourceText(change.label, 32)
    if (label !== null || !change.label.trim()) return { key: change.key, label: label ?? '' }
  }
  return null
}

