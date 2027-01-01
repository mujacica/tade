import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema, gitToldAt } from '@tade/core'
import type { HarnessHere } from '@tade/workbench/machine'
import { afterEach, describe, expect, it } from 'vitest'
import { appPath, loginPath, pathWithGit } from '../src/app-path.ts'
import { firstRun, type Machine, type Need } from '../src/first-run.ts'
import { notAChild, unnamed } from '../src/parent.ts'

const config = ConfigSchema.parse({})
const signIn: HarnessHere['signIn'] = {
  launch: { command: 'claude', args: ['auth', 'login'], env: {} },
  how: 'a page',
}

/** A folder with these programs in it, each answering `says`. */
function programs(all: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'tade-first-'))
  for (const [name, says] of Object.entries(all)) {
    writeFileSync(join(dir, name), `#!/bin/sh\necho '${says}'\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return dir
}

const ran = (code: number, stdout = '') => ({
  code,
  stdout,
  stderr: '',
  missing: false,
  timedOut: false,
})

function machine(over: Partial<Machine>, harness: Partial<HarnessHere> = {}): Machine {
  const one = {
    id: config.orchestrator.harness,
    signedIn: false,
    who: null,
    signIn,
    install: { command: 'curl -fsSL https://claude.ai/install.sh | bash' },
    ...harness,
  } as unknown as HarnessHere
  return {
    platform: 'darwin',
    env: { PATH: programs({}) },
    run: (async () => ran(0, 'git version 2.50.1')) as unknown as Machine['run'],
    harnesses: async () => [one],
    providers: async () => [],
    ...over,
  }
}

const by = async (m: Machine) => {
  const found = await firstRun(config, '/nowhere', m)
  return { ready: found.ready, ...Object.fromEntries(found.needs.map((one) => [one.id, one])) }
}

describe('what a first run is missing', () => {
  it('names each with how it is put right, on a Mac with nothing', async () => {
    expect(await by(machine({}))).toMatchObject({
      ready: false,
      git: {
        state: 'missing',
        fix: { kind: 'run', command: '/usr/bin/xcode-select', args: ['--install'] },
      },
      harness: {
        state: 'missing',
        fix: { kind: 'run', args: ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'] },
      },
      'sign-in': { state: 'missing', fix: { kind: 'tell' } },
    })
  })

  it('runs the Windows install fix in PowerShell', async () => {
    const line = 'irm https://claude.ai/install.ps1 | iex'
    const found = await by(machine({ platform: 'win32' }, { install: { command: line } }))
    expect(found).toMatchObject({
      harness: {
        fix: {
          kind: 'run',
          command: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          args: ['-NoLogo', '-Command', line],
          says: `Runs \`${line}\`.`,
        },
      },
    })
  })

  it('never runs the Mac’s stand-in git, which would open Apple’s installer', async () => {
    const asked: string[] = []
    const found = await by(
      machine({
        env: { PATH: '/usr/bin' },
        run: (async (command: string) => {
          asked.push(command)
          return ran(2)
        }) as unknown as Machine['run'],
      }),
    )
    expect(found).toMatchObject({ git: { state: 'missing' } })
    expect(asked).toEqual(['/usr/bin/xcode-select'])
  })

  it('tells an old git from a missing one, and one that would not answer from both', async () => {
    const env = { PATH: programs({ git: '' }) }
    const saying = (code: number, said: string) =>
      by(machine({ env, run: (async () => ran(code, said)) as unknown as Machine['run'] }))
    expect(await saying(0, 'git version 2.20.0')).toMatchObject({
      git: { state: 'too_old', version: '2.20.0' },
    })
    expect(await saying(1, '')).toMatchObject({ git: { state: 'unknown' } })
  })

  it('offers the sign-in where its program is here, and is ready once somebody is in', async () => {
    const env = { PATH: programs({ git: '', claude: '' }) }
    expect(await by(machine({ env }))).toMatchObject({
      ready: false,
      harness: { state: 'ok' },
      'sign-in': { state: 'missing', fix: { kind: 'sign-in' } },
    })
    expect(await by(machine({ env }, { signedIn: true, who: 'a@b.c' }))).toMatchObject({
      ready: true,
      'sign-in': { state: 'ok', said: 'Signed in as a@b.c.' },
    })
  })

  it('needs no Claude Code of somebody signed in to another provider', async () => {
    const env = { PATH: programs({ git: '' }) }
    expect(await by(machine({ env, providers: async () => ['openrouter'] }))).toMatchObject({
      ready: true,
      harness: { state: 'missing' },
    })
  })

  it('says a sign-in it could not read is unknown, not missing', async () => {
    const providers = () => Promise.reject(new Error('unreadable'))
    expect(await by(machine({ providers }))).toMatchObject({
      ready: false,
      'sign-in': { state: 'unknown' },
    })
  })
})

