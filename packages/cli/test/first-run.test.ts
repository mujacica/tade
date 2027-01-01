import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import type { HarnessHere } from '@tade/workbench/machine'
import { describe, expect, it } from 'vitest'
import { appPath, loginPath } from '../src/app-path.ts'
import { firstRun, type Machine } from '../src/first-run.ts'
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

describe('the PATH of a Tade an app started', () => {
  it('keeps the shell’s order, and has Tade’s own Node last', () => {
    expect(appPath('/mine:/usr/bin', '/usr/bin:/bin', '/App/node/bin/node', '/Users/me')).toBe(
      '/mine:/usr/bin:/bin:/Users/me/.local/bin:/opt/homebrew/bin:/usr/local/bin:/App/node/bin',
    )
    expect(appPath(null, 'relative::/bin', '/n/node', '/h')).not.toContain('relative')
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
    expect(notAChild(() => pipe(0))).toBeNull()
    expect(notAChild((fd) => (fd === 1 ? file : pipe(0)))).toContain('standard output')
    expect(
      notAChild(() => {
        throw new Error('EBADF')
      }),
    ).toContain('standard input')
  })
})
