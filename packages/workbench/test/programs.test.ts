import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { askWhatIsCurrent, lookAtPrograms, programsNeeded, whereIs } from '../src/programs.ts'

// What Tade runs, read off this machine.
//
// Nothing here reaches the network: what a registry would say is answered by
// a `fetch` that is handed in, and what a program would print is answered by
// an `exec` that is. What is real is the PATH walk and the link-following,
// because that is the part that decides whether a person is told `brew
// upgrade gh` or nothing at all.

const config = ConfigSchema.parse({})
const HOME = '/tmp/tade-programs-test'

const exec = (answers: Record<string, string>) => async (command: string) => ({
  code: answers[command] === undefined ? 127 : 0,
  stdout: answers[command] ?? '',
  stderr: answers[command] === undefined ? `${command}: not found` : '',
})

describe('what the ports say Tade needs', async () => {
  const needs = await programsNeeded(config, HOME)
  const commandOf = (command: string) => needs.find((need) => need.command === command)

  it('asks every driver, harness and forge rather than holding a list', () => {
    // Each of these is declared by something — none of them is written down
    // here — and every one of them must arrive with a reason attached.
    for (const command of ['git', 'node', 'ps', 'lsof', 'tmux', 'pi', 'claude', 'gh']) {
      const need = commandOf(command)
      expect(need, `nothing declared ${command}`).toBeTruthy()
      expect(need?.needed.length ?? 0).toBeGreaterThan(0)
      for (const one of need?.needed ?? []) expect(one.why.length).toBeGreaterThan(5)
    }
  })

  it('says each program once, however many things need it', () => {
    const commands = needs.map((need) => need.command)
    expect(new Set(commands).size).toBe(commands.length)
  })

  it('knows which are for what Tade is actually set up to use', () => {
    // The default config runs pi under the pty driver: tmux is registered and
    // nothing in use needs it, which is a row that says so rather than no row.
    expect(commandOf('pi')?.inUse).toBe(true)
    expect(commandOf('tmux')?.inUse).toBe(false)
    expect(commandOf('git')?.inUse).toBe(true)
    // What status runs to find a lane's ports is Tade's own, and a lane with
    // no ports drawn is all that is lost without it.
    expect(commandOf('lsof')).toMatchObject({ inUse: true, optional: true })
    // And ps, which both that look and the one for agents run: one row, with
    // each look's reason under it.
    expect(commandOf('ps')).toMatchObject({ inUse: true, optional: true })
    expect(commandOf('ps')?.needed).toHaveLength(2)
  })

  it('carries the arguments that make each say its version', () => {
    expect(commandOf('tmux')?.versionArgs).toEqual(['-V'])
    expect(commandOf('git')?.versionArgs).toEqual(['--version'])
  })

  it('asks the links to other machines too, and says mosh is wanted rather than needed', async () => {
    expect(commandOf('ssh')?.inUse).toBe(false)
    expect(commandOf('mosh')).toMatchObject({ optional: true, inUse: false })
    const linked = await programsNeeded(
      ConfigSchema.parse({
        remotes: {
          vps: {
            ssh: 'me@vps',
            device: 'ab12cd34',
            session: 'ab12cd34.0123456789abcdef',
            csrf: '0123456789abcdef',
            host: 'localhost:7654',
          },
        },
      }),
      HOME,
    )
    expect(linked.find((need) => need.command === 'ssh')?.inUse).toBe(true)
    expect(linked.find((need) => need.command === 'mosh')).toMatchObject({
      optional: true,
      inUse: true,
    })
  })

  it('wants Caddy, 2.7 or newer, once a public name is set', async () => {
    // Debian 12's own caddy is 2.6, which refuses the block `tade host caddy`
    // prints: a box that set a name needs to hear that before Caddy does.
    expect(commandOf('caddy')).toMatchObject({ optional: true, inUse: false, oldest: '2.7' })
    const named = await programsNeeded(
      ConfigSchema.parse({ surfaces: { web: { public: 'tade.example.com' } } }),
      HOME,
    )
    expect(named.find((need) => need.command === 'caddy')?.inUse).toBe(true)
  })

  it('follows the config when the driver or harness changes', async () => {
    const onTmux = await programsNeeded(ConfigSchema.parse({ workspace: { driver: 'tmux' } }), HOME)
    expect(onTmux.find((need) => need.command === 'tmux')?.inUse).toBe(true)
    const claude = await programsNeeded(
      ConfigSchema.parse({ workers: { routes: { default: { harness: 'claude-code' } } } }),
      HOME,
    )
    expect(claude.find((need) => need.command === 'claude')?.inUse).toBe(true)
  })
})

