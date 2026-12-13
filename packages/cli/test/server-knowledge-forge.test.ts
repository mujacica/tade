import { generateKeyPairSync } from 'node:crypto'
import { forgeOnHost } from '@tade/status'
import { describe, expect, it } from 'vitest'
import { githubReplay } from '../../../test/fixtures/forge/github.ts'
import { remoteCredentials, syncForgeOf } from '../src/server-knowledge.ts'

// The server's knowledge sync and mirrors reach GitHub through its forge — so
// as the GitHub App wherever it is installed, where nobody is signed in — and
// never through whatever `gh` or git this machine's user is signed in with.

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
})

/** A server's GitHub: nobody signed in, its App installed on acme/api and allowed to mark commits. */
function serversGithub() {
  const replay = githubReplay({
    signedOut: true,
    privateRepos: ['acme/api'],
    app: {
      id: '4242',
      publicKey: keys.publicKey,
      installations: [{ id: 7, account: 'acme', repositories: ['acme/api'] }],
      permissions: { contents: 'write', statuses: 'write' },
      slug: 'tade-next',
    },
  })
  const forge = forgeOnHost('github.com', {
    exec: replay.exec,
    fetch: replay.fetch,
    env: {},
    apps: [{ host: 'github.com', id: '4242', key: keys.privateKey, slug: 'tade-next' }],
  })
  if (!forge) throw new Error('no forge serves github.com')
  return { forge, replay }
}

describe("the knowledge sync's forge", () => {
  it('asks whether the repository is private and marks a commit as the App', async () => {
    const { forge, replay } = serversGithub()
    const sync = syncForgeOf('acme/api', forge)
    expect(await sync.isPrivate()).toBe(true)
    await sync.postStatus({ commit: 'abc123', ok: false, description: 'skill x is broken' })
    const at = replay.calls.findIndex((one) => one.endsWith('/repos/acme/api/statuses/abc123'))
    expect(replay.calls[at]).toBe('POST https://api.github.com/repos/acme/api/statuses/abc123')
    expect(replay.as[at]).toBe('installation 7')
    // `gh` was asked only who is signed in here (nobody), never to do the work.
    expect(
      replay.calls.filter((one) => one.startsWith('gh ') && !one.startsWith('gh auth')),
    ).toEqual([])
  })

  it('cannot tell, and says so, where no forge serves github.com', async () => {
    const sync = syncForgeOf('acme/api', null)
    expect(await sync.isPrivate()).toBeNull()
    await expect(
      sync.postStatus({ commit: 'abc123', ok: true, description: 'fine' }),
    ).rejects.toThrow(/no forge here serves github\.com/)
  })
})

describe("what the server's git is handed", () => {
  it("is the App's installation token where it is installed, and nothing elsewhere", async () => {
    const { forge } = serversGithub()
    const on = remoteCredentials(forge, 'acme/api', true)
    expect(await on.fetch?.()).toEqual({ user: 'x-access-token', secret: 'ghs_installation7' })
    expect(await on.push?.()).toEqual({ user: 'x-access-token', secret: 'ghs_installation7' })
    expect(await remoteCredentials(forge, 'nobody/else', true).fetch?.()).toBeNull()
  })

  it('is nothing where no App is connected for the host', () => {
    const { forge } = serversGithub()
    expect(remoteCredentials(forge, 'acme/api', false)).toEqual({})
    expect(remoteCredentials(null, 'acme/api', true)).toEqual({})
  })
})
