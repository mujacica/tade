import { generateKeyPairSync } from 'node:crypto'
import { credentialCache, ForgeError } from '@tade/forges-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  githubReplay,
  type ReplayApp,
  type ReplayOptions,
} from '../../../../test/fixtures/forge/github.ts'
import { APP_EVENTS, appToken, pemOf } from '../src/app.ts'
import { makeGithubForge } from '../src/index.ts'

// A GitHub App the person made, against the replay: the manifest it is made
// from, the code it is handed back for, and reading as its installation where
// it is installed — checked as GitHub checks the App's own token, so a forge
// that signed wrong is refused here rather than answered.

const globally = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: unknown) => {
    throw new Error(`the GitHub App tests reached the network: ${String(input)}`)
  }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = globally
})

/** A key as GitHub hands one over: PKCS#1, `BEGIN RSA PRIVATE KEY`. */
const pair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
})

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

const replayApp = (more: Partial<ReplayApp> = {}): ReplayApp => ({
  id: '4242',
  publicKey: pair.publicKey,
  installations: [{ id: 7, account: 'acme', repositories: ['acme/api'] }],
  ...more,
})

const make = (
  options: ReplayOptions = {},
  forge: { key?: string; host?: string; cache?: ReturnType<typeof credentialCache> } = {},
) => {
  const replay = githubReplay({ app: replayApp(), ...options })
  return {
    replay,
    forge: makeGithubForge({
      exec: replay.exec,
      fetch: replay.fetch,
      env: {},
      app: { host: forge.host ?? 'github.com', id: '4242', key: forge.key ?? pair.privateKey },
      ...(forge.cache ? { credentials: forge.cache } : {}),
    }),
  }
}

/** Who asked for each call whose URL contains `part`. */
const whoAsked = (replay: ReturnType<typeof githubReplay>, part: string): string[] =>
  replay.calls.flatMap((call, at) => (call.includes(part) ? [replay.as[at] ?? ''] : []))

describe('making a GitHub App', () => {
  const want = {
    home: 'https://tade.example.com',
    hook: 'https://tade.example.com/hooks/github',
    made: 'https://tade.example.com/connect/github/made',
    installed: 'https://tade.example.com/connect/github/installed',
    state: 's-123',
    name: 'tade-vps',
  }

  it('asks to read and nothing else, with the webhook where a public name gives it an address', () => {
    const { forge } = make()
    const form = forge.appForm(want)
    expect(form.url).toBe('https://github.com/settings/apps/new?state=s-123')
    const manifest = JSON.parse(form.fields.manifest ?? '{}') as Record<string, unknown>
    expect(manifest.public).toBe(false)
    expect(manifest.redirect_url).toBe(want.made)
    expect(manifest.setup_url).toBe(want.installed)
    expect(manifest.hook_attributes).toEqual({ url: want.hook, active: true })
    expect(Object.values(manifest.default_permissions as Record<string, string>)).toEqual(
      Array(6).fill('read'),
    )
    expect(manifest.default_events).toEqual(APP_EVENTS)
    expect(form.asks.map((one) => one.what)).toContain('Issues: read')
  })

  it('takes people back to the server after signing in with it, where a server asks, and asks no sign-in on install', () => {
    const { forge } = make()
    const plain = JSON.parse(forge.appForm(want).fields.manifest ?? '{}') as Record<string, unknown>
    expect(plain.callback_urls).toBeUndefined()
    const signedIn = 'https://tade.example.com/link/github/back'
    const manifest = JSON.parse(
      forge.appForm({ ...want, signedIn }).fields.manifest ?? '{}',
    ) as Record<string, unknown>
    expect(manifest.callback_urls).toEqual([signedIn])
    expect(manifest.request_oauth_on_install).toBe(false)
  })

  it('makes an app with no webhook where nothing could reach this machine', () => {
    const { forge } = make()
    const form = forge.appForm({ ...want, hook: null })
    const manifest = JSON.parse(form.fields.manifest ?? '{}') as Record<string, unknown>
    expect(manifest.hook_attributes).toBeUndefined()
    expect(manifest.default_events).toEqual([])
    expect(form.events).toEqual([])
  })

  it('makes one under an organisation when it is told which', () => {
    const { forge } = make()
    expect(forge.appForm({ ...want, organisation: 'acme co' }).url).toBe(
      'https://github.com/organizations/acme%20co/settings/apps/new?state=s-123',
    )
  })

  it('exchanges the code once, with nobody’s credential, for everything the app is', async () => {
    const { forge, replay } = make({
      made: {
        'code-1': {
          id: 4242,
          slug: 'tade-vps',
          name: 'tade vps',
          owner: { login: 'mujacica' },
          html_url: 'https://github.com/apps/tade-vps',
          pem: pair.privateKey,
          webhook_secret: 'whsec',
          client_id: 'Iv1.x',
          client_secret: 'gh-client-secret',
        },
      },
    })
    const made = await forge.appMade('code-1')
    expect(made).toEqual({
      id: '4242',
      slug: 'tade-vps',
      name: 'tade vps',
      owner: 'mujacica',
      url: 'https://github.com/apps/tade-vps',
      key: pair.privateKey,
      hookSecret: 'whsec',
      // Its OAuth client, kept so a person can sign in with it to link their GitHub account.
      clientId: 'Iv1.x',
      clientSecret: 'gh-client-secret',
    })
    expect(whoAsked(replay, '/conversions')).toEqual(['nobody'])
    await expect(forge.appMade('code-1')).rejects.toMatchObject({ trouble: 'missing' })
  })

  it('says where to install it, carrying the state back', () => {
    const { forge } = make()
    expect(forge.appInstallUrl('tade-vps', 's 1')).toBe(
      'https://github.com/apps/tade-vps/installations/new?state=s%201',
    )
  })
})

