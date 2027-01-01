import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import type { ProgramLook } from '@tade/workbench/programs'
import { afterAll, describe, expect, it } from 'vitest'
import { askWhatIsCurrent, lookAtTade, programsNeeded } from '../src/programs.ts'

// Asking the world what is current — the half of Updates that reaches the
// network, and the half nothing had run.
//
// `programs.test.ts` holds the npm path: what is behind, what is not, and what
// happens where nobody answers. What is here is everything else that can come
// back — a registry that answers with a number rather than a package, a
// Homebrew that will not say, a cask's version with a build stuck on the end —
// because each of those was a `cannotTell` nobody had ever seen, and the rule
// they all keep is the one worth a test: **nothing is invented**. Where
// somebody cannot be asked, or answers in a shape Tade does not know, the
// answer is that Tade cannot tell — never a version guessed out of half a
// string, which on this page looks exactly like a real one.
//
// Everything reaches the world through a seam the caller passes in, so nothing
// here opens a socket.

const look = (over: Partial<ProgramLook> = {}): ProgramLook =>
  ({
    need: {
      command: 'claude',
      title: 'Claude Code',
      versionArgs: ['--version'],
      optional: false,
      needed: [{ what: 'claude-code', why: 'being the agent', inUse: true }],
      inUse: true,
    },
    install: {
      manager: 'npm',
      name: '@anthropic-ai/claude-code',
      where: '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      said: 'a global npm package',
    },
    version: '2.0.5',
    latest: null,
    cannotTell: 'nobody has been asked what is current',
    update: { command: 'npm install --global @anthropic-ai/claude-code@latest' },
    behind: false,
    ...over,
  }) as ProgramLook

