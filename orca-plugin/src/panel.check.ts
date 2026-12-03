import { defineCheck } from 'orca/testing'
import type { UsageStatus } from './protocol.ts'
import { parseMonitorSettings } from './settings.ts'
import type { ProviderId, UsageSnapshot, UsageState, UsageWindow } from './usage.ts'

function fixture(theme: 'light' | 'dark', complete: boolean, copilot = true) {
  const now = Date.now()
  const metered = (id: string, label: string, usedPercent: number, resetAt: number | null, group: UsageWindow['group'] = 'default'): UsageWindow =>
    ({ id, label, group, kind: 'metered', usedPercent, resetAt })
  const quota = (providerId: ProviderId, source: UsageSnapshot['source'], observedAt: number, plan: string | null, windows: UsageWindow[]): UsageState =>
    ({ providerId, status: 'fresh', failure: null, snapshot: { providerId, source, observedAt, plan, windows } })
  const agy = quota('antigravity', 'live', now, null, [
    metered('gemini', '目前時段 Gemini', 12, now + 200 * 60_000),
    metered('claude-gpt', '本週 Claude / GPT', 100, now + 2100 * 60_000, 'antigravity-claude-gpt'),
  ])
  const other: UsageState = { providerId: 'antigravity', status: 'empty', failure: null, snapshot: null }
  const fixtures = [
    quota('claude', 'history', now - 40 * 60_000, null, [
      metered('session', '目前時段', 0, null), metered('weekly', '本週', 72, null),
    ]),
    quota('codex', 'live', now, 'plus', [metered('session', '目前時段', 12.6, now + 75 * 60_000), metered('weekly', '本週', 25, now + 3000 * 60_000)]),
    quota('copilot', 'bridge', now, 'Pro', [{ id: 'monthly', label: '本月', group: 'default', kind: 'unlimited', resetAt: null }]),
  ]
  let antigravity = complete ? agy : other
  const settings = parseMonitorSettings({ copilot })
  function readStatus(): UsageStatus {
    const sources = [fixtures[0], fixtures[1], antigravity, fixtures[2]]
    return { settings, planLabels: { claude: 'Team', antigravity: 'Pro' }, providers: sources.map((source) => settings[source.providerId] ? source : {
      providerId: source.providerId, status: 'disabled', failure: null, snapshot: null,
    }) }
  }
  return {
    theme,
    requests: {
      'usage.status': readStatus,
      'usage.refreshAutomatic': readStatus,
      'usage.refreshAntigravity': () => { antigravity = agy; return readStatus() },
    },
  }
}

export default defineCheck({
  light: fixture('light', true), dark: fixture('dark', true), manual: fixture('dark', false), disabled: fixture('dark', true, false),
})