describe('Git on Windows', () => {
  const winget = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe'
  const powershell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  const page = 'https://git-scm.com/downloads/win'
  const all = ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe']

  /** A Windows with these files, whose registry names `folder`. */
  async function git(
    files: string[],
    says = 'git version 2.56.1.windows.2',
    folder = '',
    code = 0,
  ) {
    const found = await by(
      machine({
        platform: 'win32',
        env: {
          Path: 'C:\\mine;C:\\Windows\\System32',
          ProgramFiles: 'C:\\Program Files',
          LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
        },
        exists: (path) => files.includes(path),
        run: (async (command: string) =>
          ran(
            command === powershell ? code : 0,
            command === powershell ? Buffer.from(folder).toString('base64') : says,
          )) as unknown as Machine['run'],
      }),
    )
    return (found as unknown as { git: Need }).git
  }
  afterEach(() => gitToldAt([]))

  it('is installed by one press where winget is', async () => {
    const { state, said, fix } = await git([winget])
    expect(state).toBe('missing')
    expect(said).toContain('Git for Windows is not on this computer')
    expect(fix).toMatchObject({ kind: 'run', command: powershell, page })
    const line = (fix as { args: string[] }).args.at(-1) ?? ''
    expect(line).toContain(`& '${winget}' install --id Git.Git --exact --source winget`)
    expect(line).toContain('--accept-package-agreements --accept-source-agreements')
    // What an app shows when it failed is the last line: where to get it by hand, and what to choose.
    expect(line).toMatch(/'Git was not installed\. [^']*downloads\/win[^']*'; exit 1$/)
    // Nothing a command line would need escaped.
    expect(line).not.toContain('"')
    expect(line).toMatch(/^[ -~]+$/)
  })

  it('is got by hand where winget is not', async () => {
    const { state, fix } = await git([])
    expect(state).toBe('missing')
    expect(fix).toEqual({ kind: 'tell', says: expect.stringContaining(page), page })
  })

  it('is not called missing where the registry could not be asked, and can still be installed', async () => {
    const found = await git([winget], undefined, '', 7)
    expect(found).toMatchObject({ state: 'unknown', fix: { kind: 'run' } })
    expect(found.said).toContain('PowerShell ended with 7')
  })

  it('is missing without its Git Bash', async () => {
    const found = await git([winget, 'C:\\mine\\git.exe'])
    expect(found).toMatchObject({ state: 'missing', fix: { kind: 'run' } })
    expect(found.said).toContain('without Git Bash')
  })

  it('is found where it was installed since, with none on the PATH', async () => {
    expect(await git(all)).toMatchObject({ state: 'ok', version: '2.56.1', fix: null })
    const chosen = ['E:\\Git\\cmd\\git.exe', 'E:\\Git\\bin\\bash.exe']
    expect(await git(chosen, undefined, 'E:\\Git')).toMatchObject({ state: 'ok' })
  })

  it('is updated the same way, and one that came another way is the person’s', async () => {
    const old = 'git version 2.30.0.windows.1'
    expect(await git([...all, winget], old)).toMatchObject({
      state: 'too_old',
      version: '2.30.0',
      fix: { kind: 'run' },
    })
    expect(await git([...all, winget, 'C:\\mine\\git.exe'], old)).toMatchObject({
      state: 'too_old',
      fix: { kind: 'tell', says: expect.stringContaining('C:\\mine\\git.exe') },
    })
  })
})