describe('finding a program on this machine', () => {
  const bin = mkdtempSync(join(tmpdir(), 'tade-bin-'))

  it('reads a global npm install back as the package it came from', () => {
    const modules = join(bin, 'lib', 'node_modules', '@acme', 'tool')
    mkdirSync(join(modules, 'bin'), { recursive: true })
    writeFileSync(
      join(modules, 'package.json'),
      JSON.stringify({ name: '@acme/tool', version: '1.2.3' }),
    )
    writeFileSync(join(modules, 'bin', 'tool.js'), '#!/usr/bin/env node\n', { mode: 0o755 })
    symlinkSync(join(modules, 'bin', 'tool.js'), join(bin, 'acmetool'))
    const found = whereIs('acmetool', { PATH: bin })
    expect(found?.manager).toBe('npm')
    expect(found?.name).toBe('@acme/tool')
    expect(found?.version).toBe('1.2.3')
  })

  it('tells an npm global under a Homebrew prefix from a formula in the same bin', () => {
    // Homebrew's node keeps its globals under Homebrew's own prefix, so one
    // bin holds a link into lib/node_modules (npm's) beside one into the
    // Cellar (Homebrew's), and only where each points says which is whose.
    const prefix = join(bin, 'opt', 'homebrew')
    const modules = join(prefix, 'lib', 'node_modules', '@opencode', 'cli')
    const cellar = join(prefix, 'Cellar', 'gh', '2.62.0', 'bin')
    for (const dir of [join(modules, 'bin'), cellar, join(prefix, 'bin')]) {
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(
      join(modules, 'package.json'),
      JSON.stringify({ name: '@opencode/cli', version: '2.4.1' }),
    )
    writeFileSync(join(modules, 'bin', 'opencode.exe'), '#!/bin/sh\n', { mode: 0o755 })
    writeFileSync(join(cellar, 'gh'), '#!/bin/sh\n', { mode: 0o755 })
    symlinkSync(
      '../lib/node_modules/@opencode/cli/bin/opencode.exe',
      join(prefix, 'bin', 'opencode'),
    )
    symlinkSync('../Cellar/gh/2.62.0/bin/gh', join(prefix, 'bin', 'gh'))
    const env = { PATH: join(prefix, 'bin') }

    const opencode = whereIs('opencode', env)
    expect(opencode).toMatchObject({ manager: 'npm', name: '@opencode/cli', version: '2.4.1' })
    const gh = whereIs('gh', env)
    expect(gh).toMatchObject({ manager: 'homebrew', name: 'gh', brew: 'formula' })
  })

  it('answers with nothing at all when nothing on PATH answers to it', () => {
    expect(whereIs('no-such-program-anywhere', { PATH: bin })).toBeNull()
  })

  it('reads what ships with Tade where it is, rather than off PATH', () => {
    // pi is not on anybody's PATH: Tade runs the copy in its own
    // node_modules, which is the one to read a version from and the one that
    // moves when Tade does.
    const inside = join(bin, 'node_modules', 'agent')
    mkdirSync(inside, { recursive: true })
    writeFileSync(join(inside, 'package.json'), JSON.stringify({ name: 'agent', version: '0.8.0' }))
    writeFileSync(join(inside, 'cli.js'), '#!/usr/bin/env node\n', { mode: 0o755 })
    const found = whereIs(
      'agent',
      { PATH: '/nowhere' },
      { at: join(inside, 'cli.js'), within: bin },
    )
    expect(found?.manager).toBe('tade')
    expect(found?.version).toBe('0.8.0')
  })

  it('says nothing where the path it was given is not there', () => {
    expect(whereIs('agent', { PATH: bin }, { at: join(bin, 'gone.js') })).toBeNull()
  })
})

describe('looking at what is here', () => {
  const need = {
    command: 'git',
    title: 'git',
    versionArgs: ['--version'],
    optional: false,
    needed: [{ what: 'Tade', why: 'reading a project', inUse: true }],
    inUse: true,
  }

  it('reads the version the program prints, wherever it prints it', async () => {
    const [look] = await lookAtPrograms([need], {
      env: { PATH: '/usr/bin' },
      exec: exec({ git: 'git version 2.39.5 (Apple Git-154)' }),
    })
    expect(look?.version).toBe('2.39.5')
    expect(look?.install?.where).toContain('git')
  })

  it('says it is not installed rather than that it is out of date', async () => {
    const [look] = await lookAtPrograms([{ ...need, command: 'no-such-program-anywhere' }], {
      env: { PATH: '/nowhere' },
      exec: exec({}),
    })
    expect(look?.install).toBeNull()
    expect(look?.version).toBeNull()
    expect(look?.behind).toBe(false)
    expect(look?.update).toHaveProperty('cannot')
  })

  it('knows nothing about what is current until somebody asks', async () => {
    const [look] = await lookAtPrograms([need], {
      env: { PATH: '/usr/bin' },
      exec: exec({ git: 'git version 2.39.5' }),
    })
    expect(look?.latest).toBeNull()
    expect(look?.cannotTell).toContain('nobody has been asked')
  })

  it('calls one older than its floor too old, with the line that brings it up to date', async () => {
    // A Homebrew tmux, as Homebrew lays one out: the link on PATH points into
    // the Cellar, which is what says who moves it forward.
    const root = mkdtempSync(join(tmpdir(), 'tade-floor-'))
    const cellar = join(root, 'Cellar', 'tmux', '3.1c', 'bin')
    mkdirSync(cellar, { recursive: true })
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(cellar, 'tmux'), '#!/bin/sh\n', { mode: 0o755 })
    symlinkSync(join(cellar, 'tmux'), join(root, 'bin', 'tmux'))
    const tmux = { ...need, command: 'tmux', title: 'tmux', versionArgs: ['-V'], oldest: '3.2' }
    const env = { PATH: join(root, 'bin') }

    const [old] = await lookAtPrograms([tmux], { env, exec: exec({ tmux: 'tmux 3.1c' }) })
    expect(old).toMatchObject({ version: '3.1', tooOld: true })
    expect(old?.update).toEqual({ command: 'brew upgrade tmux' })

    const [fine] = await lookAtPrograms([tmux], { env, exec: exec({ tmux: 'tmux 3.4' }) })
    expect(fine?.tooOld).toBe(false)
    // One that names no version is one nobody can call too old.
    const [master] = await lookAtPrograms([tmux], { env, exec: exec({ tmux: 'tmux master' }) })
    expect(master?.tooOld).toBe(false)
  })

  describe('a Node new enough and built without TypeScript', () => {
    // ipax-1's: Ubuntu's nodejs 22.22.1+dfsg, above every floor, with
    // `process.features.typescript` false, ticked by `tade setup --check`.
    const node = {
      ...need,
      command: 'node',
      title: 'Node',
      at: process.execPath,
      can: {
        args: ['-p', 'process.features.typescript'],
        cannot: ['false', 'undefined'],
        without: 'TypeScript',
      },
    }
    const answering =
      (typescript: string, code = 0) =>
      async (_: string, args: readonly string[]) => ({
        code: args[0] === '-p' ? code : 0,
        stdout: args[0] === '-p' ? `${typescript}\n` : 'v22.22.1\n',
        stderr: '',
      })

    it('says what it is built without, where it answers as one without it does', async () => {
      const [debian] = await lookAtPrograms([node], { exec: answering('false') })
      expect(debian).toMatchObject({ version: '22.22.1', tooOld: false, lacks: 'TypeScript' })
      const [older] = await lookAtPrograms([node], { exec: answering('undefined') })
      expect(older?.lacks).toBe('TypeScript')
      for (const able of ['strip', 'transform']) {
        const [fine] = await lookAtPrograms([node], { exec: answering(able) })
        expect(fine).not.toHaveProperty('lacks')
      }
      // One that could not be asked has said nothing either way.
      const [failed] = await lookAtPrograms([node], { exec: answering('', 1) })
      expect(failed).not.toHaveProperty('lacks')
    })

    it('offers where to get one that can, never the same package moved forward', async () => {
      // apt's next nodejs is built the same way, so what Settings › Updates
      // and `tade update` show under the row is what `tade setup --check`
      // says: the declaration's own word, not this copy's manager's line.
      const instead = 'nodejs.org, or a version manager: mise, nvm, volta'
      const declared = { ...node, install: { instead } }
      const [debian] = await lookAtPrograms([declared], { exec: answering('false') })
      expect(debian?.update).toEqual({ cannot: instead })
      const [old] = await lookAtPrograms([{ ...declared, oldest: '99.0' }], {
        exec: answering('false'),
      })
      expect(old).toMatchObject({ tooOld: true, update: { cannot: instead } })
      const [fine] = await lookAtPrograms([declared], { exec: answering('strip') })
      expect(fine?.update).not.toEqual({ cannot: instead })
    })

    it('reads the Node running this as able, as Tade’s own declaration asks it', async () => {
      // This suite is .ts run by Node itself, so the real answer here is yes.
      const declared = (await programsNeeded(config, HOME)).find((one) => one.command === 'node')
      expect(declared?.can?.cannot).toEqual(['false', 'undefined'])
      const [here] = await lookAtPrograms(declared ? [declared] : [])
      expect(here?.install).not.toBeNull()
      expect(here).not.toHaveProperty('lacks')
    })
  })
})

