import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../../test/fixtures/forge/github.ts'
import { gitEnv, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { pushEnv } from '../src/push.ts'
import { NOW, project } from './repo.ts'

// A Tade Server's agents hold no key, and nobody is signed in on it, so its
// GitHub App pushes their branches and opens their reviews (design §8.3):
// from the project's own repository, the task's branch only, never forced,
// with no hook run and the token nowhere but the push's own environment.
//
// GitHub is the replay; `github.com/acme/api` is rewritten by git's own
// `insteadOf` to the bare repository next door, so the push is a real one.

const pair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
})

const run = promisify(execFile)

interface Ran {
  args: readonly string[]
  env: Readonly<Record<string, string>> | undefined
}

/** The server's own project: a repository whose `origin` is GitHub, with a task's branch brought back. */
function server() {
  const { repo } = project()
  repo.git('config', `url.${repo.remote}.insteadOf`, 'https://github.com/acme/api.git')
  repo.git('checkout', '-q', '-b', 'tade/fix-refunds')
  const sha = repo.commit('Refunds wait for the ledger', { 'refunds.ts': 'await ledger\n' })
  repo.git('checkout', '-q', 'main')
  // A person's own check of their own push, which the App's push never runs.
  const marker = join(tmp('tade-hook-'), 'ran')
  writeFileSync(
    join(repo.root, '.git', 'hooks', 'pre-push'),
    `#!/bin/sh\ntouch ${marker}\nexit 1\n`,
    {
      mode: 0o755,
    },
  )
  return { repo, sha: repo.git('rev-parse', 'tade/fix-refunds').trim() || sha, marker }
}

