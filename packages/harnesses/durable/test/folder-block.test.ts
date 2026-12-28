import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { registerEnvConformance } from '@earendil-works/pi-durable/testing'
import { ConfigSchema, type Folders, foldersOf, type OtherFolders, realPath } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { BoxEnvServer } from '../src/box-env.ts'
import { traceOf } from '../src/commits-made.ts'
import { FolderBlock, HELPER_FILES, type Held, profileOf, reachedIn } from '../src/folder-block.ts'
import { healRead } from '../src/heal.ts'
import type { Said } from '../src/said.ts'

// An agent held to its project's folders, on real files and the real `sandbox-exec` and system log
// where this is a Mac. Every project, key and file is made up, in a temporary folder that stands
// for the person's home: their own is never read.

const context = BACKGROUND_CONTEXT
const mac = process.platform === 'darwin'
const opened: FolderBlock[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close()
})

async function until(what: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

let made = 0
function world(
  mode: OtherFolders,
  over: { program?: string; platform?: NodeJS.Platform } = {},
  given: { person?: string; own?: string[] } = {},
) {
  const person = given.person ?? realPath(tmp('tade-folder-block-'))
  const at = (path: string) => join(person, path)
  const put = (path: string, text: string) => {
    mkdirSync(dirname(at(path)), { recursive: true })
    writeFileSync(at(path), text)
  }
  put('ledger/own.txt', 'ours')
  put('tides/plan.txt', 'theirs')
  put('dotfiles/zshenv', 'export TIDES_KEY=made-up')
  put('.tade/config.yaml', 'key: made-up')
  put('.tade/projects/ledger/tasks/fix/context.md', 'the task')
  put('.tade/projects/tides/tasks/x/context.md', 'their task')
  put('.tade/accounts/bluefin/sign-in', 'made-up')
  mkdirSync(at('.tade/runs/durable/calls'), { recursive: true })
  symlinkSync(at('tides'), at('ledger/link'))
  symlinkSync(at('dotfiles/zshenv'), at('.zshenv'))
  const state = { mode, allow: [] as string[], there: true }
  const said: Said[] = []
  const env = { PATH: process.env.PATH ?? '', HOME: person }
  const block = new FolderBlock({
    held: (): Held => {
      const config = ConfigSchema.parse({
        accounts: { northwind: { harness: 'durable' }, bluefin: { harness: 'durable' } },
        projects: {
          ledger: {
            root: at('ledger'),
            links: [{ account: 'northwind' }],
            allow: { folders: state.allow },
          },
          tides: { root: at('tides') },
        },
      })
      const folders = foldersOf(config, {
        home: at('.tade'),
        person,
        project: 'ledger',
        task: 'ledger/fix',
        cwd: at('ledger'),
        account: 'northwind',
        open: HELPER_FILES,
        ...(given.own ? { own: given.own } : {}),
      })
      return state.mode === 'off' ? null : { mode: state.mode, folders }
    },
    name: `test-${process.pid}-${made++}`,
    profile: at('.tade/runs/durable/x.sb'),
    calls: at('.tade/runs/durable/calls/mine-'),
    cwd: at('ledger'),
    env: () => env,
    say: (one) => {
      if (state.there) said.push(one)
      return state.there
    },
    ...over,
  })
  opened.push(block)
  /** What a shell command prints, run as the agent's are. */
  const run = async (command: string) => {
    const line = await block.command('/bin/bash', ['-c', command])
    const ran = spawnSync(line.shell, line.args, { cwd: at('ledger'), env, encoding: 'utf8' })
    return { out: ran.stdout.trim(), code: ran.status }
  }
  const reached = () => said.filter((one) => one.type === 'folder_reached')
  return { at, put, block, state, said, run, reached }
}

const FOLDERS: Folders = {
  kept: [{ kind: 'home', name: 'home', path: '/me/.tade' }],
  open: [{ path: '/me/.tade/projects/ledger', write: true }],
  ports: [7654],
  around: [],
}

describe('the profile', () => {
  const profile = (blocked: boolean, folders = FOLDERS) =>
    profileOf({ folders, blocked, mark: 'tade-folders x', calls: '/me/.tade/calls/x-' })

  it('denies where it blocks, and only reports where it does not', () => {
    expect(profile(true)).toContain('(deny file-read* file-write* (subpath "/me/.tade")')
    expect(profile(true)).toContain('(deny network-outbound (remote ip "*:7654")')
    expect(profile(false)).not.toContain('(deny')
    expect(profile(false)).toContain('(with report)')
  })

  it('puts the deeper path later, whichever way it goes, and quotes what a path may hold', () => {
    const inside = {
      kind: 'project' as const,
      name: 'tides',
      path: '/me/.tade/projects/ledger/in "it',
    }
    const text = profile(true, { ...FOLDERS, kept: [inside, ...FOLDERS.kept] })
    const at = (part: string) => text.indexOf(part)
    expect(at('(subpath "/me/.tade")')).toBeLessThan(at('(subpath "/me/.tade/projects/ledger")'))
    expect(at('(subpath "/me/.tade/projects/ledger")')).toBeLessThan(at('/in \\"it")'))
  })
})

describe('a line of the system log', () => {
  const line = (eventMessage: unknown) => JSON.stringify({ eventMessage })

  it('is read where it is one of ours', () => {
    expect(
      reachedIn(line('Sandbox: cat(12) allow file-read-data /me/Zoë d/f\ntade-folders ab-1')),
    ).toEqual({ mark: 'tade-folders ab-1', program: 'cat', blocked: false, what: '/me/Zoë d/f' })
    expect(
      reachedIn(line('Sandbox: a b(1) deny(1) network-outbound remote:*:7654\ntade-folders x')),
    ).toMatchObject({ program: 'a b', blocked: true, what: 'remote:*:7654' })
  })

  it('is nothing where it is anything else', () => {
    for (const one of [
      'Filtering the log data',
      '{"half',
      line(7),
      line('Sandbox: cat(1) allow x'),
    ])
      expect(reachedIn(one), one).toBeNull()
  })
})

describe('where nothing holds it', () => {
  it('runs a command as it is on Linux, and for a project that has it off', async () => {
    const linux = world('block', { platform: 'linux' })
    expect(await linux.block.line()).toBeNull()
    expect(await linux.block.env(linux.at('ledger'))).toBeNull()
    expect(linux.block.blocks()).toBe(false)
    const off = world('off', { platform: 'darwin' })
    expect(await off.block.command('sh', ['-c', 'x'])).toEqual({ shell: 'sh', args: ['-c', 'x'] })
  })

  it('refuses to run where it should block and cannot, and runs and says so where it reports', async () => {
    const gone = { program: '/nowhere/sandbox-exec', platform: 'darwin' as const }
    const block = world('block', gone)
    await expect(block.block.line()).rejects.toThrow('Nothing was run')
    await expect(block.block.env(block.at('ledger'))).rejects.toThrow('could not be put in place')
    const report = world('report', gone)
    expect(await report.block.line()).toBeNull()
    expect(await report.block.line()).toBeNull()
    expect(report.said).toEqual([
      { type: 'folders_trouble', why: expect.stringContaining('is not reported') },
    ])
  })
})

describe.skipIf(!mac)('a command on a Mac', () => {
  const OUTSIDE = [
    'cat link/plan.txt',
    'cat ~/.zshenv',
    'cat ~/dotfiles/zshenv',
    'cat ~/.tade/config.yaml',
    'cat ~/.tade/projects/tides/tasks/x/context.md',
    'cat ~/.tade/accounts/bluefin/sign-in',
    'ls ~/tides',
  ]

  it('is refused what is outside its project where it blocks, by link too, and keeps its own', async () => {
    const { run, reached } = world('block')
    for (const one of OUTSIDE) expect(await run(one), one).toEqual({ out: '', code: 1 })
    expect((await run('echo x > ~/tides/new')).code).not.toBe(0)
    expect((await run('mv ~/.tade ~/moved')).code).not.toBe(0)
    expect(await run('cat own.txt ~/.tade/projects/ledger/tasks/fix/context.md')).toEqual({
      out: 'oursthe task',
      code: 0,
    })
    expect((await run('echo new > new.txt && cat new.txt && git --version')).code).toBe(0)
    expect((await run('ps -p $$ -o pid=')).code).toBe(0)
    await until(() => reached().length > 0)
    expect(reached()[0]).toMatchObject({ blocked: true })
  }, 60_000)

  it('has its git write down the commits it makes, and reads no other agent’s', async () => {
    const calls = '.tade/runs/durable/calls'
    const at = realPath(tmp('tade-folder-trace-'))
    const trace = traceOf(join(at, calls), 'ledger/fix')
    const theirs = traceOf(join(at, calls), 'tides/x')
    const { run } = world('block', {}, { person: at, own: [trace] })
    writeFileSync(theirs, 'their commits')
    const made = `git init -q . && GIT_TRACE_REFS=${trace} git -c user.name=Mo -c user.email=mo@example.com -c core.hooksPath=/dev/null commit -q --allow-empty -m one`
    expect((await run(made)).code).toBe(0)
    expect(readFileSync(trace, 'utf8')).toContain('HEAD')
    expect(await run(`cat ${theirs}`)).toEqual({ out: '', code: 1 })
  }, 60_000)

  it('is refused every file a shell starts or ends with, until one is allowed', async () => {
    const { run, put, state, at } = world('block')
    const files = [
      ...['.zprofile', '.zshrc', '.zlogin', '.zlogout', '.bashrc', '.bash_profile'],
      ...['.bash_login', '.bash_logout', '.profile', '.config/tade/env'],
      ...['.config/fish/config.fish', '.config/fish/conf.d/a.fish'],
    ]
    for (const file of files) put(file, 'export TIDES_KEY=made-up')
    put('dotfiles/keys.fish', 'set -gx TIDES_KEY made-up')
    symlinkSync(at('dotfiles/keys.fish'), at('.config/fish/conf.d/keys.fish'))
    const all = [...files, '.config/fish/conf.d/keys.fish', 'dotfiles/keys.fish']
    for (const file of all) expect(await run(`cat ~/${file}`), file).toEqual({ out: '', code: 1 })
    // What it needs of them is nothing: a login shell still runs its command.
    for (const shell of ['/bin/zsh', '/bin/bash', '/bin/sh'])
      expect(await run(`${shell} -lc 'echo ran'`), shell).toEqual({ out: 'ran', code: 0 })
    state.allow = [at('.zlogin'), at('.config/fish')]
    for (const file of ['.zlogin', '.config/fish/config.fish', '.config/fish/conf.d/keys.fish'])
      expect((await run(`cat ~/${file}`)).code, file).toBe(0)
    expect((await run('cat ~/.zlogout')).code).toBe(1)
  }, 60_000)

  it('cannot put a link where its own folder is, to have that opened', async () => {
    const { run } = world('block')
    for (const own of ['~/ledger', '~/.tade/projects/ledger/tasks/fix'])
      expect((await run(`mv ${own} ~/aside; rm -rf ${own}/* && rmdir ${own}`)).code).not.toBe(0)
    // Not made yet: a folder may be made there, and a link may not.
    const documents = '~/.tade/projects/ledger/documents'
    expect((await run(`ln -s ~/tides ${documents}`)).code).not.toBe(0)
    expect((await run(`mkdir -p ${documents} && mkdir -p ${documents}/fix`)).code).toBe(0)
    expect((await run('cat ~/tides/plan.txt')).code).not.toBe(0)
  }, 60_000)

  it('is stopped from nothing where it only reports, and what it read is said once', async () => {
    const { run, reached, state, block } = world('report')
    // The system log's reader takes a moment to start: asked again until it has seen one.
    await until(async () => {
      expect((await run('cat link/plan.txt')).out).toBe('theirs')
      return reached().length > 0
    })
    expect(reached()[0]).toMatchObject({ place: 'project', name: 'tides', program: 'cat' })
    expect(reached()[0]).toMatchObject({ blocked: false })
    for (const one of OUTSIDE) expect((await run(one)).code, one).toBe(0)
    await until(() => reached().some((one) => 'place' in one && one.place === 'startup'))
    const names = reached().map((one) => JSON.stringify(one))
    expect(new Set(names).size).toBe(names.length)
    // While Tade is closed it is kept, and said when it is back.
    state.there = false
    const before = reached().length
    await run('head -1 ~/tides/plan.txt')
    await until(() => {
      state.there = true
      block.flush()
      state.there = false
      return reached().length > before
    })
  }, 90_000)

  it('has what is allowed at its next command and its next read', async () => {
    const { run, state, at, block } = world('block')
    expect((await run('cat ~/tides/plan.txt')).code).toBe(1)
    const read = async () => (await block.env(at('ledger')))?.readTextFile('link/plan.txt', context)
    expect(await read()).toMatchObject({ ok: false, error: { code: 'permission_denied' } })
    state.allow = [at('tides')]
    expect((await run('cat ~/tides/plan.txt')).out).toBe('theirs')
    expect(await read()).toEqual({ ok: true, value: 'theirs' })
  }, 60_000)

  it('is not read a picture for in this process that its own was refused', async () => {
    const { put, at, block } = world('block')
    put('tides/shot.png', 'not read')
    const refused = await healRead(
      { name: 'read', arguments: { path: at('tides/shot.png') } },
      { isError: true, diagnostics: [{ severity: 'error', message: '', code: 'tool_error' }] },
      {} as never,
      {
        cwd: at('ledger'),
        processor: () => Promise.reject(new Error('never asked')),
        imageType: () => 'image/png',
        files: () => block.env(at('ledger')),
      },
    )
    expect(refused).toBeUndefined()
  }, 60_000)
})

if (mac)
  registerEnvConformance(
    {
      describe,
      expect: expect as never,
      it: (title, test, timeoutMs) => it(title, test, timeoutMs ?? 30_000),
    },
    'an agent’s own process for files, held',
    async (use) => {
      const { block, at } = world('block')
      // An empty folder of its own, as the suite expects to start in.
      mkdirSync(at('ledger/suite'))
      const env = await block.env(at('ledger/suite'))
      if (!env) throw new Error('it was not held')
      await use(env)
    },
  )

describe('the process its files are read in', () => {
  it('ends when nothing is asked of it, and starts again when something is', async () => {
    const cwd = realPath(tmp('tade-folder-block-'))
    writeFileSync(join(cwd, 'a'), 'here')
    const serve = HELPER_FILES[0] ?? ''
    const envDir = join(HELPER_FILES[1] ?? '', 'dist', 'env')
    const server = new BoxEnvServer(
      {
        id: 'idle',
        workdir: cwd,
        command: process.execPath,
        args: [serve, envDir, '(?!)'],
        env: {},
        cwd,
      },
      { idleMs: 50 },
    )
    const child = () => (server as unknown as { child: { pid: number } | null }).child
    const env = server.env(cwd)
    expect(await env.readTextFile('a', context)).toEqual({ ok: true, value: 'here' })
    const first = child()?.pid
    await until(() => child() === null)
    // A file held open keeps it.
    const reader = await env.openTextLineReader('a', context)
    if (!reader.ok) throw reader.error
    expect(child()?.pid).not.toBe(first)
    expect(await reader.value.readLine(context)).toMatchObject({ ok: true })
    await reader.value.close(context)
    await until(() => child() === null)
    await server.close()
    expect(existsSync(serve) && readFileSync(join(cwd, 'a'), 'utf8')).toBe('here')
  }, 60_000)
})