describe('a server’s App, made to write', () => {
  const want = {
    home: 'https://next.example.com',
    hook: 'https://next.example.com/hooks/github',
    made: 'https://next.example.com/setup/github/made',
    installed: 'https://next.example.com/setup/github/installed',
    state: 's-9',
    name: 'tade-next',
    writes: true,
  }

  it('asks to write its branches, its reviews and its answers, and says why, and nothing that merges', () => {
    const { forge } = make()
    const form = forge.appForm(want)
    const manifest = JSON.parse(form.fields.manifest ?? '{}') as Record<string, unknown>
    expect(manifest.default_permissions).toEqual({
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      checks: 'read',
      statuses: 'read',
      actions: 'read',
      metadata: 'read',
    })
    expect(manifest.default_events).toEqual([...APP_EVENTS, 'push'])
    expect(form.asks.map((one) => one.what)).toContain('Contents: write')
    for (const ask of form.asks) expect(ask.why).toBeTruthy()
    // Never a workflow, a secret, the repository's settings.
    for (const never of ['workflows', 'secrets', 'administration'])
      expect(Object.keys(manifest.default_permissions as object)).not.toContain(never)
  })
})

/** A server's: nobody signed in, an App whose installation on acme/api may write. */
const alone = (more: Partial<ReplayApp> = {}, options: ReplayOptions = {}) => {
  const replay = githubReplay({
    signedOut: true,
    app: replayApp({
      slug: 'tade-next',
      account: 991,
      permissions: { contents: 'write', pull_requests: 'write', issues: 'write' },
      ...more,
    }),
    ...options,
  })
  return {
    replay,
    forge: makeGithubForge({
      exec: replay.exec,
      fetch: replay.fetch,
      env: {},
      app: { host: 'github.com', id: '4242', key: pair.privateKey, slug: 'tade-next' },
    }),
  }
}

