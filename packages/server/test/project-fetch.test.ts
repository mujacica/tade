import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { AppRepository } from '@tade/forges-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { makeScriptedForge } from '../../forges/scripted/src/index.ts'
import {
  cloneFailed,
  isRepository,
  type OpenProject,
  projectNameOf,
  searchRepositories,
  withoutCredential,
} from '../src/project-fetch.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// A project for the server out of what its GitHub App was given, over Setup's
// own routes: the forge is scripted, the repository a real one on this disk,
// and what opens a project a stand-in that writes the config as the owner's
// Tade does.

// biome-ignore lint/suspicious/noExplicitAny: JSON answers, read field by field as the test reads them
type Loose = any
const SECRET = 'ghs_FAKEsecretFAKEsecret'

const serving: HttpServer[] = []
afterEach(async () => {
  for (const one of serving.splice(0)) await new Promise((done) => one.close(done))
})

/** A repository with one commit, as git fetches it: `file://`, so nothing leaves this machine. */
function origin(): string {
  const dir = tmp('tade-origin-')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
      cwd: dir,
      stdio: 'pipe',
    })
  git('init', '-q')
  writeFileSync(join(dir, 'README.md'), 'shop\n')
  git('add', 'README.md')
  git('commit', '-q', '-m', 'first')
  return `file://${dir}`
}

const given = (repo: string, url: string): AppRepository => ({
  repo,
  url,
  private: true,
  kilobytes: 12,
})

async function server(
  repositories: readonly AppRepository[],
  more: Partial<SetupOptions> & { before?: (home: string) => void } = {},
) {
  const home = tmp('tade-project-fetch-')
  const { before, ...options } = more
  before?.(home)
  const lines: unknown[] = []
  const opened: Parameters<OpenProject>[0][] = []
  const granted = { repositories, secret: SECRET }
  const config = join(home, 'config.yaml')
  const open: OpenProject = async (req) => {
    opened.push(req)
    if (req.create) mkdirSync(req.path, { recursive: true })
    const was = existsSync(config) ? readFileSync(config, 'utf8') : 'projects:\n'
    writeFileSync(config, `${was}  ${req.name ?? 'folder'}:\n    root: ${req.path}\n`)
    return `Opened ${req.name ?? 'folder'}.`
  }
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    append: async (line) => lines.push(line),
    signedIn: () => 'u_owner',
    passkey: () => true,
    mode: () => 'personal',
    forge: () => makeScriptedForge({ capabilities: { apps: true }, granted }),
    projectOpener: () => open,
    ...options,
  })
  const http = createServer((req, res) => {
    void setup.route(req, res, new URL(req.url ?? '/', 'http://desk')).then(
      (answered) => {
        if (!answered) res.writeHead(404).end('{}')
      },
      (cause: unknown) => res.writeHead(500).end(JSON.stringify({ why: String(cause) })),
    )
  })
  serving.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1/setup`
  const post = async (what: string, body: unknown): Promise<{ status: number; json: Loose }> => {
    const got = await fetch(`${at}/project/${what}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: got.status, json: await got.json() }
  }
  const ended = async (repo: string): Promise<Loose> =>
    vi.waitFor(
      async () => {
        const all = (await post('state', {})).json.fetches
        const one = all.find((each: Loose) => each.repo === repo)
        expect(one?.state).not.toBe('fetching')
        return one
      },
      { timeout: 20_000, interval: 50 },
    )
  const row = async () =>
    ((await (await fetch(at)).json()) as Loose).wizard.rows.find(
      (one: Loose) => one.id === 'project',
    )
  return { home, lines, opened, post, ended, row, repos: join(home, 'repos') }
}

/** Every file in a folder's git records that a credential could have been left in. */
const gitConfig = (dir: string) => readFileSync(join(dir, '.git', 'config'), 'utf8')

describe('a repository’s name', () => {
  it('is an owner and a name, and nothing that could leave a folder or be read as an option', () => {
    for (const fine of ['acme/shop', 'a-b/c.d_e', 'Acme/.github'])
      expect(isRepository(fine)).toBe(true)
    for (const bad of [
      'acme/..',
      'acme/.',
      '../shop',
      'acme/../../etc',
      'acme/shop/more',
      '--upload-pack=x/y',
      'https://github.com/acme/shop',
      'acme/sh op',
      'acme/shop\n',
      'acme',
      '',
    ])
      expect(isRepository(bad), bad).toBe(false)
  })

  it('gives its project a name a project may have', () => {
    expect(projectNameOf('acme/My.Shop_2')).toBe('my-shop-2')
    expect(projectNameOf('acme/.github')).toBe('github')
  })
})