/** A registry that answers with this body and status. */
const registry = (status: number, body: unknown) =>
  (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch

/** A `brew` that prints this and exits with that, recording what it was asked. */
function brew(stdout: string, code = 0, stderr = '') {
  const asked: string[][] = []
  return {
    asked,
    exec: async (_command: string, args: string[]) => {
      asked.push(args)
      return { code, stdout, stderr }
    },
  }
}

const homebrew = (name: string, kind?: 'formula' | 'cask'): Partial<ProgramLook> => ({
  install: {
    manager: 'homebrew',
    name,
    where: `/opt/homebrew/bin/${name}`,
    said: `a Homebrew ${kind ?? 'package'}`,
    ...(kind ? { brew: kind } : {}),
  } as ProgramLook['install'],
})

describe('what a registry says', () => {
  it('says which registry refused, and what it said, rather than a bare failure', async () => {
    const [asked] = await askWhatIsCurrent([look()], {
      fetch: registry(404, { error: 'Not found' }),
      npmRegistry: 'https://registry.example.com',
    })
    expect(asked?.latest).toBeNull()
    expect(asked?.cannotTell).toBe(
      'https://registry.example.com answered 404 for @anthropic-ai/claude-code',
    )
  })

  it('says nothing was said, where the answer holds no version', async () => {
    const [asked] = await askWhatIsCurrent([look()], { fetch: registry(200, { dist: {} }) })
    expect(asked?.latest).toBeNull()
    expect(asked?.cannotTell).toContain('said nothing about @anthropic-ai/claude-code')
  })

  it('treats a version that is not a string as nothing said', async () => {
    // A number is what a registry answers when it is not the registry: a proxy
    // or a login page. Read as a version it would draw as `2` and look true.
    const [asked] = await askWhatIsCurrent([look()], { fetch: registry(200, { version: 2 }) })
    expect(asked?.latest).toBeNull()
    expect(asked?.cannotTell).toContain('said nothing')
  })

  it('asks a scoped package under the name it is published as', async () => {
    let url = ''
    await askWhatIsCurrent([look()], {
      fetch: (async (at: string) => {
        url = at
        return new Response(JSON.stringify({ version: '9.9.9' }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    // The slash in `@scope/name` is a path separator to every HTTP client
    // there is, so it has to be escaped or the registry is asked about `latest`
    // inside a package that does not exist.
    expect(url).toBe('https://registry.npmjs.org/@anthropic-ai%2Fclaude-code/latest')
  })

  it('does not care whether the registry it was given ended in a slash', async () => {
    let url = ''
    await askWhatIsCurrent([look()], {
      npmRegistry: 'https://registry.example.com///',
      fetch: (async (at: string) => {
        url = at
        return new Response(JSON.stringify({ version: '1' }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(url).toBe('https://registry.example.com/@anthropic-ai%2Fclaude-code/latest')
  })
})

describe('what Homebrew says', () => {
  it("reads a formula's stable version", async () => {
    const said = brew(JSON.stringify({ formulae: [{ versions: { stable: '3.4.0' } }], casks: [] }))
    const [asked] = await askWhatIsCurrent([look({ version: '3.3.0', ...homebrew('tmux') })], {
      exec: said.exec as never,
    })
    expect(asked?.latest).toBe('3.4.0')
    expect(asked?.behind).toBe(true)
  })

  it("reads a cask's version, without the build it was cut from", async () => {
    // `2.1.236,c38127e2…` is the version and then the build. Compared whole it
    // is never equal to anything, so an up-to-date cask reads as behind for ever.
    const said = brew(JSON.stringify({ casks: [{ version: '2.1.236,c38127e2f0' }] }))
    const [asked] = await askWhatIsCurrent(
      [look({ version: '2.1.236', ...homebrew('claude', 'cask') })],
      { exec: said.exec as never },
    )
    expect(asked?.latest).toBe('2.1.236')
    expect(asked?.behind).toBe(false)
  })

  it('says which namespace it means, because two of them hold the same name', async () => {
    // The cask `claude` is the desktop app and the formula `claude-code` is
    // the agent; brew answers about whichever it finds first.
    const cask = brew(JSON.stringify({ casks: [{ version: '1.0' }] }))
    await askWhatIsCurrent([look(homebrew('claude', 'cask'))], { exec: cask.exec as never })
    expect(cask.asked[0]).toEqual(['info', '--json=v2', '--cask', 'claude'])

    const formula = brew(JSON.stringify({ formulae: [{ versions: { stable: '1.0' } }] }))
    await askWhatIsCurrent([look(homebrew('tmux', 'formula'))], { exec: formula.exec as never })
    expect(formula.asked[0]).toEqual(['info', '--json=v2', '--formula', 'tmux'])

    const either = brew(JSON.stringify({ formulae: [{ versions: { stable: '1.0' } }] }))
    await askWhatIsCurrent([look(homebrew('gh'))], { exec: either.exec as never })
    expect(either.asked[0]).toEqual(['info', '--json=v2', 'gh'])
  })

  it("carries brew's own first line when it will not say", async () => {
    const said = brew('', 1, 'Error: No available formula with the name "nope"\nSearching...')
    const [asked] = await askWhatIsCurrent([look(homebrew('nope'))], { exec: said.exec as never })
    expect(asked?.latest).toBeNull()
    // The first line, because the rest is brew searching for what you meant.
    expect(asked?.cannotTell).toBe(
      'brew would not say what is current: Error: No available formula with the name "nope"',
    )
  })

  it('says it cannot tell where brew answers in a shape it does not know', async () => {
    const unknown = brew('{"formulae":[],"casks":[]}')
    const [asked] = await askWhatIsCurrent([look(homebrew('tmux'))], {
      exec: unknown.exec as never,
    })
    expect(asked?.cannotTell).toContain('did not say a version')

    const garbage = brew('not json at all')
    const [second] = await askWhatIsCurrent([look(homebrew('tmux'))], {
      exec: garbage.exec as never,
    })
    expect(second?.cannotTell).toContain('a shape Tade does not recognise')
  })
})

describe('a newer version that announces a change Tade could not live with', () => {
  // Claude Code's own: `claude -p` in bare mode by default (`bare.ts`).
  const LOG = 'https://example.com/CHANGELOG.md'
  const wary = () => {
    const one = look({ version: '2.1.326' })
    one.need.breaks = {
      log: LOG,
      words: [['--bare', 'bare mode'], ['default']],
      what: 'running bare',
    }
    return one
  }
  /** A registry whose newest is this, and a changelog that answers with that. */
  const world = (latest: string, log: string, status = 200) =>
    (async (at: string) =>
      at === LOG
        ? new Response(log, { status })
        : new Response(JSON.stringify({ version: latest }), {
            status: 200,
          })) as unknown as typeof fetch
  const log = (line: string) =>
    ['# Changelog', '## 2.2.1', '- A', '## 2.2.0', line, '## 2.1.326', '- B'].join('\n')
  const cautionOf = async (fetch: typeof globalThis.fetch, one = wary()) =>
    (await askWhatIsCurrent([one], { fetch }))[0]?.caution

  it('is said with the version that brings it and the one here now', async () => {
    const said = await cautionOf(world('2.2.1', log('- `-p` now defaults to `--bare`')))
    expect(said).toContain('Claude Code 2.2.0 may bring running bare')
    expect(said).toContain('2.1.326, here now, is the version to keep')
    expect(said).toContain(LOG)
  })

  it('is nothing where no line between the two is it', async () => {
    // A real line of 2.1.334's: a bare git repository is another thing.
    const git = "- Fixed `--worktree` in bare repositories whose default branch isn't `main`"
    expect(await cautionOf(world('2.2.1', log(git)))).toBeUndefined()
    // Beyond the newest on offer, or in the one already here.
    const bare = '- Bare mode is the default'
    expect(await cautionOf(world('2.1.400', log(bare)))).toBeUndefined()
    const here = ['## 2.2.0', '- A', '## 2.1.326', bare].join('\n')
    expect(await cautionOf(world('2.2.0', here))).toBeUndefined()
  })

  it('says it could not look rather than that there is nothing', async () => {
    expect(await cautionOf(world('2.2.1', '', 404))).toContain('it answered 404')
    expect(await cautionOf(world('2.2.1', '## 2.2.1\n- A'))).toContain(
      'does not go back to 2.1.326',
    )
    const gone = (async (at: string) => {
      if (at === LOG) throw new Error('no network')
      return new Response(JSON.stringify({ version: '2.2.1' }), { status: 200 })
    }) as unknown as typeof fetch
    expect(await cautionOf(gone)).toContain('no network')
  })

  it('is not looked for where nothing is behind, or nothing declares one', async () => {
    expect(await cautionOf(world('2.1.326', '', 404))).toBeUndefined()
    expect(
      await cautionOf(world('9.9.9', '', 404), look({ need: { ...look().need } })),
    ).toBeUndefined()
  })

  it('is declared by Claude Code itself', async () => {
    const needs = await programsNeeded(
      ConfigSchema.parse({}),
      mkdtempSync(join(tmpdir(), 'tade-needs-')),
    )
    expect(needs.find((one) => one.command === 'claude')?.breaks?.what).toContain('bare mode')
  })
})

describe('Tade run with npx', () => {
  // Under npx the running Tade is a cache entry, and what PATH calls `tade`
  // is the cache's own `.bin` while it runs, somebody's other install, or
  // nothing — so the answer is read off where this Tade is, never PATH.
  const cache = mkdtempSync(join(tmpdir(), 'tade-npx-'))
  const root = join(cache, '_npx', '3f2a9c1d0e8b7a65', 'node_modules', 'tade-sh')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'tade-sh', version: '0.4.2' }))
  afterAll(() => rmSync(cache, { recursive: true, force: true }))

  it('says it was run with npx, and gives no command to type in a terminal', async () => {
    const look = await lookAtTade({ root, env: { PATH: '' } })
    expect(look.from).toBe('install')
    expect(look.install).toMatchObject({ manager: 'npx', name: 'tade-sh' })
    expect(look.cannotTell).toBe('nobody has been asked what is current')
    expect(look.update).toEqual({
      cannot:
        'you ran it with npx: `npx tade-sh@latest` runs the newest, or install it with `npm install --global tade-sh`',
    })
  })

  it('asks npm what is current, like any other package', async () => {
    const look = await lookAtTade({
      root,
      env: { PATH: '' },
      ask: true,
      fetch: registry(200, { version: '0.5.0' }),
    })
    expect(look.newer).toBe('0.5.0 is out')
  })
})

it('is updated with the app it came in, whatever else is called tade here', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'tade-bundled-'))
  const root = join(folder, 'tade')
  mkdirSync(root)
  writeFileSync(join(folder, 'bundle.json'), '{}')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'tade-sh', version: '0.4.2' }))
  const look = await lookAtTade({ root, ask: true, fetch: registry(200, { version: '9.0.0' }) })
  expect(look).toMatchObject({ version: '0.4.2', install: null, newer: null })
  expect(look.update).toEqual({ cannot: 'it is updated with the app it came in' })
  rmSync(folder, { recursive: true, force: true })
})
