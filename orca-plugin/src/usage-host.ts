import type { OrcaWorkerApi } from 'orca/worker'
import { UsageCache } from './cache.ts'
import type { UsageProvider } from './provider.ts'
import { isUsageSettingKey, parseMonitorSettings, parsePlanLabels, parseSettingChange } from './settings.ts'
import { providerIds } from './usage.ts'
import { UsageService } from './usage-service.ts'

export async function bindUsage(orca: OrcaWorkerApi, providers: readonly UsageProvider[]): Promise<() => Promise<void>> {
  const cache = await UsageCache.load(orca.storage)
  let settings = parseMonitorSettings(null)
  let planLabels = parsePlanLabels(null)
  const service = new UsageService(providers, cache, settings)
  let settingsRead = Promise.resolve()
  let revision = 0

  function syncSettings(): void {
    const current = ++revision
    settingsRead = orca.settings.get().then((value) => {
      if (current !== revision) return
      settings = parseMonitorSettings(value)
      planLabels = parsePlanLabels(value)
      service.applySettings(settings)
    })
    void settingsRead.catch(() => undefined)
  }

  async function settingsReady(): Promise<void> {
    let read: Promise<void>
    do {
      read = settingsRead
      await read
    } while (read !== settingsRead)
  }

  async function status() {
    await settingsReady()
    return { settings, planLabels, providers: service.read() }
  }

  const subscriptions = [
    orca.settings.onDidChange(({ key }) => {
      if (!isUsageSettingKey(key)) return
      // The event contains only the key. Stop work while the new source preference is read.
      const id = providerIds.find((id) => id === key)
      if (id) service.cancel(id)
      syncSettings()
    }),
    orca.panels.handle('usage.status', () => {
      syncSettings()
      return status()
    }),
    orca.panels.handle('usage.setSetting', async (value) => {
      const change = parseSettingChange(value)
      if (!change) throw Object.assign(new Error('Invalid monitor setting'), { code: 'invalid_params' })
      await orca.settings.set(change.key, 'enabled' in change ? change.enabled : change.label)
      syncSettings()
      return status()
    }),
    orca.panels.handle('usage.refreshAutomatic', async (_input, { signal }) => {
      await settingsReady()
      await service.refreshAutomatic(signal)
      return status()
    }),
    orca.panels.handle('usage.refreshAntigravity', async (_input, { signal }) => {
      await settingsReady()
      await service.refreshAntigravity(signal)
      return status()
    }),
  ]
  syncSettings()

  return async () => {
    for (const subscription of subscriptions) subscription.dispose()
    await service.dispose()
  }
}
