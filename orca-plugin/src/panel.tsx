import { atom, Badge, Box, Heading, IconButton, Image, plugin, read, Row, set, settings, Spinner, Stack, Text } from 'orca'
import type { PanelContext } from 'orca'
import type { UsageStatus } from './protocol.ts'
import { createRefreshSchedule } from './refresh-schedule.ts'
import { isUsageSettingKey } from './settings.ts'
import type { MonitorSettings } from './settings.ts'
import { isObservationStale } from './usage.ts'
import type { ProviderId, UsageFailureCode, UsageState, UsageWindow } from './usage.ts'
import { formatPlan, remainingPercent, resetText, showWindow, usageTone } from './usage-view.ts'

const names: Record<ProviderId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', copilot: 'GitHub Copilot' }
const missing: Record<ProviderId, string> = {
  claude: 'Orca 未提供 Claude 訂閱額度。請確認帳號已連接。',
  codex: '找不到可執行的官方 Codex CLI。',
  antigravity: '請安裝 agy 1.1.11 或更新版本。',
  copilot: '找不到 VS Code Copilot Bridge 的資料。',
}
const failureText: Record<Exclude<UsageFailureCode, 'unavailable'>, string> = {
  'signed-out': '請在來源應用程式登入。',
  'identity-changed': '帳號或組織已變更，等待新資料。',
  'rate-limited': '來源暫時限制查詢頻率。',
  timeout: '更新逾時。',
  'invalid-response': '來源的額度格式無法讀取。',
  'refresh-failed': '無法更新此來源。',
}
const updatedTime = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const status = atom<UsageStatus | null>(null)
const clock = atom(Date.now())
const automaticBusy = atom(false)
const antigravityBusy = atom(false)
const problem = atom('')

type Actions = { refresh(): void; refreshAntigravity(): void }
let actions: Actions | undefined

function hasAutomatic(state: UsageStatus | null): boolean {
  return state !== null && (state.settings.claude || state.settings.codex || state.settings.copilot)
}

export function setup(context: PanelContext): () => void {
  const { signal } = context
  let revision = 0

  async function loadStatus(requestSignal = signal): Promise<void> {
    const current = ++revision
    try {
      const result = await plugin.request('usage.status', null, { signal: requestSignal })
      if (requestSignal.aborted || current !== revision) return
      set(status, result)
      set(clock, Date.now())
      set(problem, '')
    } catch {
      if (!requestSignal.aborted && current === revision) set(problem, '無法讀取額度狀態。')
    }
  }

  async function refresh(kind: 'automatic' | 'antigravity', requestSignal: AbortSignal): Promise<void> {
    const busy = kind === 'automatic' ? automaticBusy : antigravityBusy
    if (requestSignal.aborted) return
    set(busy, true)
    set(problem, '')
    try {
      const method = kind === 'automatic' ? 'usage.refreshAutomatic' : 'usage.refreshAntigravity'
      await plugin.request(method, null, { signal: requestSignal, timeoutMs: 35_000 })
      if (!requestSignal.aborted) await loadStatus(requestSignal)
    } catch {
      if (!requestSignal.aborted) set(problem, kind === 'automatic' ? '無法執行全域更新。' : '無法執行 Antigravity 更新。')
    } finally {
      if (!signal.aborted) set(busy, false)
    }
  }

  function eligible(): boolean {
    return !signal.aborted && read(context.visible) && hasAutomatic(read(status))
  }

  const schedule = createRefreshSchedule(async (cancellation) => {
    if (eligible()) await refresh('automatic', AbortSignal.any([signal, cancellation]))
  })
  const tick = () => {
    if (read(context.visible)) set(clock, Date.now())
    schedule.tick(eligible(), performance.now())
  }

  const panelActions: Actions = {
    refresh() {
      if (read(status) === null) void loadStatus().then(tick)
      else schedule.refreshNow(eligible(), performance.now())
    },
    refreshAntigravity() {
      if (!signal.aborted && read(context.visible) && read(status)?.settings.antigravity && !read(antigravityBusy)) {
        void refresh('antigravity', signal)
      }
    },
  }
  actions = panelActions

  const timer = setInterval(tick, 1000)
  context.subscriptions.push(settings.onDidChange(({ key }) => {
    if (!signal.aborted && isUsageSettingKey(key)) void loadStatus().then(tick)
  }))
  void loadStatus().then(tick)

  function dispose(): void {
    clearInterval(timer)
    schedule.dispose()
    if (actions === panelActions) actions = undefined
  }
  signal.addEventListener('abort', dispose, { once: true })
  return () => {
    signal.removeEventListener('abort', dispose)
    dispose()
  }
}