describe('asking what is current', () => {
  const look = {
    need: {
      command: 'claude',
      title: 'Claude Code',
      versionArgs: ['--version'],
      optional: false,
      needed: [{ what: 'claude-code', why: 'being the agent', inUse: true }],
      inUse: true,
    },
    install: {
      manager: 'npm' as const,
      name: '@anthropic-ai/claude-code',
      where: '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      said: 'a global npm package',
    },
    version: '2.0.5',
    latest: null,
    cannotTell: 'nobody has been asked what is current',
    update: { command: 'npm install --global @anthropic-ai/claude-code@latest' },
    behind: false,
  }

  const answering = (version: string) =>
    (async () =>
      new Response(JSON.stringify({ version }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch

  it('asks the registry the package came from, and says how far behind', async () => {
    const [asked] = await askWhatIsCurrent([look], { fetch: answering('2.1.0') })
    expect(asked?.latest).toBe('2.1.0')
    expect(asked?.behind).toBe(true)
    expect(asked?.cannotTell).toBeNull()
  })

  it('is not behind when it is the newest there is', async () => {
    const [asked] = await askWhatIsCurrent([look], { fetch: answering('2.0.5') })
    expect(asked?.behind).toBe(false)
  })

  it('says it cannot tell, rather than guessing, when nobody answers', async () => {
    const [asked] = await askWhatIsCurrent([look], {
      fetch: (async () => {
        throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org')
      }) as unknown as typeof fetch,
    })
    expect(asked?.latest).toBeNull()
    expect(asked?.behind).toBe(false)
    expect(asked?.cannotTell).toContain('could not be reached')
  })

  it('says it cannot tell for something no manager claims', async () => {
    const [asked] = await askWhatIsCurrent(
      [
        {
          ...look,
          install: {
            manager: 'path',
            name: 'tmux',
            where: '/home/x/bin/tmux',
            said: 'a binary on PATH',
          },
        },
      ],
      {
        fetch: (() => {
          throw new Error('nothing should be asked')
        }) as unknown as typeof fetch,
      },
    )
    expect(asked?.latest).toBeNull()
    expect(asked?.cannotTell).toContain('a binary on PATH')
  })

  it('leaves what is not installed alone', async () => {
    const [asked] = await askWhatIsCurrent([{ ...look, install: null }], {
      fetch: (() => {
        throw new Error('nothing should be asked')
      }) as unknown as typeof fetch,
    })
    expect(asked?.latest).toBeNull()
  })
})