describe('the repositories the App may read', () => {
  const all = ['acme/shop', 'acme/shop-api', 'other/web'].map((one) => given(one, 'file:///x'))

  it('are searched by every word typed', async () => {
    expect(searchRepositories(all, 'API shop').shown.map((one) => one.repo)).toEqual([
      'acme/shop-api',
    ])
    const { post } = await server(all)
    const got = await post('repositories', { find: 'shop' })
    expect(got.json).toMatchObject({ of: 2, complete: true })
    expect(got.json.shown[0]).toEqual({ repo: 'acme/shop', private: true, kilobytes: 12 })
    expect((await post('repositories', { find: '' })).json.of).toBe(3)
  })

  it('are said to need GitHub where it is not connected', async () => {
    const { post } = await server([], { forge: () => makeScriptedForge() })
    expect(await post('repositories', { find: '' })).toMatchObject({
      status: 409,
      json: { why: 'GitHub is not connected to this server yet.' },
    })
  })
})

describe('fetching one', () => {
  it('clones it where the server keeps projects and opens it, the credential left nowhere', async () => {
    const url = origin()
    const { home, repos, post, ended, opened, lines, row } = await server([given('acme/shop', url)])
    expect((await row()).done).toBe(false)
    expect(await post('fetch', { repo: 'Acme/Shop' })).toMatchObject({ status: 202 })
    expect(await ended('acme/shop')).toMatchObject({ state: 'open', name: 'shop' })
    const dir = join(repos, 'shop')
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('shop\n')
    expect(opened).toEqual([{ path: dir, name: 'shop', create: false, by: 'desk u_owner' }])
    expect(gitConfig(dir)).toContain(`url = ${url}`)
    const basic = Buffer.from(`x-access-token:${SECRET}`).toString('base64')
    for (const kept of [
      gitConfig(dir),
      JSON.stringify(lines),
      readFileSync(join(home, 'config.yaml'), 'utf8'),
    ]) {
      expect(kept).not.toContain(SECRET)
      expect(kept).not.toContain(basic)
    }
    expect(readdirSync(join(repos, '.fetching'))).toEqual([])
    expect(await row()).toMatchObject({ done: true, summary: 'shop is open' })
  })

  it('refuses one outside what the App was given, and a name that tries to leave the folder', async () => {
    const { post, repos, opened } = await server([given('acme/shop', origin())])
    expect(await post('fetch', { repo: 'acme/other' })).toMatchObject({
      status: 409,
      json: { why: 'The GitHub App was not given that repository.' },
    })
    expect((await post('fetch', { repo: 'acme/..' })).json.why).toBe(
      'That is not the name of a repository.',
    )
    for (const name of ['../out', '/etc/x', 'a/b', '.fetching', 'here'])
      expect((await post('fetch', { repo: 'acme/shop', name })).json.taken, name).toBe(true)
    expect(opened).toEqual([])
    expect(existsSync(repos)).toBe(false)
    expect((await post('state', {})).json.fetches).toEqual([])
  })

  it('never writes over a folder that is there, and takes another name', async () => {
    const { post, ended, repos } = await server([given('acme/shop', origin())], {
      before: (home) => {
        mkdirSync(join(home, 'repos', 'shop'), { recursive: true })
        writeFileSync(join(home, 'repos', 'shop', 'mine.txt'), 'mine')
      },
    })
    expect(await post('fetch', { repo: 'acme/shop' })).toMatchObject({
      status: 409,
      json: { why: 'There is already a folder called shop on this server.', taken: true },
    })
    expect(readdirSync(join(repos, 'shop'))).toEqual(['mine.txt'])
    expect((await post('fetch', { repo: 'acme/shop', name: 'shop-two' })).status).toBe(202)
    expect(await ended('acme/shop')).toMatchObject({ state: 'open', name: 'shop-two' })
  })

  it('says why one failed, leaves no half-made folder, and can be tried again', async () => {
    const url = `file://${join(tmp('tade-gone-'), 'not-yet')}`
    const { post, ended, repos, row, opened } = await server([given('acme/shop', url)])
    await post('fetch', { repo: 'acme/shop' })
    const failed = await ended('acme/shop')
    expect(failed).toMatchObject({ state: 'failed', taken: false })
    expect(failed.why).not.toBe('')
    expect(failed.details).not.toContain(SECRET)
    expect(existsSync(join(repos, 'shop'))).toBe(false)
    expect(readdirSync(join(repos, '.fetching'))).toEqual([])
    expect((await row()).failed).toContain('acme/shop could not be fetched.')
    execFileSync('git', ['clone', '-q', origin(), url.slice('file://'.length)], { stdio: 'pipe' })
    await post('fetch', { repo: 'acme/shop' })
    expect((await ended('acme/shop')).state).toBe('open')
    expect(opened).toHaveLength(1)
  })

  it('takes the folder back where it could not be opened', async () => {
    const { post, ended, repos } = await server([given('acme/shop', origin())], {
      projectOpener: () => async () => {
        throw new Error(`no: ${SECRET}`)
      },
    })
    await post('fetch', { repo: 'acme/shop' })
    expect(await ended('acme/shop')).toMatchObject({ state: 'failed', details: 'no: …' })
    expect(existsSync(join(repos, 'shop'))).toBe(false)
  })

  it('clears what a stopped server left half made, and says so', async () => {
    const { post, repos } = await server([], {
      before: (home) =>
        mkdirSync(join(home, 'repos', '.fetching', 'acme%2Fshop'), { recursive: true }),
    })
    expect((await post('state', {})).json.fetches).toMatchObject([
      { repo: 'acme/shop', state: 'failed', why: 'The server restarted before it was finished.' },
    ])
    expect(existsSync(join(repos, '.fetching'))).toBe(false)
  })

  it('is refused to whoever may not set the server up, and while no Tade runs to open it', async () => {
    for (const role of ['member', 'viewer'] as const) {
      const { post, opened } = await server([given('acme/shop', origin())], { roleOf: () => role })
      for (const what of ['repositories', 'fetch', 'state', 'folder', 'empty'])
        expect((await post(what, { repo: 'acme/shop' })).status, `${role} ${what}`).toBe(403)
      expect(opened).toEqual([])
    }
    const none = await server([given('acme/shop', origin())], { projectOpener: () => null })
    expect((await none.post('fetch', { repo: 'acme/shop' })).json.why).toBe(
      'Your Tade on this server is not running yet.',
    )
    expect((await none.row()).locked).toBe('Your Tade on this server is not running yet')
  })
})

