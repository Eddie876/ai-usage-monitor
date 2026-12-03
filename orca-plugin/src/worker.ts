import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import { processIsAlive, runFixture, treePids } from './process.ts'
import { checks } from './protocol.ts'
import type { CheckResult, HostStatus } from './protocol.ts'
import { bindUsage } from './usage-host.ts'
import { createAntigravityProvider } from './providers/antigravity.ts'
import { createOrcaClaudeProvider } from './providers/orca-claude.ts'
import { createCodexProvider } from './providers/codex.ts'
import { createCopilotProvider } from './providers/copilot.ts'

const lifetime = new AbortController()
const pending = new Set<Promise<unknown>>()
let stopUsage: (() => Promise<void>) | undefined

function track<T>(job: Promise<T>): Promise<T> {
  pending.add(job)
  job.then(() => pending.delete(job), () => pending.delete(job))
  return job
}

function readResult(stored: unknown): CheckResult | null {
  if (typeof stored !== 'object' || stored === null) return null
  return checks.every((key) => typeof (stored as Partial<CheckResult>)[key] === 'boolean')
    ? Object.fromEntries(checks.map((key) => [key, (stored as CheckResult)[key]])) as CheckResult
    : null
}

function httpsProbe(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const probe = request('https://example.com/', {
      method: 'HEAD', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      agent: false, rejectUnauthorized: true,
    }, (response) => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    probe.on('error', reject)
    probe.end()
  })
}

async function check(run: () => Promise<boolean>): Promise<boolean> {
  try { return await run() } catch { return false }
}

async function processesExited(pids: [number, number], signal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + 1000
  while (pids.some(processIsAlive)) {
    if (Date.now() >= deadline) return false
    await delay(25, undefined, { signal })
  }
  return true
}

async function runChecks(signal: AbortSignal): Promise<CheckResult> {
  const [file, https, stdio, stderrLimit, dpapi, timeoutCleanup] = await Promise.all([
    check(async () => (await readFile(new URL('./fixture.txt', import.meta.url), { encoding: 'utf8', signal })).trim() === 'synthetic-local-file'),
    check(() => httpsProbe(signal)),
    check(async () => {
      const result = await runFixture('echo', 2500, signal)
      return result.code === 0 && result.output === 'synthetic-pipe'
    }),
    check(async () => {
      const result = await runFixture('stderr', 2500, signal)
      return result.code === 93 && result.stderrBytes <= 64 * 1024
    }),
    check(async () => {
      const result = await runFixture('dpapi', 2500, signal)
      return result.code === 0 && result.output === 'dpapi-ok'
    }),
    check(async () => {
      let pids: [number, number] | undefined
      let started = false
      const result = await runFixture('tree', 1500, signal, {
        onOutput(output) {
          pids = treePids(output)
          started = pids?.every(processIsAlive) ?? false
        },
      })
      return result.code === 91 && started && pids !== undefined && await processesExited(pids, signal)
    }),
  ])
  signal.throwIfAborted()
  return { file, https, stdio, stderrLimit, dpapi, timeoutCleanup }
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  stopUsage = await bindUsage(orca, [createOrcaClaudeProvider(), createCodexProvider(), createAntigravityProvider(), createCopilotProvider()])
  let running: Promise<HostStatus> | undefined

  async function status(): Promise<HostStatus> {
    const [diagnostics, lastRun] = await Promise.all([orca.settings.get('diagnostics'), orca.storage.get('last-run')])
    return { nodeVersion: process.versions.node, platform: `${process.platform}/${process.arch}`, diagnostics: diagnostics === true, lastRun: readResult(lastRun) }
  }

  orca.panels.handle('probe.status', status)
  orca.panels.handle('probe.diagnostics', async (value) => {
    if (typeof value !== 'boolean') throw new TypeError('Invalid diagnostic setting')
    await orca.settings.set('diagnostics', value)
    return status()
  })
  orca.panels.handle('probe.run', (_input, { signal }) => {
    if (running) return running
    running = track((async () => {
      const combined = AbortSignal.any([lifetime.signal, signal])
      const result = await runChecks(combined)
      await orca.storage.set('last-run', result)
      return status()
    })()).finally(() => { running = undefined })
    return running
  })
  orca.panels.handle('probe.holdTree', () => new Promise((resolve, reject) => {
    const job = runFixture('tree', 30_000, lifetime.signal, {
      onOutput(output) {
        const pids = treePids(output)
        if (pids && pids.every(processIsAlive)) resolve(pids)
      },
    })
    track(job).then(() => reject(new Error('Tree fixture did not start')), reject)
  }))
}

export async function deactivate(): Promise<void> {
  lifetime.abort()
  await Promise.allSettled([stopUsage?.(), ...pending])
}
