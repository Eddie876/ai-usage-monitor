import type { MonitorSettingChange, MonitorSettings, PlanLabels } from './settings.ts'
import type { UsageState } from './usage.ts'

export const checks = ['file', 'https', 'stdio', 'stderrLimit', 'dpapi', 'timeoutCleanup'] as const
export type Check = (typeof checks)[number]
export type CheckResult = Record<Check, boolean>

export interface HostStatus {
  nodeVersion: string
  platform: string
  diagnostics: boolean
  lastRun: CheckResult | null
}

export interface UsageStatus {
  settings: MonitorSettings
  planLabels: PlanLabels
  providers: UsageState[]
}

declare module 'orca' {
  interface PluginRequests {
    'probe.status': { input: null; output: HostStatus }
    'probe.run': { input: null; output: HostStatus }
    'probe.diagnostics': { input: boolean; output: HostStatus }
    'probe.holdTree': { input: null; output: [number, number] }
    'usage.status': { input: null; output: UsageStatus }
    'usage.setSetting': { input: MonitorSettingChange; output: UsageStatus }
    'usage.refreshAutomatic': { input: null; output: UsageStatus }
    'usage.refreshAntigravity': { input: null; output: UsageStatus }
  }
}
