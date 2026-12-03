import { join } from 'node:path'
import { UsageProviderError } from '../provider.ts'
import type { UsageProvider } from '../provider.ts'
import { asRecord } from '../usage.ts'
import type { UsageSnapshot, UsageWindow } from '../usage.ts'
import { isPercent, isoTimestamp, parseJson, sourceText } from './input.ts'
import { readBoundedUtf8 } from './read-file.ts'

const maxBytes = 64 * 1024
const plans = new Map([
  ['individual', 'Pro'], ['free', 'Free'], ['individual_pro', 'Pro+'], ['individual_pro_plus', 'Pro+'],
  ['business', 'Business'], ['enterprise', 'Enterprise'], ['individual_edu', 'Student'],
])

export function parseCopilotBridge(text: string, now: number): UsageSnapshot {
  const data = asRecord(parseJson(text.replace(/^\uFEFF/, '')))
  if (data?.version !== 1) throw new UsageProviderError('invalid-response')
  if (typeof data.error === 'string') {
    if (data.error === 'GitHub 登入已變更，正在重新確認。') throw new UsageProviderError('identity-changed')
    if (data.error === '已中斷 Copilot 連接。' || data.error === '請在 VS Code 執行「AI 額度：連接 VS Code 的 GitHub 帳號」。' ||
        data.error === 'GitHub 額度查詢未成功（401）。') throw new UsageProviderError('signed-out')
    if (data.error === 'GitHub 額度查詢未成功（429）。') throw new UsageProviderError('rate-limited')
    throw new UsageProviderError('refresh-failed')
  }
  const observedAt = isoTimestamp(data.observedAt)
  if (!sourceText(data.account) || observedAt === null || observedAt > now + 60_000) throw new UsageProviderError('invalid-response')
  const plan = plans.get(sourceText(data.plan)?.toLowerCase() ?? '') ?? null
  const base = { id: 'premium-requests', label: '本月', group: 'default' as const, resetAt: isoTimestamp(data.resetAt) }
  let window: UsageWindow
  if (data.unlimited === true) window = { ...base, kind: 'unlimited' }
  else if (isPercent(data.usedPercent)) window = { ...base, kind: 'metered', usedPercent: data.usedPercent }
  else throw new UsageProviderError('invalid-response')
  return { providerId: 'copilot', source: 'bridge', observedAt, plan, windows: [window] }
}

export function createCopilotProvider(file = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'AiUsageWidget', 'copilot-usage.json')): UsageProvider {
  return {
    id: 'copilot', refreshMode: 'automatic',
    async fetchUsage(signal) {
      signal.throwIfAborted()
      if (!file) throw new UsageProviderError('unavailable')
      return parseCopilotBridge(await readBoundedUtf8(file, maxBytes, signal), Date.now())
    },
  }
}