function load(root: string, permissions: Record<string, 'read' | 'write'>) {
  const replay = githubReplay({
    signedOut: true,
    clock: () => NOW,
    app: {
      id: '4242',
      publicKey: pair.publicKey,
      installations: [{ id: 7, account: 'acme', repositories: ['acme/api'] }],
      permissions,
      slug: 'tade-next',
      account: 991,
    },
  })
  const ran: Ran[] = []
  const host = ExtensionHost.load({
    builtin: [reviewExtension],
    config: {
      extensions: {
        review: {},
        intake: {
          github_app_id: '4242',
          github_app_key: pair.privateKey,
          github_app_slug: 'tade-next',
        },
      },
      projects: { api: { root } },
    },
    home: tmp('tade-app-push-home-'),
    env: { PATH: '/usr/bin:/bin' },
    fetch: replay.fetch,
    exec: async (command, args, options) => {
      if (command === 'gh') return replay.exec(command, args)
      ran.push({ args, env: options?.env as Record<string, string> | undefined })
      try {
        const got = await run(command, [...args], {
          env: { ...(gitEnv() as Record<string, string>), ...(options?.env ?? {}) },
        })
        return { code: 0, stdout: got.stdout, stderr: got.stderr }
      } catch (err) {
        const failed = err as { code?: number; stdout?: string; stderr?: string }
        return { code: failed.code ?? 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' }
      }
    },
    now: () => NOW,
  })
  return { host, replay, ran }
}

/** A boxed agent's tool call: its cwd is its box's checkout, which the push never touches. */
const agent = {
  caller: { kind: 'agent' as const, task: 'api/fix-refunds', project: 'api', cwd: '/nowhere/box' },
}

beforeEach(() => forget())

describe('a review opened by the App', () => {
  it('pushes the task’s branch from the project, runs no hook, and opens the review as the App', async () => {
    const { repo, sha, marker } = server()
    const { host, replay, ran } = load(repo.root, {
      contents: 'write',
      pull_requests: 'write',
    })
    const brought: string[] = []
    const tade = { bringBack: async (task: string) => void brought.push(task) }
    const opened = await (await host).call(
      'review_open',
      {},
      {
        ...agent,
        tade: tade as unknown as ExtensionWorkbench,
      },
    )
    expect(opened.text).toMatch(/Opened PR #999/)
    // Its work came out of its box before anything was pushed.
    expect(brought).toEqual(['api/fix-refunds'])
    const remote = repo.remote ?? ''
    const on = await run('git', ['-C', remote, 'rev-parse', 'refs/heads/tade/fix-refunds'])
    expect(on.stdout.trim()).toBe(sha)
    expect(existsSync(marker)).toBe(false)
    // The review is the App's, and says whose work it is.
    const pulls = replay.calls.flatMap((call, at) =>
      call.startsWith('POST') && call.endsWith('/pulls') ? [replay.as[at]] : [],
    )
    expect(pulls).toEqual(['installation 7'])
    // The token went to git in its environment, never on its command line.
    const push = ran.find((one) => one.args.includes('push'))
    expect(push?.args.join(' ')).not.toContain('ghs_installation7')
    expect(push?.args).toContain('refs/heads/tade/fix-refunds:refs/heads/tade/fix-refunds')
    expect(push?.args).not.toContain('--force')
    expect(push?.env).toEqual(
      pushEnv('https://github.com/acme/api.git', {
        user: 'x-access-token',
        secret: 'ghs_installation7',
      }),
    )
  })

  it('pushes again after a fix, and refuses to push over what somebody else put there', async () => {
    const { repo } = server()
    const { host } = load(repo.root, { contents: 'write', pull_requests: 'write' })
    const loaded = await host
    await loaded.call('review_push', {}, agent)
    repo.git('checkout', '-q', 'tade/fix-refunds')
    const next = repo.commit('Answer the comment', { 'refunds.ts': 'await ledger()\n' })
    expect((await loaded.call('review_push', {}, agent)).text).toContain(next.slice(0, 7))
    // Somebody pushed over it on the forge; the App's push is refused, not forced.
    repo.git('reset', '-q', '--hard', 'main')
    repo.commit('Another way', { 'other.ts': 'x\n' })
    await expect(loaded.call('review_push', {}, agent)).rejects.toThrow(/was not pushed over them/)
  })

  it('pushes nothing where its work could not be brought out of its box, and says why', async () => {
    // The repository's branch is then what it was before — main's commit, for
    // an agent that moved its branch onto a review's — and pushing it as the
    // task's work is how a review came to hold main.
    const { repo } = server()
    const { host, ran } = load(repo.root, { contents: 'write', pull_requests: 'write' })
    const why =
      "api/fix-refunds's work in its box was not brought back to the repository: rejected (non-fast-forward)"
    const tade = { bringBack: async () => why } as unknown as ExtensionWorkbench
    await expect((await host).call('review_push', {}, { ...agent, tade })).rejects.toThrow(
      `${why}. So tade/fix-refunds was not pushed`,
    )
    expect(ran.some((one) => one.args.includes('push'))).toBe(false)
  })

  it('pushes nothing where its installation may not change the code, and says whose push it is', async () => {
    const { repo } = server()
    const { host, ran } = load(repo.root, { pull_requests: 'write' })
    await expect((await host).call('review_push', {}, agent)).rejects.toThrow(
      /push tade\/fix-refunds yourself/,
    )
    expect(ran.some((one) => one.args.includes('push'))).toBe(false)
  })

  it('is refused with its own credential, and never asks the askpass program Tade was started with', async () => {
    const { repo } = server()
    const sent: (string | undefined)[] = []
    const forge = createServer((req, res) => {
      sent.push(req.headers.authorization)
      res.writeHead(401, { 'www-authenticate': 'Basic realm="forge"' }).end()
    })
    await new Promise<void>((done) => forge.listen(0, '127.0.0.1', done))
    const bin = tmp('tade-askpass-')
    const asked = join(bin, 'asked')
    const askpass = join(bin, 'askpass.sh')
    writeFileSync(askpass, `#!/bin/sh\necho "$1" >> '${asked}'\necho somebody\n`, { mode: 0o755 })
    try {
      const url = `http://127.0.0.1:${(forge.address() as AddressInfo).port}/acme/api.git`
      const env = pushEnv(url, { user: 'x-access-token', secret: 'ghs_stale' })
      const ref = 'refs/heads/tade/fix-refunds'
      await expect(
        run('git', ['-C', repo.root, 'push', '--no-verify', '--quiet', url, `${ref}:${ref}`], {
          env: { ...gitEnv({ GIT_ASKPASS: askpass, SSH_ASKPASS: askpass }), ...env },
        }),
      ).rejects.toThrow()
    } finally {
      await new Promise((done) => forge.close(done))
    }
    expect(existsSync(asked)).toBe(false)
    const own = `Basic ${Buffer.from('x-access-token:ghs_stale').toString('base64')}`
    expect(new Set(sent)).toEqual(new Set([own]))
  })
})
