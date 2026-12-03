import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { processIsAlive, runFixture, treePids } from '../src/process.ts'

const runner = fileURLToPath(new URL('../dist/plugin/native/process-runner.exe', import.meta.url))

async function assertExited(pids: [number, number]): Promise<void> {
  const deadline = Date.now() + 1000
  while (pids.some(processIsAlive) && Date.now() < deadline) await delay(25)
  assert.ok(pids.every((pid) => !processIsAlive(pid)), 'The job must terminate both fixture processes')
}

test('exchanges stdio and verifies CurrentUser DPAPI with synthetic data', async () => {
  const signal = AbortSignal.timeout(4000)
  const echo = await runFixture('echo', 2500, signal, { runner })
  const dpapi = await runFixture('dpapi', 2500, signal, { runner })
  assert.deepEqual(echo, { code: 0, output: 'synthetic-pipe', stderrBytes: 0 })
  assert.deepEqual(dpapi, { code: 0, output: 'dpapi-ok', stderrBytes: 0 })
})

test('terminates a fixture when stderr exceeds its budget', async () => {
  const result = await runFixture('stderr', 2500, AbortSignal.timeout(4000), { runner })
  assert.equal(result.code, 93)
  assert.equal(result.stderrBytes, 64 * 1024)
})

test('provider stdin reaches EOF independently of the worker control pipe', async () => {
  const result = await runFixture('eof', 2500, AbortSignal.timeout(4000), { runner })
  assert.deepEqual(result, { code: 0, output: 'provider-stdin-closed', stderrBytes: 0 })
})

test('deadline terminates both the root and its child', async () => {
  let pids: [number, number] | undefined
  let started = false
  const result = await runFixture('tree', 1000, AbortSignal.timeout(4000), {
    runner,
    onOutput(output) {
      pids = treePids(output)
      started = pids?.every(processIsAlive) ?? false
    },
  })
  assert.equal(result.code, 91)
  assert.ok(started && pids)
  await assertExited(pids)
})

test('cancelling the worker operation terminates both fixture processes', async () => {
  const cancellation = new AbortController()
  let pids: [number, number] | undefined
  const result = runFixture('tree', 2500, cancellation.signal, {
    runner,
    onOutput(output) {
      pids = treePids(output)
      if (pids?.every(processIsAlive)) cancellation.abort()
    },
  })
  await assert.rejects(result, { message: 'fixture-cancelled' })
  assert.ok(pids)
  await assertExited(pids)
})
