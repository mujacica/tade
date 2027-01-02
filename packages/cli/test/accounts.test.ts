import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workbench } from '@tade/workbench'
import { takeAccountRequests } from '@tade/workbench/account-requests'
import { beforeEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade accounts` is a question: it asks each harness who it is signed in as,
// needs no window, and — with a home made for the test — reads nobody's own.

describe('tade accounts', () => {
  let home: string
  let env: Record<string, string>

  const tade = (
    ...args: string[]
  ): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env } })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })

  beforeEach(() => {
    home = tmp('tade-cli-accounts-')
    env = { TADE_HOME: home, TADE_NO_GH: '1', HOME: home }
  })

  it('lists each harness’s own sign-in, and the accounts added beside it', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'accounts:\n  work:\n    harness: durable\nworkers:\n  accounts:\n    durable: work\n',
    )
    const result = await tade('accounts', '--json', '-c', join(home, 'config.yaml'))
    expect(result.code).toBe(0)
    const views = JSON.parse(result.stdout) as Array<Record<string, unknown>>
    expect(views.map((view) => [view.harness, view.name, view.forNewAgents])).toEqual([
      ['durable', null, false],
      ['durable', 'work', true],
    ])
    for (const view of views)
      expect(typeof (view.status as { signedIn: unknown }).signedIn).toBe('boolean')
  })

  it('adds one, has a project’s new agents run as it, and takes it away again', async () => {
    const repo = mkrepo()
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    const added = await tade('accounts', 'add', 'work')
    expect(added.code).toBe(0)
    // Nobody at a keyboard here, so its sign-in is said rather than run.
    expect(added.stdout).toContain('tade accounts sign-in work')
    expect(config().accounts.work).toMatchObject({ harness: 'durable' })

    const used = await tade('accounts', 'use', 'work', '--project', 'app')
    expect(used.code).toBe(0)
    expect(used.stdout).toContain('in app run as work')
    expect(config().projects.app.accounts).toEqual({ durable: 'work' })
    const listed = await tade('accounts', '-c', join(home, 'config.yaml'))
    expect(listed.stdout).toContain('new agents in app')

    expect((await tade('accounts', 'use', '--unset')).code).toBe(1)
    await tade('accounts', 'use', '--project', 'app', '--unset')
    expect(config().projects.app.accounts?.['durable']).toBeUndefined()

    // A harness written first, as an older script does, is still read and taken off.
    await tade('accounts', 'use', 'durable', 'work')
    expect(config().workers.accounts['durable']).toBe('work')
    const removed = await tade('accounts', 'remove', 'work')
    expect(removed.code).toBe(0)
    expect(config().accounts ?? {}).toEqual({})
    expect(config().workers?.accounts?.['durable']).toBeUndefined()
  })

  it('renames one everywhere the config names it, and refuses a name that is taken', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'accounts:\n  claude-work:\n    harness: durable\n  side:\n    harness: durable\nworkers:\n  accounts:\n    durable: claude-work\n',
    )
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    const renamed = await tade('accounts', 'rename', 'claude-work', 'work')
    expect(renamed.code).toBe(0)
    expect(renamed.stdout).toContain('is called work now')
    expect(config().accounts.work).toMatchObject({ harness: 'durable' })
    expect(config().accounts['claude-work']).toBeUndefined()
    expect(config().workers.accounts.durable).toBe('work')
    const taken = await tade('accounts', 'rename', 'work', 'side')
    expect(taken.code).not.toBe(0)
    expect(taken.stderr).toContain('already an account called side')
  })

  it('adds an account of another provider as its key, and refuses one that has no plan', async () => {
    writeFileSync(join(home, 'config.yaml'), 'projects: {}\n')
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    const added = await tade('accounts', 'add', 'ds', '--provider', 'deepseek')
    expect(added.code).toBe(0)
    expect(added.stdout).toContain('set its key')
    expect(config().accounts.ds).toMatchObject({ kind: 'api-key', provider: 'deepseek' })
    // Claude's is the one an account is where it says none, so it is not written.
    await tade('accounts', 'add', 'plain', '--provider', 'anthropic', '--api-key')
    expect(config().accounts.plain.provider).toBeUndefined()
    const unknown = await tade('accounts', 'add', 'x', '--provider', 'nowhere')
    expect(unknown.code).not.toBe(0)
    expect(unknown.stderr).toContain('not a provider an account can be of')
    const folder = await tade('accounts', 'add', 'y', '--provider', 'openai', '--folder', '~/.y')
    expect(folder.code).not.toBe(0)
    expect(folder.stderr).toContain('only a Claude plan has a folder')
  })

  it('names a harness’s own sign-in, lists it by that name, and takes it as that sign-in', async () => {
    const repo = mkrepo()
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    const named = await tade('accounts', 'name', 'sentry')
    expect(named.code).toBe(0)
    expect(named.stdout).toContain('own sign-in is called sentry')
    expect(config().workers.default_names).toEqual({ durable: 'sentry' })
    const listed = await tade('accounts', '-c', join(home, 'config.yaml'))
    expect(listed.stdout).toMatch(/▸ sentry\s/)
    expect(listed.stdout).not.toContain('durable')
    // Chosen by it, it is the own sign-in, written as one.
    expect((await tade('accounts', 'use', 'sentry', '--project', 'app')).code).toBe(0)
    expect(config().projects.app.accounts).toEqual({ durable: 'default' })
    // With no account at all, it is said back by its name too.
    const own = await tade('accounts', 'use', '--project', 'app')
    expect(own.stdout).toContain('in app run as sentry;')
    const bad = await tade('accounts', 'name', 'Not A Name')
    expect(bad.code).not.toBe(0)
    expect(bad.stderr).toContain('cannot name a sign-in')
    expect((await tade('accounts', 'name')).stdout).toContain('has no name')
    expect(config().workers.default_names?.['durable']).toBeUndefined()
  })

  it('hands add, use, name and remove to the window holding the home — `tade serve` — which does them and answers', async () => {
    const repo = mkrepo()
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    // A window holds the home and takes what a terminal asked on its beat, as
    // the heart does (`AccountsHere.beat`): before this, every one was refused.
    const window = await Workbench.open({ home })
    const beside = async (...args: string[]) => {
      let exited = false
      const running = tade(...args).then((r) => {
        exited = true
        return r
      })
      while (!exited) {
        await takeAccountRequests(home, window)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return running
    }
    try {
      const added = await beside('accounts', 'add', 'Work')
      expect(added.stderr).toBe('')
      expect(added.code).toBe(0)
      // Its sign-in needs no window, and nobody is at a keyboard here: said as a command.
      expect(added.stdout).toContain('added work: sign it in with `tade accounts sign-in work`')
      expect(config().accounts.work).toMatchObject({ harness: 'durable' })
      // Written down by the window, which numbers the journal, as yours.
      const [line] = await window.events({ types: ['state_change'] })
      expect(line?.detail).toMatchObject({ account: 'work', added: true, by: 'you' })

      const used = await beside('accounts', 'use', 'work', '--project', 'app')
      expect(used.code).toBe(0)
      expect(used.stdout).toContain('in app run as work')
      expect(config().projects.app.accounts).toEqual({ durable: 'work' })

      const named = await beside('accounts', 'name', 'sentry')
      expect(named.stdout).toContain('own sign-in is called sentry')
      // The machine's own answer, said back by the name it now has.
      const own = await beside('accounts', 'use')
      expect(own.stderr).toBe('')
      expect(own.stdout).toContain('run as sentry;')

      // What the window refuses is the terminal's answer, exit and all.
      const twice = await beside('accounts', 'add', 'work')
      expect(twice.code).toBe(1)
      expect(twice.stderr).toContain('there is already an account called work')

      const removed = await beside('accounts', 'remove', 'work')
      expect(removed.code).toBe(0)
      expect(removed.stdout).toBe('work is gone, and signed out')
      expect(config().accounts ?? {}).toEqual({})
    } finally {
      await window.close()
    }
  })

  it('has an account be a folder there is, moves the label to one, and turns the own sign-in off', async () => {
    const repo = mkrepo()
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\n    accounts:\n      durable: mine\nworkers:\n  default_names:\n    durable: mine\n`,
    )
    const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
    const bin = tmp('tade-cli-claude-')
    writeFileSync(
      join(bin, 'claude'),
      '#!/bin/sh\necho "{\\"loggedIn\\":true,\\"email\\":\\"$(basename "$CLAUDE_CONFIG_DIR")@example.com\\"}"\n',
      { mode: 0o755 },
    )
    env.PATH = `${bin}${delimiter}${process.env.PATH}`
    for (const one of ['work', 'mine']) mkdirSync(join(home, `.claude-${one}`))

    const added = await tade('accounts', 'add', 'work', '--folder', '~/.claude-work')
    // The first account: what ran on the own sign-in is written down as running there.
    expect(added.stdout).toContain('stay on your own sign-in')
    expect(added.stdout).toContain('added work, signed in already in ~/.claude-work')
    expect(config().accounts.work.folder).toBe('~/.claude-work')
    const refused = await tade('accounts', 'own', 'off')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('project app: `tade accounts use <account> --project app`')
    const moved = await tade('accounts', 'move-own', '~/.claude-mine')
    expect(moved.stderr).toBe('')
    expect(moved.stdout).toContain('mine is an account now, in ~/.claude-mine')
    expect(config().projects.app.accounts).toEqual({ durable: 'mine' })
    const off = await tade('accounts', 'own', 'off')
    expect(off.stdout).toContain('Your own sign-in is off')
    const listed = await tade('accounts')
    expect(listed.stdout).toMatch(/▸ mine\s+signed in as \.claude-mine@example\.com/)
    expect(listed.stdout).toContain('in ~/.claude-work')
    expect(listed.stdout).not.toContain('own sign-in')
    expect((await tade('accounts', 'sign-in')).stderr).toContain('turned off')

    expect((await tade('accounts', 'folder', 'work')).code).toBe(2)
    expect((await tade('accounts', 'folder', 'work', '--none')).stdout).toContain(
      '~/.claude-work and its sign-in are left as they are',
    )
    await tade('accounts', 'folder', 'work', '~/.claude-work')
    const removed = await tade('accounts', 'remove', 'work', '--agents-to', 'mine')
    expect(removed.stdout).toBe(
      'work is gone from Tade; ~/.claude-work is left as it is, signed in',
    )
    expect(existsSync(join(home, '.claude-work'))).toBe(true)
    expect((await tade('accounts', 'own', 'on')).stdout).toContain('is on')
  }, 120_000)

  it('says which account it does not know, rather than signing in to another', async () => {
    const result = await tade('accounts', 'sign-in', 'nope', '-c', join(home, 'c.yaml'))
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('no account called nope')
  })
})