describe('the PATH of a Tade an app started', () => {
  it('keeps the shell’s order, and has Tade’s own Node last', () => {
    const path = (login: string | null, had: string, node: string, home: string) =>
      appPath(login, had, node, home, 'darwin')
    expect(path('/mine:/usr/bin', '/usr/bin:/bin', '/App/node/bin/node', '/Users/me')).toBe(
      '/mine:/usr/bin:/bin:/Users/me/.local/bin:/opt/homebrew/bin:/usr/local/bin:/App/node/bin',
    )
    expect(path(null, 'relative::/bin', '/n/node', '/h')).not.toContain('relative')
  })

  it('keeps every folder Windows has on it, drive letters and all', () => {
    const had = String.raw`C:\Windows\system32;C:\Program Files\Git\cmd;relative;;D:\tools`
    expect(
      appPath(null, had, String.raw`C:\App\bin\node.exe`, String.raw`C:\Users\me`, 'win32'),
    ).toBe(
      String.raw`C:\Windows\system32;C:\Program Files\Git\cmd;D:\tools;C:\Users\me\.local\bin;C:\App\bin`,
    )
  })

  it('has a Git installed since last, where there is none on it', () => {
    const git = 'C:\\Program Files\\Git\\cmd\\git.exe'
    const on = (...files: string[]) => {
      const has = (path: string) => files.includes(path)
      const env = { ProgramFiles: 'C:\\Program Files' }
      return { platform: 'win32' as const, env, runs: has, exists: has }
    }
    const path = 'C:\\mine;C:\\App\\bin'
    const added = 'C:\\mine;C:\\App\\bin;C:\\Program Files\\Git\\cmd'
    expect(pathWithGit(path, on(git))).toBe(added)
    expect(pathWithGit(added, on(git))).toBe(added)
    expect(pathWithGit(path, on())).toBe(path)
    expect(pathWithGit(path, on(git, 'C:\\mine\\git.exe'))).toBe(path)
    expect(pathWithGit('/usr/bin', { platform: 'darwin' })).toBe('/usr/bin')
  })

  it('is read past whatever the login says, and given up on where it hangs', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-login-'))
    writeFileSync(join(home, '.profile'), 'echo hello\nPATH=/from/profile:$PATH\n')
    const env = { HOME: home, PATH: '/usr/bin:/bin' }
    expect(await loginPath({ shell: '/bin/sh', env, home })).toMatch(/^\/from\/profile:/)
    writeFileSync(join(home, '.profile'), 'sleep 20\n')
    expect(await loginPath({ shell: '/bin/sh', env, home, timeoutMs: 200 })).toBeNull()
    expect(await loginPath({ shell: '/opt/odd/nu', env, home })).toBeNull()
  })
})

describe('whose the pipe is', () => {
  const pipe = (nlink: number) => ({ isFIFO: () => true, isSocket: () => false, nlink })
  const file = { isFIFO: () => false, isSocket: () => false, nlink: 1 }
  it('is the app’s where it has no name, and nobody’s where it has', () => {
    expect(unnamed(pipe(0))).toBe(true)
    expect(unnamed(pipe(1))).toBe(false)
    expect(unnamed(file)).toBe(false)
    expect(unnamed({ isFIFO: () => false, isSocket: () => true, nlink: 1 })).toBe(true)
  })
  it('is asked of both, and a closed one is nobody’s', () => {
    const on = { platform: 'darwin' as const }
    expect(notAChild(() => pipe(0), on)).toBeNull()
    expect(notAChild((fd) => (fd === 1 ? file : pipe(0)), on)).toContain('standard output')
    expect(
      notAChild(() => {
        throw new Error('EBADF')
      }, on),
    ).toContain('standard input')
  })
  it('is asked of the streams on Windows, whose descriptors never say they are pipes', () => {
    const streams = (stdin: unknown, stdout: unknown) =>
      notAChild(() => file, { platform: 'win32', streams: () => [stdin, stdout] })
    const terminal = Object.assign(new Socket(), { isTTY: true })
    expect(streams(new Socket(), new Socket())).toBeNull()
    expect(streams(terminal, new Socket())).toContain('standard input')
    expect(streams(new Socket(), {})).toContain('standard output')
  })
})

