import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { createRefreshSchedule } from '../src/refresh-schedule.ts'
import { parseMonitorSettings } from '../src/settings.ts'
import type { UsageWindow } from '../src/usage.ts'
import { formatPlan, remainingPercent, resetText, showWindow } from '../src/usage-view.ts'

test('automatic refresh only runs when eligible and observes a 60-second cadence', async () => {
  const calls: AbortSignal[] = []
  const schedule = createRefreshSchedule(async (signal) => { calls.push(signal) })
  schedule.tick(false, 10)
  await setImmediate()
  assert.equal(calls.length, 0)
  schedule.tick(true, 100)
  await setImmediate()
  assert.equal(calls.length, 1)
  schedule.tick(true, 60_099)
  await setImmediate()
  assert.equal(calls.length, 1)
  schedule.tick(true, 60_100)
  await setImmediate()
  assert.equal(calls.length, 2)
  schedule.tick(false, 70_000)
  schedule.tick(false, 200_000)
  await setImmediate()
  assert.equal(calls.length, 2)
  schedule.tick(true, 200_001)
  await setImmediate()
  assert.equal(calls.length, 3)
  schedule.dispose()
})

test('global manual refresh shares the automatic flight and hiding cancels it', async () => {
  const calls: AbortSignal[] = []
  const schedule = createRefreshSchedule((signal) => new Promise((resolve) => {
    calls.push(signal)
    signal.addEventListener('abort', () => resolve(), { once: true })
  }))
  schedule.refreshNow(true, 10)
  schedule.tick(true, 100_000)
  schedule.refreshNow(true, 100_001)
  await setImmediate()
  assert.equal(calls.length, 1)
  schedule.tick(false, 100_002)
  assert.equal(calls[0].aborted, true)
  await setImmediate()
  schedule.tick(true, 100_003)
  await setImmediate()
  assert.equal(calls.length, 2)
  schedule.dispose()
  assert.equal(calls[1].aborted, true)
  schedule.tick(true, 200_000)
  await setImmediate()
  assert.equal(calls.length, 2)
})

test('manual refresh resets cadence and disabled sources do not start a flight', async () => {
  let calls = 0
  const schedule = createRefreshSchedule(async () => { calls++ })
  schedule.tick(true, 1)
  await setImmediate()
  schedule.refreshNow(false, 10_000)
  await setImmediate()
  assert.equal(calls, 1)
  schedule.refreshNow(true, 20_000)
  await setImmediate()
  assert.equal(calls, 2)
  schedule.tick(true, 60_001)
  await setImmediate()
  assert.equal(calls, 2)
  schedule.tick(true, 80_000)
  await setImmediate()
  assert.equal(calls, 3)
  schedule.dispose()
})

test('quota presentation derives remaining percent and keeps unknown reset times explicit', () => {
  assert.equal(remainingPercent(0), 100)
  assert.equal(remainingPercent(27.45), 72.6)
  assert.equal(remainingPercent(100), 0)
  assert.equal(resetText(null, 100_000), '重置時間未知')
  assert.equal(resetText(100_000, 100_000), '已到重置時間，等待更新')
  assert.equal(resetText(100_001, 100_000), '1 分後重置')
  assert.equal(resetText(2 * 3600_000 + 120_000, 0), '2 小時 2 分後重置')
  assert.equal(formatPlan('team'), 'Team')
  assert.equal(formatPlan('PLUS'), 'Plus')
  assert.equal(formatPlan('Team 企業席位'), 'Team 企業席位')
})

test('Fable and Claude / GPT visibility settings are independent', () => {
  const window: UsageWindow = { id: 'weekly', label: '本週', group: 'default', kind: 'metered', usedPercent: 30, resetAt: null }
  const hiddenFable = parseMonitorSettings({ claudeFable: false })
  const hiddenAntigravity = parseMonitorSettings({ antigravityClaudeGpt: false })
  assert.equal(showWindow(window, hiddenFable), true)
  assert.equal(showWindow({ ...window, group: 'claude-fable' }, hiddenFable), false)
  assert.equal(showWindow({ ...window, group: 'antigravity-claude-gpt' }, hiddenFable), true)
  assert.equal(showWindow({ ...window, group: 'claude-fable' }, hiddenAntigravity), true)
  assert.equal(showWindow({ ...window, group: 'antigravity-claude-gpt' }, hiddenAntigravity), false)
})
