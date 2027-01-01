import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Bundle } from '../scripts/release/bundle.ts'
import { packagesIn, unmatched } from '../scripts/release/git-source.ts'
import { tmp } from './fixtures/mkrepo.ts'

// Tade in one folder on Windows, run: each program in it, with Windows' own on the PATH and nothing
// else. Only the windows workflow makes one, and says where (`TADE_FOLDER`). An agent at work in it
// is `packages/cli/test/serve-agent.test.ts`, run on the same folder.

const folder = process.env.TADE_FOLDER ?? ''
const windows = process.env.SystemRoot ?? 'C:\\Windows'

function ran(program: string, args: string[], shell = false): string {
  const home = tmp('tade-folder-')
  const at = join(folder, program)
  const done = spawnSync(shell ? `"${at}" ${args.join(' ')}` : at, shell ? [] : args, {
    shell,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      SystemRoot: windows,
      ComSpec: join(windows, 'System32', 'cmd.exe'),
      PATH: `${join(windows, 'System32')};${windows}`,
      TEMP: home,
      TMP: home,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      TADE_HOME: home,
    },
  })
  if (done.status !== 0)
    throw new Error(`${program} ${args.join(' ')}: ${done.status} ${done.error} ${done.stderr}`)
  return done.stdout.trim()
}

describe.skipIf(folder === '')('the folder, with nothing else installed', () => {
  const made = () => JSON.parse(readFileSync(join(folder, 'bundle.json'), 'utf8')) as Bundle

  it('runs Tade, by its command and as an app does', () => {
    const { tade, node, command, args } = made()
    expect(ran('bin/tade.cmd', ['--version'], true)).toContain(tade)
    const own = args.map((one) => (one.startsWith('-') ? one : join(folder, one)))
    expect(ran(command, [...own, '--version'])).toContain(tade)
    expect(ran(command, ['--version'])).toBe(`v${node}`)
  })

  it('has the Git whose packages are listed, and so whose source a release has', () => {
    const packages = packagesIn(readFileSync(join(folder, 'licenses/git-for-windows.txt'), 'utf8'))
    const versions = readFileSync(join(folder, 'git/etc/package-versions.txt'), 'utf8')
    expect(unmatched(packages, versions)).toEqual([])
  })

  it('loads the native modules Tade has', () => {
    const load = `
      const at = require('node:module').createRequire(process.argv[1])
      const Database = at('better-sqlite3')
      const one = new Database(':memory:').prepare('select 41 + 1 as n').get()
      if (typeof at('@lydell/node-pty').spawn !== 'function') throw new Error('no pty')
      console.log(one.n)`
    expect(ran('bin/node.exe', ['-e', load, join(folder, 'tade', 'package.json')])).toBe('42')
  })

  it('has a Git that reaches a server, and reads its own settings', () => {
    expect(ran('git/cmd/git.exe', ['config', '--system', 'core.editor'])).toBe('nano.exe')
    const url = 'https://github.com/git-for-windows/git'
    expect(ran('git/cmd/git.exe', ['ls-remote', url, 'HEAD'])).toMatch(/^[0-9a-f]{40}\s+HEAD$/)
    expect(ran('git/cmd/git.exe', ['credential-manager', '--version'])).toMatch(/^\d+\./)
    expect(ran('git/cmd/git.exe', ['lfs', 'version'])).toContain('git-lfs')
  })

  it('has a bash with what scripts use', () => {
    const bash = (line: string) => ran('git/bin/bash.exe', ['-c', line])
    expect(bash('cat <(echo named)')).toBe('named')
    expect(bash("printf 'b\\na\\n' | sort | head -n 1 | sed s/a/c/ | awk '{print $1}'")).toBe('c')
    expect(bash('perl -MIO::Socket::SSL -e "print 7"')).toBe('7')
    expect(bash('command -v nano ssh gpg curl tar | wc -l')).toBe('5')
    expect(ran('bin/rg.exe', ['--version'])).toContain('ripgrep')
  })

  it('has Tade’s own program, and every licence', () => {
    expect(ran('tade/native/windows/bin/tade-windows.exe', ['ps'])).toContain('node')
    for (const one of ['node', 'git-for-windows', 'ripgrep', 'windows-terminal'])
      expect(existsSync(join(folder, 'licenses', `${one}.txt`)), one).toBe(true)
  })
})
