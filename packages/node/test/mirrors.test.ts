import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { checkOut, copyCheckout, Mirrors, mirrorCredential, mirrorFolder } from '../src/checkout.ts'

// A node's warm mirrors (design §12.5): a repository is cloned over the
// network once, and every checkout after is a copy on this disk — fetched
// first, so a task's branch is as the repository has it now, and used as it
// is, said, where it cannot be fetched.

describe('a node’s warm mirror of a repository', () => {
  it('is made once, checked out from, and leaves the checkout’s origin the repository itself', async () => {
    const repo = mkrepo()
    const home = tmp('tade-node-')
    const said: string[] = []
    const mirrors = new Mirrors({ home, say: (m) => said.push(m) })
    const mirror = await mirrors.warm(repo.root)
    expect(mirror).toBe(mirrorFolder(home, repo.root))
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(dir, { from: repo.root, branch: 'tade/x', base: repo.head() }, mirror)
    expect(runGit(dir, 'remote', 'get-url', 'origin').trim()).toBe(repo.root)
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(repo.head())
    // Copied, never linked: nothing in the box shares a file with the mirror.
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'alternates'))).toBe(false)
    expect(said).toEqual([])
  })

  it('is fetched before each use, so a branch pushed since is the one checked out', async () => {
    const repo = mkrepo()
    const home = tmp('tade-node-')
    const mirrors = new Mirrors({ home, say: () => {} })
    await mirrors.warm(repo.root)
    repo.git('checkout', '-q', '-b', 'tade/later')
    const later = repo.commit('pushed since', { 'later.txt': 'later\n' })
    repo.git('checkout', '-q', 'main')
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(
      dir,
      { from: repo.root, branch: 'tade/later', base: repo.head() },
      await mirrors.warm(repo.root),
    )
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(later)
  })

  it('fetches once at a time, however many starts ask for it together', async () => {
    const repo = mkrepo()
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
    const all = await Promise.all([1, 2, 3].map(() => mirrors.warm(repo.root)))
    expect(new Set(all).size).toBe(1)
    expect(runGit(all[0] as string, 'rev-parse', 'main').trim()).toBe(repo.head())
  })

  it('serves what it has where it cannot be fetched, and says so', async () => {
    const repo = mkrepo()
    const said: string[] = []
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: (m) => said.push(m) })
    const mirror = await mirrors.warm(repo.root)
    // The repository gone from where it was: what a forge down looks like from here.
    renameSync(repo.root, `${repo.root}-gone`)
    expect(await mirrors.warm(repo.root)).toBe(mirror)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/could not be fetched, so what it held is used/)
  })

  it('refuses where it cannot even be made, in git’s words', async () => {
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
    await expect(mirrors.warm(join(tmp('tade-none-'), 'nothing'))).rejects.toThrow(
      /git clone failed/,
    )
  })
})

