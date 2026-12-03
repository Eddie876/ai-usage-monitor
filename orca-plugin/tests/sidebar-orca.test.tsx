import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockHost, mount } from 'orca/testing'
import type { TreeSnapshot } from 'orca/testing'
import * as panel from '../src/panel.tsx'
import scenarios from '../src/panel.check.ts'

function usageFills(node: TreeSnapshot | string | null): unknown[][] {
  if (!node || typeof node === 'string') return []
  const fill = node.children?.[0]
  if (node.type === 'Box' && node.props?.width && typeof fill === 'object' && fill.type === 'Image') {
    return [[node.props.width, fill.props?.src]]
  }
  return node.children?.flatMap(usageFills) ?? []
}

function remainingLabels(node: TreeSnapshot | string | null): TreeSnapshot[] {
  if (!node || typeof node === 'string') return []
  if (node.type === 'Text' && typeof node.children?.[0] === 'string' && node.children[0].startsWith('剩餘 ')) return [node]
  return node.children?.flatMap(remainingLabels) ?? []
}

test('Orca sidebar renders the quota states in light and dark themes', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const view = await mount(panel, { theme, host: mockHost(scenarios[theme]) })
    try {
      await view.settled()
      assert.ok(view.find({ role: 'heading', text: 'Claude' }))
      assert.ok(view.find({ text: 'Orca 尚無額度，Claude Desktop 紀錄也超過 30 分鐘。' }))
      assert.ok(view.find({ text: /^最後更新 / }))
      assert.equal(view.find({ text: '歷史紀錄' }), null)
      assert.equal(view.find({ text: '資料過期' }), null)
      assert.equal(view.find({ text: '監控設定' }), null)
      assert.ok(view.find({ role: 'button', label: '立即更新' }))
      assert.ok(view.find({ text: 'Team' }))
      assert.ok(view.find({ text: 'Plus' }))
      assert.ok(view.find({ text: 'Pro' }))
      assert.ok(view.find({ text: '重置時間未知' }))
      assert.ok(view.find({ role: 'heading', text: 'GitHub Copilot' }))
      assert.ok(view.find({ text: '無上限' }))
      assert.ok(view.find({ text: '剩餘 87.4%' }))
      assert.ok(view.find({ text: '剩餘 100%' }))
      assert.ok(view.find({ text: '剩餘 0%' }))
      assert.deepEqual(usageFills(view.tree()), [
        ['72%', 'assets/quota-warning.png'], ['13%', 'assets/quota-success.png'], ['25%', 'assets/quota-success.png'],
        ['12%', 'assets/quota-success.png'], ['100%', 'assets/quota-danger.png'],
      ])
      const labels = remainingLabels(view.tree())
      assert.equal(labels.length, 6)
      assert.ok(labels.every((label) => label.props?.tone === undefined && !label.props?.muted))
      assert.deepEqual(view.warnings, [])
      assert.deepEqual(view.errors, [])
      assert.deepEqual(view.refusals, [])
    } finally {
      await view.unmount()
    }
  }
})

test('a disabled Copilot source has no sidebar card', async () => {
  const view = await mount(panel, { host: mockHost(scenarios.disabled) })
  try {
    await view.settled()
    assert.equal(view.find({ role: 'heading', text: 'GitHub Copilot' }), null)
    assert.ok(view.find({ role: 'heading', text: 'Claude' }))
  } finally {
    await view.unmount()
  }
})

test('marks the Claude subscription reading as coming from Orca', async () => {
  const status = scenarios.light.requests['usage.status']()
  const claude = status.providers.find((provider) => provider.providerId === 'claude')
  assert.ok(claude?.snapshot)
  claude.snapshot = { ...claude.snapshot, source: 'orca', observedAt: Date.now(), plan: 'team' }
  const view = await mount(panel, { host: mockHost({
    requests: { 'usage.status': status, 'usage.refreshAutomatic': status },
  }) })
  try {
    await view.settled()
    assert.ok(view.find({ text: /^最後更新 .+ · Orca$/ }))
    assert.ok(view.find({ text: 'Team' }))
    assert.equal(view.find({ text: 'team' }), null)
    assert.equal(view.find({ text: /Orca 尚無額度/ }), null)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

test('only the Antigravity action updates its synthetic quota', async () => {
  const host = mockHost(scenarios.manual)
  const view = await mount(panel, { host })
  try {
    await view.settled()
    assert.ok(view.find({ text: '請按更新按鈕查詢額度。' }))
    assert.doesNotMatch(JSON.stringify(host.callsOf('plugin.request')), /usage\.refreshAntigravity/)
    await view.press({ role: 'button', label: '立即更新' })
    assert.ok(view.find({ text: '請按更新按鈕查詢額度。' }))
    assert.doesNotMatch(JSON.stringify(host.callsOf('plugin.request')), /usage\.refreshAntigravity/)
    await view.press({ role: 'button', label: '更新 Antigravity 額度' })
    assert.ok(view.find({ text: '剩餘 88%' }))
    assert.equal(JSON.stringify(host.callsOf('plugin.request')).match(/usage\.refreshAntigravity/g)?.length, 1)
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
})