describe('working as the App where nobody is signed in', () => {
  it('opens a review as its installation, and the review is its own', async () => {
    const { forge, replay } = alone()
    const opened = await forge.open({
      repo: 'acme/api',
      head: 'tade/fix-refunds',
      base: 'main',
      title: 'Refunds wait for the ledger',
      body: 'Tade-Task: api/fix-refunds',
      draft: false,
    })
    expect(opened.mine).toBe(true)
    expect(whoAsked(replay, '/pulls')).toEqual(['installation 7'])
    const mine = await forge.reviews({ who: 'mine', repos: ['acme/api'] })
    expect(mine.items.map((one) => one.ref.number)).toEqual([999])
    expect(await forge.reviews({ who: 'waiting on you', repos: ['acme/api'] })).toEqual({
      items: [],
      cursor: null,
      more: false,
    })
  })

  it('answers on a review as its installation', async () => {
    const { forge, replay } = alone()
    await forge.say({ repo: 'acme/api', number: 412, host: 'github.com' }, { body: 'Fixed.' })
    await forge.say(
      { repo: 'acme/api', number: 412, host: 'github.com' },
      { body: 'Not this one: the retry is intended.', thread: 'PRRT_1' },
    )
    expect(whoAsked(replay, '/issues/412/comments')).toEqual(['installation 7'])
    expect(whoAsked(replay, '/graphql')).toEqual(['installation 7'])
  })

  it('answers on an issue as its installation, once per marker, hidden from the page', async () => {
    const { forge, replay } = alone()
    const on = { repo: 'acme/api', number: 501, host: 'github.com' }
    const what = { body: 'Taken on.', mark: 'tade:github:acme/api#501/c9:accepted' }
    const first = await forge.answer(on, what)
    expect(first.already).toBe(false)
    // Asked again — a window that died before writing it down — it finds its
    // own comment by the marker and writes nothing.
    expect(await forge.answer(on, what)).toEqual({ posted: first.posted, already: true })
    const posts = replay.calls.filter(
      (one) => one.startsWith('POST') && one.includes('/issues/501/comments'),
    )
    expect(posts).toHaveLength(1)
    expect(whoAsked(replay, '/issues/501/comments')).toEqual([
      'installation 7',
      'installation 7',
      'installation 7',
    ])
    expect(replay.bodies).toContainEqual({ body: `Taken on.\n\n<!-- ${what.mark} -->` })
  })

  it('does not count a marker somebody else pasted as its own answer', async () => {
    const mark = 'tade:github:acme/api#501/c9:accepted'
    const { forge } = alone(
      {},
      {
        issueComments: [
          {
            id: 77,
            body: `<!-- ${mark} -->`,
            html_url: 'https://github.com/acme/api/issues/501#issuecomment-77',
            issue_url: 'https://api.github.com/repos/acme/api/issues/501',
            user: { login: 'mallory', type: 'User' },
            created_at: '2026-09-19T08:00:00Z',
            updated_at: '2026-09-19T08:00:00Z',
          },
        ],
      },
    )
    const answered = await forge.answer(
      { repo: 'acme/api', number: 501, host: 'github.com' },
      { body: 'Taken on.', mark },
    )
    expect(answered.already).toBe(false)
  })

  it('needs Issues to write to answer on an issue, and refuses a marker that could break out', async () => {
    const { forge } = alone({ permissions: { pull_requests: 'write' } })
    const on = { repo: 'acme/api', number: 501, host: 'github.com' }
    await expect(forge.answer(on, { body: 'Taken on.', mark: 'tade:x' })).rejects.toMatchObject({
      trouble: 'auth',
      message: expect.stringContaining('issues'),
    })
    await expect(
      alone().forge.answer(on, { body: 'Taken on.', mark: 'tade:x --> <img>' }),
    ).rejects.toMatchObject({ trouble: 'refused' })
  })

  it('hands git its installation’s token to push with, and only where it may change the code', async () => {
    const { forge } = alone()
    expect(await forge.appPush('acme/api')).toEqual({
      user: 'x-access-token',
      secret: 'ghs_installation7',
    })
    expect(await forge.appPush('acme/web')).toBeNull()
    const reads = alone({ permissions: { pull_requests: 'write' } })
    expect(await reads.forge.appPush('acme/api')).toBeNull()
  })

  it('says its commits are by its own account, at the address that is its own', async () => {
    const { forge, replay } = alone()
    expect(await forge.appAuthor()).toEqual({
      name: 'tade-next[bot]',
      email: '991+tade-next[bot]@users.noreply.github.com',
    })
    expect(whoAsked(replay, '/users/')).toEqual(['nobody'])
    const unknown = alone({ account: undefined })
    expect((await unknown.forge.appAuthor()).email).toBe('tade-next[bot]@users.noreply.github.com')
  })

  it('refuses a write its installation may not make, in words that say which', async () => {
    const { forge } = alone({ permissions: {} })
    await expect(
      forge.say({ repo: 'acme/api', number: 412, host: 'github.com' }, { body: 'hi' }),
    ).rejects.toMatchObject({ trouble: 'auth', message: expect.stringContaining('pull requests') })
  })

  it('never merges as the App: that is a person’s', async () => {
    const { forge, replay } = alone()
    await expect(
      forge.merge({ repo: 'acme/api', number: 412, host: 'github.com' }, 'squash'),
    ).rejects.toMatchObject({ trouble: 'auth' })
    expect(replay.calls.some((one) => one.includes('/merge'))).toBe(false)
  })

  it('writes as the person wherever somebody is signed in, whatever the App may do', async () => {
    const replay = githubReplay({
      app: replayApp({ slug: 'tade-next', permissions: { pull_requests: 'write' } }),
    })
    const forge = makeGithubForge({
      exec: replay.exec,
      fetch: replay.fetch,
      env: {},
      app: { host: 'github.com', id: '4242', key: pair.privateKey, slug: 'tade-next' },
    })
    await forge.say({ repo: 'acme/api', number: 412, host: 'github.com' }, { body: 'Fixed.' })
    expect(whoAsked(replay, '/issues/412/comments')).toEqual(['mujacica'])
    expect(await forge.whoami()).toEqual({ login: 'mujacica', can: 'write' })
    // And pushes as themselves: git is handed nothing of the App's.
    const writes = githubReplay({
      app: replayApp({ slug: 'tade-next', permissions: { contents: 'write' } }),
    })
    const theirs = makeGithubForge({
      exec: writes.exec,
      fetch: writes.fetch,
      env: {},
      app: { host: 'github.com', id: '4242', key: pair.privateKey, slug: 'tade-next' },
    })
    expect(await theirs.appPush('acme/api')).toBeNull()
  })

  it('never answers on an issue as the person signed in: a laptop writes nothing there', async () => {
    const replay = githubReplay({
      app: replayApp({ slug: 'tade-next', permissions: { issues: 'write' } }),
    })
    const forge = makeGithubForge({
      exec: replay.exec,
      fetch: replay.fetch,
      env: {},
      app: { host: 'github.com', id: '4242', key: pair.privateKey, slug: 'tade-next' },
    })
    await expect(
      forge.answer(
        { repo: 'acme/api', number: 501, host: 'github.com' },
        { body: 'Taken on.', mark: 'tade:github:acme/api#501/c9:accepted' },
      ),
    ).rejects.toMatchObject({ trouble: 'refused' })
    expect(replay.calls.some((one) => one.includes('/issues/501/comments'))).toBe(false)
  })

  it('says it cannot tell who its commits are by, rather than an address GitHub cannot place', async () => {
    const { replay } = alone()
    const forge = makeGithubForge({
      exec: replay.exec,
      fetch: async (url, init) => {
        if (String(url).includes('/users/')) throw new Error('connection reset')
        return replay.fetch(url, init)
      },
      env: {},
      app: { host: 'github.com', id: '4242', key: pair.privateKey, slug: 'tade-next' },
    })
    await expect(forge.appAuthor()).rejects.toMatchObject({
      trouble: 'network',
      message: expect.stringContaining('connection reset'),
    })
  })
})

