import { existsSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Mirror } from '../src/mirror.ts'
import { KnowledgeRepo } from '../src/repo.ts'

// What git is handed to reach a private repository: the forge's credential, as
// a header for that one address, on every clone, fetch and push that was given
// one — and nowhere it could be read back out of afterwards.

const servers: Server[] = []
afterEach(async () => {
  for (const one of servers.splice(0)) await new Promise((done) => one.close(done))
})

/**
 * A forge that answers nothing, and writes down the Authorization each request
 * carried; `asks` has it refuse each one and ask for a user and a password.
 */
async function forge(
  asks = false,
): Promise<{ url: (repo: string) => string; heard: (string | null)[] }> {
  const heard: (string | null)[] = []
  const server = createServer((req, res) => {
    heard.push(req.headers.authorization ?? null)
    if (asks) res.writeHead(401, { 'www-authenticate': 'Basic realm="forge"' }).end()
    else res.writeHead(404).end()
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return { url: (repo) => `http://127.0.0.1:${port}/${repo}.git`, heard }
}

const basic = (user: string, secret: string) =>
  `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`

describe('reaching a repository with the forge’s credential', () => {
  it('clones and fetches a mirror with it, and never writes it in the mirror', async () => {
    const at = await forge()
    const root = tmp('tade-mirrors-')
    const credential = { user: 'x-access-token', secret: 'ghs_clone' }
    await expect(Mirror.ensure(root, 'acme/api', at.url('acme/api'), credential)).rejects.toThrow()
    expect(at.heard).toContain(basic('x-access-token', 'ghs_clone'))

    // A mirror already there, moved to the forge's address: its fetch carries it too.
    const ledger = mkrepo()
    ledger.commit('ledger', { 'a.ts': 'export const a = 1\n' })
    await Mirror.ensure(root, 'acme/ledger', ledger.root)
    const moved = await Mirror.ensure(root, 'acme/ledger', at.url('acme/ledger'), {
      user: 'x-access-token',
      secret: 'ghs_fetch',
    })
    await expect(moved.fetch()).rejects.toThrow()
    expect(at.heard).toContain(basic('x-access-token', 'ghs_fetch'))
    expect(await readFile(join(moved.dir, 'config'), 'utf8')).not.toContain('ghs_fetch')
  })

  it('fetches and pushes knowledge.git with what each is handed, asked at the moment', async () => {
    const at = await forge()
    const repo = await KnowledgeRepo.open(tmp('tade-knowledge-'))
    let asked = 0
    await repo.setRemote(at.url('acme/notes'), {
      fetch: async () => ({ user: 'x-access-token', secret: `ghs_read${++asked}` }),
      push: async () => ({ user: 'x-access-token', secret: 'ghs_write' }),
    })
    await expect(repo.fetchRemote()).rejects.toThrow()
    expect(at.heard).toContain(basic('x-access-token', 'ghs_read1'))
    await expect(repo.push('0'.repeat(40), 'main')).rejects.toThrow()
    expect(at.heard).toContain(basic('x-access-token', 'ghs_write'))
    expect(at.heard).not.toContain(basic('x-access-token', 'ghs_read2'))
    expect(await readFile(join(repo.dir, 'config'), 'utf8')).not.toContain('ghs_')
  })

  it('hands git nothing where it was handed nothing', async () => {
    const at = await forge()
    const repo = await KnowledgeRepo.open(tmp('tade-knowledge-'))
    await repo.setRemote(at.url('acme/notes'), { fetch: async () => null })
    await expect(repo.fetchRemote()).rejects.toThrow()
    expect(at.heard.length).toBeGreaterThan(0)
    expect(at.heard.every((one) => one === null)).toBe(true)
  })

  it('never asks the askpass program it was started with, given a credential or none', async () => {
    const at = await forge(true)
    const bin = tmp('tade-askpass-')
    const asked = join(bin, 'asked')
    const askpass = join(bin, 'askpass.sh')
    writeFileSync(askpass, `#!/bin/sh\necho "$1" >> '${asked}'\necho somebody\n`, { mode: 0o755 })
    vi.stubEnv('GIT_ASKPASS', askpass)
    vi.stubEnv('SSH_ASKPASS', askpass)
    try {
      const root = tmp('tade-mirrors-')
      await expect(Mirror.ensure(root, 'acme/open', at.url('acme/open'))).rejects.toThrow()
      const repo = await KnowledgeRepo.open(tmp('tade-knowledge-'))
      const credential = { user: 'x-access-token', secret: 'ghs_stale' }
      await repo.setRemote(at.url('acme/notes'), {
        fetch: async () => credential,
        push: async () => credential,
      })
      await expect(repo.fetchRemote()).rejects.toThrow()
      await expect(repo.push('0'.repeat(40), 'main')).rejects.toThrow()
    } finally {
      vi.unstubAllEnvs()
    }
    expect(existsSync(asked)).toBe(false)
    // Only what git was handed was ever sent: nothing where it was handed nothing.
    expect(new Set(at.heard)).toEqual(new Set([null, basic('x-access-token', 'ghs_stale')]))
  })
})
