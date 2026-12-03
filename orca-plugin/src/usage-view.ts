import type { MonitorSettings } from './settings.ts'
import type { UsageWindow } from './usage.ts'

const planLabels = new Map([
  ['free', 'Free'], ['go', 'Go'], ['plus', 'Plus'], ['pro', 'Pro'], ['pro+', 'Pro+'],
  ['max', 'Max'], ['ultra', 'Ultra'], ['team', 'Team'], ['business', 'Business'], ['enterprise', 'Enterprise'],
])

export function formatPlan(plan: string | undefined): string | undefined {
  return plan === undefined ? undefined : planLabels.get(plan.toLowerCase()) ?? plan
}

export function showWindow(window: UsageWindow, settings: MonitorSettings): boolean {
  if (window.group === 'claude-fable') return settings.claudeFable
  if (window.group === 'antigravity-claude-gpt') return settings.antigravityClaudeGpt
  return true
}

export function remainingPercent(used: number): number {
  return Math.round((100 - used) * 10) / 10
}

export function usageTone(used: number): 'success' | 'warning' | 'danger' {
  if (used >= 90) return 'danger'
  if (used >= 70) return 'warning'
  return 'success'
}

export function resetText(resetAt: number | null, now: number): string {
  if (resetAt === null) return '重置時間未知'
  const delta = resetAt - now
  if (delta <= 0) return '已到重置時間，等待更新'
  const minutes = Math.ceil(delta / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes / 60) % 24
  const leftover = minutes % 60
  const duration = days ? `${days} 天 ${hours} 小時` : hours ? `${hours} 小時 ${leftover} 分` : `${leftover} 分`
  return `${duration}後重置`
}