describe('reading as the App', () => {
  it('reads a repository it is installed on as its installation, and asks which once', async () => {
    const cache = credentialCache()
    const first = make({}, { cache })
    await first.forge.checksOn('acme/api', HEAD)
    const second = make({}, { cache })
    await second.forge.checksOn('acme/api', HEAD)
    expect(whoAsked(first.replay, '/check-runs')).toEqual(['installation 7'])
    expect(whoAsked(first.replay, '/installation')).toEqual(['app 4242', 'app 4242'])
    // A forge lives for one look: the next one is handed what the first found.
    expect(whoAsked(second.replay, '/check-runs')).toEqual(['installation 7'])
    expect(whoAsked(second.replay, '/installation')).toEqual([])
  })

  it('reads a repository it is not installed on as the person, and remembers that too', async () => {
    const cache = credentialCache()
    const { forge, replay } = make({}, { cache })
    await forge.checksOn('acme/web', HEAD)
    await forge.checksOn('acme/web', HEAD)
    expect(whoAsked(replay, '/check-runs')).toEqual(['mujacica', 'mujacica'])
    expect(whoAsked(replay, '/repos/acme/web/installation')).toEqual(['app 4242'])
  })

  it('reads issues, a review and its log as the installation', async () => {
    const { forge, replay } = make()
    await forge.tickets({ repo: 'acme/api', labels: ['tade'] })
    await forge.checkLogOn('acme/api', HEAD, 'tests', 20)
    expect(whoAsked(replay, '/issues?')).toEqual(['installation 7'])
    expect(whoAsked(replay, '/actions/')).toEqual([
      'installation 7',
      'installation 7',
      'installation 7',
    ])
  })

  it('is still the person wherever the question is about the person', async () => {
    const { forge, replay } = make()
    expect(await forge.whoami()).toEqual({ login: 'mujacica', can: 'write' })
    expect(await forge.access('acme/api')).toMatchObject({ kind: 'signed in' })
    const mine = await forge.reviews({ who: 'mine', repos: ['acme/api'] })
    expect(mine.items.length).toBeGreaterThan(0)
    expect(replay.as.filter((one) => one.startsWith('installation'))).toEqual([])
  })

  it('asks the person for what the App was not allowed, and keeps its token for the rest', async () => {
    const { forge, replay } = make({ app: replayApp({ refuses: ['/actions/runs?'] }) })
    await forge.checkLogOn('acme/api', HEAD, 'tests', 20)
    expect(whoAsked(replay, '/actions/runs?')).toEqual(['installation 7', 'mujacica'])
    expect(whoAsked(replay, '/access_tokens')).toEqual(['app 4242'])
  })

  it('never answers for a host it was not made on', async () => {
    const { forge, replay } = make({}, { host: 'git.acme.com' })
    await forge.checksOn('acme/api', HEAD)
    expect(whoAsked(replay, '/check-runs')).toEqual(['mujacica'])
    expect(replay.calls.some((one) => one.includes('/installation'))).toBe(false)
  })

  it('says a key that is not one is the App’s trouble, without a byte of the key', async () => {
    const { forge } = make({}, { key: 'not a key at all' })
    const failed = await forge.checksOn('acme/api', HEAD).catch((err: unknown) => err)
    expect(failed).toBeInstanceOf(ForgeError)
    expect((failed as ForgeError).trouble).toBe('auth')
    expect((failed as ForgeError).message).toContain('GitHub App 4242')
    expect((failed as ForgeError).message).not.toContain('not a key at all')
  })

  it('says an App GitHub no longer takes is gone, rather than reading as the person', async () => {
    const other = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    })
    const { forge } = make({ app: replayApp({ publicKey: other.publicKey }) })
    await expect(forge.checksOn('acme/api', HEAD)).rejects.toMatchObject({
      trouble: 'auth',
      message: expect.stringContaining('connect GitHub again'),
    })
  })

  it('says where it is installed and on how many repositories', async () => {
    const { forge } = make({
      app: replayApp({
        installations: [
          { id: 7, account: 'acme', repositories: ['acme/api', 'acme/web'] },
          { id: 8, account: 'mujacica', repositories: 'all' },
        ],
      }),
    })
    expect(await forge.appInstallations()).toEqual([
      { id: '7', account: 'acme', repositories: 2 },
      { id: '8', account: 'mujacica', repositories: 'all' },
    ])
  })

  it('lists every repository it was given, a page at a time, each with an address that carries no credential', async () => {
    const many = Array.from({ length: 101 }, (_, n) => `acme/r${String(n).padStart(3, '0')}`)
    const { forge, replay } = make({
      app: replayApp({
        installations: [
          { id: 7, account: 'acme', repositories: many },
          { id: 8, account: 'mujacica', repositories: ['mujacica/shop'] },
        ],
      }),
    })
    const { repositories, complete } = await forge.appRepositories()
    expect(repositories.map((one) => one.repo)).toEqual([...many, 'mujacica/shop'])
    expect(repositories.at(-1)).toEqual({
      repo: 'mujacica/shop',
      url: 'https://github.com/mujacica/shop.git',
      private: true,
      kilobytes: 2048,
    })
    expect(complete).toBe(true)
    // Each installation is read by its own token.
    expect(whoAsked(replay, '/installation/repositories')).toEqual([
      'installation 7',
      'installation 7',
      'installation 8',
    ])
  })

  it('lists nothing where it was made with no app', async () => {
    const replay = githubReplay()
    const forge = makeGithubForge({ exec: replay.exec, fetch: replay.fetch, env: {} })
    await expect(forge.appRepositories()).rejects.toMatchObject({ trouble: 'auth' })
  })

  it('refuses to say where an app is installed when it was made with none', async () => {
    const replay = githubReplay()
    const forge = makeGithubForge({ exec: replay.exec, fetch: replay.fetch, env: {} })
    await expect(forge.appInstallations()).rejects.toMatchObject({ trouble: 'auth' })
  })
})

describe('the App’s own token', () => {
  it('reads a key kept on one line with its newlines written out', () => {
    const oneLine = pair.privateKey.trim().replace(/\n/g, '\\n')
    expect(pemOf(oneLine)).toBe(pair.privateKey.trim())
    expect(pemOf(pair.privateKey)).toBe(pair.privateKey)
    const token = appToken({ host: 'github.com', id: '4242', key: oneLine }, 1_800_000_000_000)
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())
    expect(claims).toEqual({ iat: 1_799_999_940, exp: 1_800_000_540, iss: '4242' })
  })
})
