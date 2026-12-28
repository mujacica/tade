import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { githubReplay, type ReplayOptions } from '../../../test/fixtures/forge/github.ts'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { asTheApp, coAuthor } from '../src/server-github.ts'

// A boxed agent's checkout on a Tade Server, made as the GitHub App's where the
// App pushes (design §8.3): its bot the author, the person a co-author. Real
// git for the project's remote; a GitHub that answers from its own shapes.

const globally = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: unknown) => {
    throw new Error(`the server's GitHub tests reached the network: ${String(input)}`)
  }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = globally
})

const run = promisify(execFile)
const pair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
})

// Who asked, as people.yaml keeps them; and the server machine's own git
// identity, which is whoever set it up and must never stand in for them.
const ASKER = { name: "Ann O'Neil", email: 'ann@example.com', owner: false }
const CHECKOUT = { name: 'Server Admin', email: 'ops@example.com' }

function setUp(options: ReplayOptions & { permissions?: Record<string, 'read' | 'write'> } = {}) {
  const project = mkrepo()
  project.commit('a first commit')
  project.git('remote', 'add', 'origin', 'git@github.com:acme/api.git')
  const replay = githubReplay({
    signedOut: true,
    app: {
      id: '4242',
      publicKey: pair.publicKey,
      installations: [{ id: 7, account: 'acme', repositories: ['acme/api'] }],
      slug: 'tade-next',
      account: 991,
      permissions: options.permissions ?? { contents: 'write', pull_requests: 'write' },
    },
    ...options,
  })
  const exec = async (command: string, args: readonly string[], opts: { cwd?: string } = {}) => {
    if (command !== 'git') return replay.exec(command, args)
    try {
      const { stdout } = await run(command, [...args], opts.cwd ? { cwd: opts.cwd } : {})
      return { code: 0, stdout, stderr: '' }
    } catch (err) {
      const said = err as { code?: number; stdout?: string; stderr?: string }
      return { code: said.code ?? 1, stdout: said.stdout ?? '', stderr: said.stderr ?? '' }
    }
  }
  const repo = {
    from: project.root,
    branch: 'tade/fix-refunds',
    base: project.head(),
    author: CHECKOUT,
  }
  const config = {
    ...UNSET,
    extensions: {
      intake: {
        github_app_id: '4242',
        github_app_key: pair.privateKey,
        github_app_slug: 'tade-next',
      },
    },
  }
  return { repo, config, exec, replay }
}

/** A config that says nothing about attribution. */
const UNSET = { agents: { no_attribution: false }, projects: {}, groups: {} }

describe('a boxed agent’s checkout where the server’s GitHub App pushes', () => {
  it('is by the App’s bot, with the person as co-author and the task as trailers', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: ASKER,
      exec,
      fetch: replay.fetch,
    })
    expect(made.warning).toBeNull()
    expect(made.repo.author).toEqual({
      name: 'tade-next[bot]',
      email: '991+tade-next[bot]@users.noreply.github.com',
    })
    expect(made.repo.trailers).toEqual([
      "Co-authored-by: Ann O'Neil <ann@example.com>",
      'Tade-Task: api/fix-refunds',
    ])
    expect(made.repo.branch).toBe('tade/fix-refunds')
  })

  it('names who asked and nothing of Tade where its name is kept out', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp({ ...repo, branch: 'fix-refunds' }, 'api/fix-refunds', {
      config: { ...config, agents: { no_attribution: true } },
      env: {},
      asker: ASKER,
      origin: 'https://next.tade.example',
      exec,
      fetch: replay.fetch,
    })
    expect(made.repo.trailers).toEqual(["Co-authored-by: Ann O'Neil <ann@example.com>"])
  })

  it('names the task’s page on the server’s desk as Tade-Session:, with Tade-Task: still the last', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: ASKER,
      origin: 'https://next.tade.example',
      exec,
      fetch: replay.fetch,
    })
    expect(made.repo.trailers).toEqual([
      "Co-authored-by: Ann O'Neil <ann@example.com>",
      'Tade-Session: https://next.tade.example/desk/tasks/api/fix-refunds',
      'Tade-Task: api/fix-refunds',
    ])
  })

  it('names no session where the desk is only on loopback, which nobody reading the commit can open', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: ASKER,
      origin: 'http://127.0.0.1:7443',
      exec,
      fetch: replay.fetch,
    })
    expect(made.repo.trailers).toEqual([
      "Co-authored-by: Ann O'Neil <ann@example.com>",
      'Tade-Task: api/fix-refunds',
    ])
  })

  it('is the person’s, as before, where the App may not change the code', async () => {
    const { repo, config, exec, replay } = setUp({ permissions: { pull_requests: 'write' } })
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: ASKER,
      exec,
      fetch: replay.fetch,
    })
    expect(made).toEqual({ repo, warning: null })
  })

  it('is the person’s where no App is connected, and asks nobody', async () => {
    const { repo, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config: { ...UNSET, extensions: {} },
      env: {},
      asker: ASKER,
      exec,
    })
    expect(made).toEqual({ repo, warning: null })
    expect(replay.calls).toEqual([])
  })

  it('is the person’s where somebody is signed in here: they push as themselves', async () => {
    const { repo, config, exec, replay } = setUp({ signedOut: false })
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: ASKER,
      exec,
      fetch: replay.fetch,
    })
    expect(made).toEqual({ repo, warning: null })
  })

  it('names the person who asked as co-author, never the checkout’s git identity', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: { name: 'Bo Diaz', email: 'bo@example.com', owner: false },
      exec,
      fetch: replay.fetch,
    })
    expect(made.repo.trailers).toEqual([
      'Co-authored-by: Bo Diaz <bo@example.com>',
      'Tade-Task: api/fix-refunds',
    ])
    expect(made.repo.trailers?.join('\n')).not.toContain(CHECKOUT.email)
  })

  it('names nobody, and says so, for somebody people.yaml keeps no address for', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
      asker: { name: 'Bo Diaz', owner: false },
      exec,
      fetch: replay.fetch,
    })
    expect(made.repo.trailers).toEqual(['Tade-Task: api/fix-refunds'])
    expect(made.warning).toBe(
      "api/fix-refunds's commits name no co-author: people.yaml keeps no address for whoever asked",
    )
  })
})

describe('whom a boxed commit names as co-author', () => {
  it('is the asker by the address people.yaml keeps, by that address where it keeps no name', () => {
    expect(coAuthor({ name: 'Bo Diaz', email: 'bo@example.com', owner: true }, CHECKOUT)).toEqual({
      name: 'Bo Diaz',
      email: 'bo@example.com',
    })
    expect(coAuthor({ email: 'bo@example.com', owner: false }, CHECKOUT)).toEqual({
      name: 'bo@example.com',
      email: 'bo@example.com',
    })
  })

  it('is the checkout’s identity for the owner alone, whose machine it is', () => {
    expect(coAuthor({ owner: true }, CHECKOUT)).toEqual(CHECKOUT)
    expect(coAuthor({ owner: true }, undefined)).toBeNull()
    expect(coAuthor({ name: 'Bo Diaz', owner: false }, CHECKOUT)).toBeNull()
  })
})
