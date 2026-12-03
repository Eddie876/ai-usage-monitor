import { stat } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { findPackagedCodex } from '../process.ts'

async function* existing(paths: readonly string[], signal: AbortSignal): AsyncGenerator<string> {
  const seen = new Set<string>()
  for (const path of paths) {
    signal.throwIfAborted()
    if (!/^[a-z]:\\/i.test(path) || seen.has(path.toLowerCase())) continue
    seen.add(path.toLowerCase())
    const info = await stat(path).catch(() => undefined)
    signal.throwIfAborted()
    if (info?.isFile()) yield path
  }
}

function pathDirectories(): string[] {
  return (process.env.PATH ?? '').split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => /^[a-z]:[\\/]/i.test(entry) && isAbsolute(entry))
}

export async function* codexExecutables(signal: AbortSignal): AsyncGenerator<string> {
  if (process.platform !== 'win32') return
  const local = process.env.LOCALAPPDATA
  const home = process.env.USERPROFILE
  const roaming = process.env.APPDATA
  const path = pathDirectories()
  const paths = [
    ...path.map((dir) => join(dir, 'codex.exe')),
    ...(local ? [join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'), join(local, 'Programs', 'codex', 'codex.exe')] : []),
    ...(home ? [join(home, '.local', 'bin', 'codex.exe')] : []),
  ]
  const npm = new Set(roaming ? [...path, join(roaming, 'npm')] : path)
  for (const dir of npm) {
    for (const packages of [join(dir, 'node_modules'), join(dir, 'node_modules', '@openai', 'codex', 'node_modules')]) {
      const vendor = join(packages, '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc')
      paths.push(join(vendor, 'bin', 'codex.exe'), join(vendor, 'codex', 'codex.exe'))
    }
  }
  yield* existing(paths, signal)
  const desktop = await findPackagedCodex(signal)
  if (desktop) yield* existing([desktop], signal)
}

export async function agyExecutable(signal: AbortSignal): Promise<string | undefined> {
  if (process.platform !== 'win32') return
  const candidates = pathDirectories().map((dir) => join(dir, 'agy.exe'))
  const local = process.env.LOCALAPPDATA
  if (local) candidates.push(join(local, 'agy', 'bin', 'agy.exe'))
  for await (const path of existing(candidates, signal)) return path
}

export async function orcaExecutable(signal: AbortSignal): Promise<string | undefined> {
  if (process.platform !== 'win32') return
  // The packaged Worker uses the desktop executable, with its matching CLI alongside it.
  const path = join(dirname(process.execPath), 'resources', 'bin', 'orca.exe')
  for await (const file of existing([path], signal)) return file
}