function Quota({ window, now }: { window: UsageWindow; now: number }) {
  const used = window.kind === 'metered' ? window.usedPercent : null
  const fill = used === null ? 0 : Math.round(used)
  return <Stack gap="xs">
    <Row justify="between" gap="xs" wrap>
      <Text size="sm">{window.label}</Text>
      <Text size="sm" weight="semibold">{used === null ? '無上限' : `剩餘 ${remainingPercent(used)}%`}</Text>
    </Row>
    {used === null ? null : <Box direction="row" height={8} background="muted" radius="full">
      {used !== null && fill > 0 ? <Box width={`${fill}%`} height={8} direction="row" align="stretch">
        <Image src={`assets/quota-${usageTone(used)}.png`} alt="" size="full" fit="cover" rounded />
      </Box> : null}
    </Box>}
    <Text size="xs" muted>{resetText(window.resetAt, now)}</Text>
  </Stack>
}

function ProviderCard({ provider, preferences, planLabel, now }: {
  provider: UsageState; preferences: MonitorSettings; planLabel?: string; now: number
}) {
  const { providerId, snapshot, failure } = provider
  const name = names[providerId]
  const plan = formatPlan(snapshot?.plan ?? planLabel)
  const unavailable = provider.status === 'unavailable'
  const windows = snapshot?.windows.filter((window) => showWindow(window, preferences)) ?? []
  const detail = failure === 'unavailable' || unavailable || (providerId === 'claude' && failure === 'signed-out')
    ? missing[providerId]
    : failure ? failureText[failure] : null
  const isAntigravity = providerId === 'antigravity'
  const manualBusy = isAntigravity && read(antigravityBusy)
  const oldObservation = snapshot !== null && isObservationStale(snapshot, now)
  const observationNote = snapshot?.source === 'history'
    ? oldObservation ? 'Orca 尚無額度，Claude Desktop 紀錄也超過 30 分鐘。' : 'Orca 尚無額度，顯示 Claude Desktop 最近紀錄。'
    : oldObservation && !detail
      ? snapshot.source === 'orca' ? 'Orca 超過 30 分鐘未提供新額度。' : 'VS Code Bridge 超過 5 分鐘未更新。'
      : null

  return <Box background="card" border radius="md" padding="sm" gap="sm">
    <Row justify="between" align="center" gap="xs" wrap>
      <Row gap="xs" align="center" wrap>
        <Heading level={2}>{name}</Heading>
        {plan ? <Badge>{plan}</Badge> : null}
      </Row>
      {isAntigravity ? <IconButton icon="refresh" label="更新 Antigravity 額度" variant="ghost" size="sm"
        disabled={unavailable || manualBusy} onPress={() => actions?.refreshAntigravity()} /> : null}
    </Row>
    <Stack gap="sm">
      {manualBusy ? <Text size="sm" muted>更新中…</Text> : null}
      {windows.map((window) => <Quota key={window.id} window={window} now={now} />)}
      {snapshot ? <Text size="xs" muted>{`最後更新 ${updatedTime.format(snapshot.observedAt)}${snapshot.source === 'orca' ? ' · Orca' : ''}`}</Text> : null}
      {observationNote ? <Text size="xs" tone={oldObservation ? 'warning' : 'neutral'} muted={!oldObservation}>{observationNote}</Text> : null}
      {detail ? <Text size="sm" tone={failure ? 'warning' : 'neutral'} muted={!failure}>{detail}</Text> : null}
      {!snapshot && !detail && !manualBusy ? <Text size="sm" muted>{isAntigravity ? '請按更新按鈕查詢額度。' : '等待額度資料。'}</Text> : null}
      {snapshot && windows.length === 0 ? <Text size="sm" muted>額度已依偏好隱藏。</Text> : null}
    </Stack>
  </Box>
}

export default function Panel() {
  const current = read(status)
  const now = read(clock)
  const busy = read(automaticBusy)
  const error = read(problem)
  const visibleProviders = current?.providers.filter((provider) => provider.status !== 'disabled') ?? []

  return <Stack gap="md">
    {!current || hasAutomatic(current) ? <Row justify="end">
      <IconButton icon="refresh" label="立即更新" tooltip="立即更新已啟用的自動來源" variant="ghost" size="sm"
        disabled={busy} onPress={() => actions?.refresh()} />
    </Row> : null}
    {error ? <Text size="sm" tone="warning">{error}</Text> : null}
    {current ? <Stack gap="md">
      {visibleProviders.map((provider) => <ProviderCard key={provider.providerId} provider={provider}
        preferences={current.settings} planLabel={current.planLabels[provider.providerId]} now={now} />)}
      {visibleProviders.length === 0 ? <Text size="sm" muted>請在外掛設定啟用監控來源。</Text> : null}
    </Stack> : !error ? <Spinner label="載入額度" /> : null}
  </Stack>
}