describe('without GitHub', () => {
  it('makes an empty project, once by a name', async () => {
    const { post, opened, repos } = await server([])
    expect((await post('empty', { name: 'shop' })).status).toBe(201)
    expect(opened).toEqual([
      { path: join(repos, 'shop'), name: 'shop', create: true, by: 'desk u_owner' },
    ])
    expect((await post('empty', { name: 'shop' })).json.why).toBe(
      'There is already a project called shop.',
    )
    expect((await post('empty', { name: 'My Shop' })).status).toBe(409)
  })

  it('opens a folder of the server’s, adding git only when told to, and never the server’s own', async () => {
    const { home, post, opened } = await server([])
    const dir = tmp('tade-folder-')
    expect((await post('folder', { path: 'code' })).status).toBe(400)
    expect((await post('folder', { path: join(dir, 'none') })).status).toBe(404)
    for (const own of [home, join(home, '..')])
      expect((await post('folder', { path: own, init: true })).json.why).toBe(
        'That folder holds the server’s own files. Choose another.',
      )
    expect(await post('folder', { path: dir })).toMatchObject({ status: 409, json: { init: true } })
    expect(opened).toEqual([])
    expect((await post('folder', { path: dir, init: true })).status).toBe(201)
    expect(opened).toEqual([{ path: dir, create: true, by: 'desk u_owner' }])
  })
})

describe('what git said', () => {
  it('is read as a reason a person can act on', () => {
    expect(cloneFailed('', true)).toContain('too long')
    expect(cloneFailed('fatal: write error: No space left on device', false)).toContain('no room')
    expect(cloneFailed('The requested URL returned error: 403', false)).toContain('GitHub refused')
    expect(cloneFailed('fatal: early EOF', false)).toContain('dropped')
    expect(cloneFailed('something else', false)).toBe('Git stopped before it was finished.')
  })

  it('is scrubbed of the credential in both its forms', () => {
    const credential = { user: 'x-access-token', secret: SECRET }
    const basic = Buffer.from(`x-access-token:${SECRET}`).toString('base64')
    expect(withoutCredential(`a ${SECRET} b ${basic}`, credential)).toBe('a … b …')
  })
})