describe('what a first run says of the rest', () => {
  const asking = (answers: Record<string, ReturnType<typeof ran>>) =>
    (async (command: string) => answers[command] ?? ran(127)) as unknown as Machine['run']

  it('runs the Mac’s own git once Apple’s tools are there, and sends an old one to System Settings', async () => {
    const at = (says: string) =>
      by(
        machine({
          env: { PATH: '/usr/bin' },
          run: asking({
            '/usr/bin/xcode-select': ran(0, '/Library/Developer/CommandLineTools'),
            '/usr/bin/git': ran(0, says),
          }),
        }),
      )
    expect(await at('git version 2.50.1 (Apple Git-155)')).toMatchObject({
      git: { state: 'ok', version: '2.50.1', said: 'Git 2.50.1', fix: null },
    })
    expect(await at('git version 2.20.0 (Apple Git-117)')).toMatchObject({
      git: {
        state: 'too_old',
        fix: { kind: 'tell', says: expect.stringContaining('System Settings') },
      },
    })
  })

  it('has no installer to run for a missing git off a Mac, and names the git to update', async () => {
    expect(await by(machine({ platform: 'linux' }))).toMatchObject({
      git: {
        state: 'missing',
        fix: { kind: 'tell', says: expect.stringContaining('package manager') },
      },
    })
    const dir = programs({ git: '' })
    const old = await by(
      machine({
        platform: 'linux',
        env: { PATH: dir },
        run: (async () => ran(0, 'git version 2.1.0')) as unknown as Machine['run'],
      }),
    )
    expect(old).toMatchObject({
      git: {
        state: 'too_old',
        fix: {
          kind: 'tell',
          says: `Update the git at ${join(dir, 'git')} the way it was installed.`,
        },
      },
    })
  })

  it('says how Claude Code is got where it cannot be installed from here, or nothing says how', async () => {
    const cannot = 'Claude Code is not made for this computer'
    expect(await by(machine({}, { install: { cannot } as never }))).toMatchObject({
      harness: { state: 'missing', fix: { kind: 'tell', says: cannot } },
    })
    expect(await by(machine({ harnesses: async () => [] }))).toMatchObject({
      harness: {
        state: 'missing',
        fix: { kind: 'tell', says: expect.stringContaining('claude.com') },
      },
      'sign-in': { state: 'missing', fix: { kind: 'tell', says: 'Install Claude Code first.' } },
    })
  })

  it('names the providers somebody is signed in to, and one it could not read with no words of its own', async () => {
    const env = { PATH: programs({ git: '', claude: '' }) }
    expect(
      await by(machine({ env, providers: async () => ['openrouter', 'openai'] })),
    ).toMatchObject({
      'sign-in': { state: 'ok', said: 'Signed in to openrouter, openai.' },
    })
    const providers = () => Promise.reject('not an Error')
    expect(await by(machine({ env, providers }))).toMatchObject({
      'sign-in': {
        state: 'unknown',
        said: expect.stringMatching(/could not be read: \?$/),
        fix: { kind: 'sign-in' },
      },
    })
  })

  it('says a Git for Windows that would not give its version is unknown, with nothing to run', async () => {
    const all = ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe']
    const found = await by(
      machine({
        platform: 'win32',
        env: { Path: 'C:\\Windows\\System32', ProgramFiles: 'C:\\Program Files' },
        exists: (path) => all.includes(path),
        run: (async () => ran(1)) as unknown as Machine['run'],
      }),
    )
    expect(found).toMatchObject({
      git: {
        state: 'unknown',
        version: null,
        fix: null,
        said: expect.stringContaining(all[0] ?? ''),
      },
    })
  })
})
