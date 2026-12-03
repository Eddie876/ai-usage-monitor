import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('The package targets Windows x64.')
}

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const build = join(dist, 'native')
const output = join(dist, 'plugin')
const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
const installation = execFileSync(vswhere, [
  '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
], { encoding: 'utf8' }).trim()
if (!installation) throw new Error('Install the Visual Studio C++ x64 build tools and the Windows SDK.')

const vcvars = join(installation, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const cmd = join(system, 'cmd.exe')
const setup = spawnSync(cmd, ['/d', '/s', '/c', `""${vcvars}" >nul && set"`], {
  encoding: 'utf8', windowsVerbatimArguments: true,
})
if (setup.status !== 0) throw new Error('Could not initialize the Visual Studio x64 toolchain.')
const env = Object.fromEntries(setup.stdout.split(/\r?\n/).flatMap((line) => {
  const separator = line.indexOf('=')
  return separator > 0 ? [[line.slice(0, separator), line.slice(separator + 1)]] : []
}))

for (const folder of [build, join(output, 'src', 'providers'), join(output, 'native'), join(output, 'assets')]) {
  mkdirSync(folder, { recursive: true })
}
execFileSync('cl.exe', [
  '/nologo', '/std:c++17', '/EHsc', '/W4', '/WX', '/O2', '/MT', join(root, 'native', 'process-runner.cpp'),
  '/Fe:process-runner.exe', '/link', 'crypt32.lib',
], { cwd: build, env, stdio: 'inherit' })

const sourceFiles = [
  'orca-plugin.json', 'INSTALL.md',
  'assets/quota-success.png', 'assets/quota-warning.png', 'assets/quota-danger.png',
  ...['cache.ts', 'fixture.txt', 'panel.check.ts', 'panel.tsx', 'process.ts', 'protocol.ts', 'provider.ts',
    'refresh-schedule.ts', 'settings.ts', 'usage.ts', 'usage-host.ts', 'usage-service.ts', 'usage-view.ts', 'worker.ts']
    .map((file) => `src/${file}`),
  ...['antigravity.ts', 'claude.ts', 'codex.ts', 'copilot.ts', 'input.ts', 'orca-claude.ts', 'read-file.ts', 'windows.ts']
    .map((file) => `src/providers/${file}`),
]
const runner = 'native/process-runner.exe'
copyFileSync(join(build, 'process-runner.exe'), join(output, runner))
for (const file of sourceFiles) {
  copyFileSync(join(root, file), join(output, file))
}

console.log(`Plugin folder: ${output}`)

if (process.argv.includes('--zip')) {
  const { version } = JSON.parse(readFileSync(join(output, 'orca-plugin.json'), 'utf8'))
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)*$/i.test(version)) {
    throw new Error('The plugin manifest must contain a version suitable for the ZIP filename.')
  }
  const name = `ai-usage-monitor-orca-${version}-win-x64`
  const archive = join(dist, `${name}.zip`)
  const temporary = join(dist, `.${name}-${randomUUID()}.zip`)
  try {
    execFileSync(join(system, 'tar.exe'), [
      '-a', '-cf', temporary, '-C', output, ...sourceFiles, runner,
    ], { stdio: 'inherit' })
    renameSync(temporary, archive)
  } finally {
    rmSync(temporary, { force: true })
  }
  console.log(`Local plugin ZIP: ${archive}`)
}