describe('a checkout copied from an environment’s', () => {
  it('keeps what was installed in it, and is moved onto the task’s branch as the repository has it now', async () => {
    const repo = mkrepo()
    repo.commit('ignore deps', { '.gitignore': 'deps/\n' })
    const home = tmp('tade-node-')
    const mirrors = new Mirrors({ home, say: () => {} })
    const envCheckout = join(home, 'environment')
    await checkOut(
      envCheckout,
      { from: repo.root, branch: 'tade/setup', base: repo.head() },
      await mirrors.warm(repo.root),
    )
    mkdirSync(join(envCheckout, 'deps'))
    writeFileSync(join(envCheckout, 'deps', 'one'), 'installed\n')
    // The task's branch pushed after the environment was built.
    repo.git('checkout', '-q', '-b', 'tade/task')
    const theirs = repo.commit('the task so far', { 'task.txt': 'so far\n' })
    repo.git('checkout', '-q', 'main')
    const dir = join(tmp('tade-box-'), 'w')
    const trailers = ['Tade-Task: api/task']
    await copyCheckout(
      envCheckout,
      dir,
      { from: repo.root, branch: 'tade/task', base: repo.head(), trailers },
      await mirrors.warm(repo.root),
    )
    expect(readFileSync(join(dir, 'deps', 'one'), 'utf8')).toBe('installed\n')
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(theirs)
    expect(runGit(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('tade/task')
    expect(readFileSync(join(dir, '.git', 'hooks', 'commit-msg'), 'utf8')).toContain(
      'Tade-Task: api/task',
    )
    // The environment's own checkout is untouched by the task's.
    expect(runGit(envCheckout, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('tade/setup')
  })
})

// A private repository over https: the mirror is cloned and fetched with the
// token the box's proxy attaches on the same forge's git route, handed to git
// in its environment and written nowhere. The forge here is a server that
// refuses everything and writes down what each request was sent with.

const servers: Array<() => void> = []
afterEach(() => {
  for (const close of servers.splice(0)) close()
})

async function forge(): Promise<{ url: string; sent: Array<string | null> }> {
  const sent: Array<string | null> = []
  const server = createServer((req, res) => {
    sent.push(req.headers.authorization ?? null)
    res.writeHead(401, { 'www-authenticate': 'Basic realm="forge"' }).end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  servers.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent }
}

const basic = (token: string) =>
  `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`

describe('a node’s mirror of a private repository', () => {
  it('is cloned with the git route’s token, and nothing of it is kept in the mirror', async () => {
    const at = await forge()
    const routes = withUpstreams(ROUTES, { github: at.url })
    const secrets: Record<string, string> = { github: 'ghs_token' }
    const home = tmp('tade-node-')
    const from = `${at.url}/acme/private.git`
    const mirrors = new Mirrors({
      home,
      say: () => {},
      credential: (repo) => mirrorCredential(repo, routes, (name) => secrets[name]),
    })
    await expect(mirrors.warm(from)).rejects.toThrow(/git clone failed/)
    expect(at.sent.length).toBeGreaterThan(0)
    expect(at.sent.every((one) => one === basic('ghs_token'))).toBe(true)
    // A clone refused leaves nothing behind that could hold the token.
    expect(existsSync(mirrorFolder(home, from))).toBe(false)
  })

  it('is fetched with it too, and with the token as it is now', async () => {
    const at = await forge()
    const routes = withUpstreams(ROUTES, { github: at.url })
    const secrets: Record<string, string> = { github: 'first' }
    const home = tmp('tade-node-')
    const from = `${at.url}/acme/private.git`
    // A mirror made before, whose origin is the forge.
    const dir = mirrorFolder(home, from)
    runGit(home, 'clone', '--quiet', '--mirror', mkrepo().root, dir)
    runGit(dir, 'remote', 'set-url', 'origin', from)
    const said: string[] = []
    const mirrors = new Mirrors({
      home,
      say: (m) => said.push(m),
      credential: (repo) => mirrorCredential(repo, routes, (name) => secrets[name]),
    })
    secrets.github = 'replaced'
    expect(await mirrors.warm(from)).toBe(dir)
    expect(at.sent.length).toBeGreaterThan(0)
    expect(at.sent.every((one) => one === basic('replaced'))).toBe(true)
    expect(said.join('\n')).toMatch(/could not be fetched/)
    expect(readFileSync(join(dir, 'config'), 'utf8')).not.toMatch(/replaced|extraHeader/i)
  })

  it('is given no token for an address no git route is for, nor where the node holds none', async () => {
    const routes = withUpstreams(ROUTES, { github: 'https://forge.example' })
    const secrets: Record<string, string> = { github: 'ghs_token' }
    const held = (name: string) => secrets[name]
    expect(mirrorCredential('https://forge.example/acme/x.git', routes, held)).toEqual({
      upstream: 'https://forge.example',
      user: 'x-access-token',
      secret: 'ghs_token',
    })
    // A host that only starts like the forge's is another host.
    expect(mirrorCredential('https://forge.example.evil/acme/x.git', routes, held)).toBeUndefined()
    expect(mirrorCredential('/srv/repos/x', routes, held)).toBeUndefined()
    expect(mirrorCredential('https://forge.example/acme/x.git', routes, () => undefined)).toBe(
      undefined,
    )
  })

  it('sends nothing to a forge it holds no token for', async () => {
    const at = await forge()
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
    await expect(mirrors.warm(`${at.url}/acme/public.git`)).rejects.toThrow(/git clone failed/)
    expect(at.sent.length).toBeGreaterThan(0)
    expect(at.sent.every((one) => one === null)).toBe(true)
  })

  it('never asks the askpass program it was started with, which would wait for a person', async () => {
    const at = await forge()
    const bin = tmp('tade-askpass-')
    const asked = join(bin, 'asked')
    const askpass = join(bin, 'askpass.sh')
    writeFileSync(askpass, `#!/bin/sh\necho "$1" >> '${asked}'\necho somebody\n`, { mode: 0o755 })
    vi.stubEnv('GIT_ASKPASS', askpass)
    vi.stubEnv('SSH_ASKPASS', askpass)
    try {
      const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
      await expect(mirrors.warm(`${at.url}/acme/public.git`)).rejects.toThrow(/git clone failed/)
    } finally {
      vi.unstubAllEnvs()
    }
    expect(existsSync(asked)).toBe(false)
    expect(at.sent.length).toBeGreaterThan(0)
    expect(at.sent.every((one) => one === null)).toBe(true)
  })
})
