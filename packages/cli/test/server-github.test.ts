import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { githubReplay, type ReplayOptions } from '../../../test/fixtures/forge/github.ts'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { asTheApp } from '../src/server-github.ts'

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

const PERSON = { name: "Ann O'Neil", email: 'ann@example.com' }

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
    author: PERSON,
  }
  const config = {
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

describe('a boxed agent’s checkout where the server’s GitHub App pushes', () => {
  it('is by the App’s bot, with the person as co-author and the task as trailers', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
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

  it('names the task’s page on the server’s desk as Tade-Session:, with Tade-Task: still the last', async () => {
    const { repo, config, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config,
      env: {},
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
      exec,
      fetch: replay.fetch,
    })
    expect(made).toEqual({ repo, warning: null })
  })

  it('is the person’s where no App is connected, and asks nobody', async () => {
    const { repo, exec, replay } = setUp()
    const made = await asTheApp(repo, 'api/fix-refunds', {
      config: { extensions: {} },
      env: {},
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
      exec,
      fetch: replay.fetch,
    })
    expect(made).toEqual({ repo, warning: null })
  })
})
