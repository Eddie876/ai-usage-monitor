import { execFile, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

export type Fixture = 'echo' | 'eof' | 'stderr' | 'dpapi' | 'tree'
export type FixtureResult = { code: number | null; output: string; stderrBytes: number }
export type CliOperation = 'codex' | 'agy-version' | 'agy-usage' | 'orca-accounts'
export type ProcessInput = { send(line: string): void; close(): void; finish(): void }
export type CliResult = FixtureResult & { error: string }
export type CliProtocol = {
  start(input: ProcessInput): void
  receive(chunk: Buffer, input: ProcessInput): void
}
export type RunCli = (operation: CliOperation, executable: string, timeoutMs: number, signal: AbortSignal, protocol?: CliProtocol) => Promise<CliResult>

const defaultRunner = fileURLToPath(new URL('../native/process-runner.exe', import.meta.url))
const environmentKeys = ['SystemRoot', 'WINDIR', 'SystemDrive', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'PATH', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_FILE', 'SSL_CERT_DIR']

export function runFixture(
  fixture: Fixture,
  timeoutMs: number,
  signal: AbortSignal,
  options: { runner?: string; onOutput?: (output: string) => void } = {},
): Promise<FixtureResult> {
  return runContained('--run', fixture, timeoutMs, signal, {
    ...options,
    closeInputOnStart: fixture === 'eof',
    protocol: fixture === 'echo' ? { start: (input) => input.send('synthetic-pipe'), receive() {} } : undefined,
  }).then(({ code, output, stderrBytes }) => ({ code, output, stderrBytes }))
}

export function createCliRunner(runner = defaultRunner): RunCli {
  return (operation, executable, timeoutMs, signal, protocol) => runContained('--cli', operation, timeoutMs, signal, {
    runner, executable, protocol, closeInputOnStart: operation !== 'codex',
  })
}

export function findPackagedCodex(signal: AbortSignal): Promise<string | undefined> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    execFile(defaultRunner, ['--locate-codex'], { signal, timeout: 2000, maxBuffer: 128 * 1024, windowsHide: true, cwd: tmpdir() }, (error, stdout) => {
      if (signal.aborted) reject(signal.reason)
      else resolve(error ? undefined : stdout.trim() || undefined)
    })
  })
}

function runContained(
  launch: '--run' | '--cli',
  mode: Fixture | CliOperation,
  timeoutMs: number,
  signal: AbortSignal,
  options: { runner?: string; executable?: string; closeInputOnStart?: boolean; protocol?: CliProtocol; onOutput?: (output: string) => void },
): Promise<CliResult> {
  signal.throwIfAborted()
  const env: NodeJS.ProcessEnv = {}
  for (const key of environmentKeys) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  if (mode === 'agy-version' || mode === 'agy-usage') env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'

  return new Promise((resolve, reject) => {
    const args = [launch, mode, String(process.pid), String(timeoutMs)]
    if (options.executable) args.push(options.executable)
    const child = spawn(options.runner ?? defaultRunner, args, {
      cwd: tmpdir(), env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let bytes = 0
    let stderrBytes = 0
    let failure: Error | undefined
    let stopTimer: ReturnType<typeof setTimeout> | undefined
    let inputClosed = false
    const stop = (error: Error) => {
      failure ??= error
      child.kill()
    }
    const input: ProcessInput = {
      send(line) {
        if (inputClosed) throw new Error('child-input-closed')
        const body = Buffer.from(`${line}\n`, 'utf8')
        if (body.length > 4096) throw new Error('child-input-limit')
        const frame = Buffer.allocUnsafe(4 + body.length)
        frame.writeUInt32LE(body.length)
        body.copy(frame, 4)
        child.stdin.write(frame)
      },
      close() {
        if (inputClosed) return
        inputClosed = true
        child.stdin.write(Buffer.alloc(4))
      },
      finish() {
        input.close()
        stopTimer ??= setTimeout(() => child.kill(), 250)
      },
    }
    const abort = () => stop(new Error('fixture-cancelled'))
    const watchdog = setTimeout(() => stop(new Error('runner-unresponsive')), timeoutMs + 2000)
    signal.addEventListener('abort', abort, { once: true })

    child.on('error', () => stop(new Error('runner-unavailable')))
    child.stdin.on('error', () => { /* The close event carries the outcome. */ })
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 256 * 1024) return stop(new Error('stdout-limit'))
      if (launch === '--run' || !options.protocol || options.onOutput) stdout.push(chunk)
      try {
        options.onOutput?.(Buffer.concat(stdout).toString('utf8'))
        options.protocol?.receive(chunk, input)
      } catch (error) {
        stop(error instanceof Error ? error : new Error('child-protocol-failed'))
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length
      if (stderrBytes > 64 * 1024) return stop(new Error('stderr-limit'))
      if (launch === '--cli') stderr.push(chunk)
    })
    child.once('close', (code) => {
      clearTimeout(watchdog)
      clearTimeout(stopTimer)
      signal.removeEventListener('abort', abort)
      if (failure) reject(failure)
      else resolve({ code, output: Buffer.concat(stdout).toString('utf8').trim(), stderrBytes, error: Buffer.concat(stderr).toString('utf8') })
    })
    try {
      options.protocol?.start(input)
      if (options.closeInputOnStart) input.close()
    } catch (error) {
      stop(error instanceof Error ? error : new Error('child-protocol-failed'))
    }
  })
}

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

export function treePids(output: string): [number, number] | undefined {
  const match = /^(\d+) (\d+)\r?\n/.exec(output)
  if (match) return [Number(match[1]), Number(match[2])]
}
