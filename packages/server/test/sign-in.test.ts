import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import type { NodeSession } from '@tade/protocol/serve'
import { afterAll, describe, expect, it } from 'vitest'
import { localNode, type SignInAsk, SignIns } from '../src/sign-in.ts'

// The desk's half of signing the owner in to a subscription in a box (design
// §10.2 step 5): a handle the server mints, good once, for its owner, for ten
// minutes, carried to this machine's node. The node is a fake that answers
// the two verbs as `@tade/node` does; the node's own half, with a fake of
// `claude setup-token` in a box, is `packages/node/test/sign-in.test.ts`.

const dir = mkdtempSync(join(tmpdir(), 'tade-server-sign-in-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function fakeNode() {
  const asked: Array<{ verb: string; body: unknown; ms: number | undefined }> = []
  const ask = (async (verb: string, body: unknown, ms?: number) => {
    asked.push({ verb, body, ms })
    if (verb === 'sign-in')
      return { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/authorize?x=1' }
    if ((body as { code: string }).code === 'good#s') return { kept: 'subscription' }
    throw new Error('claude setup-token ended (1) before a token: OAuth error')
  }) as SignInAsk
  return { ask, asked }
}

describe('a sign-in from the desk', () => {
  it('hands the owner the node’s link, and carries their code back once', async () => {
    const node = fakeNode()
    const signIns = new SignIns({ node: async () => node.ask })
    const begun = await signIns.begin('u_owner', 'claude-code')
    expect(begun.link).toBe('https://claude.ai/oauth/authorize?x=1')
    expect(begun.handle).toMatch(/^[A-Za-z0-9_-]{24}$/)
    // The handle is the server's, never the node's box.
    expect(begun.handle).not.toContain('signin-')
    expect(node.asked[0]).toEqual({
      verb: 'sign-in',
      body: { harness: 'claude-code', person: null },
      ms: 120_000,
    })
    expect(await signIns.code('u_owner', begun.handle, 'good#s')).toEqual({ kept: 'subscription' })
    expect(node.asked[1]).toMatchObject({
      verb: 'sign-in-code',
      body: { id: 'signin-0123456789ab', code: 'good#s' },
    })
    // Good once.
    await expect(signIns.code('u_owner', begun.handle, 'good#s')).rejects.toThrow('begin again')
  })

  it('begins a team member’s own seat, for the node to keep as theirs', async () => {
    const node = fakeNode()
    const signIns = new SignIns({ node: async () => node.ask })
    await signIns.begin('u_2', 'claude-code', 'u_2')
    expect(node.asked[0]?.body).toEqual({ harness: 'claude-code', person: 'u_2' })
  })

  it('says where a sign-in being finished is, only while it is, and only to whoever began it', async () => {
    const asked: Array<{ verb: string; body: unknown }> = []
    let finish: (kept: { kept: string }) => void = () => {}
    const ask = (async (verb: string, body: unknown) => {
      asked.push({ verb, body })
      if (verb === 'sign-in')
        return { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/authorize?x=1' }
      if (verb === 'sign-in-state') return { stage: 'checking', ms: 2_000, within: 60_000 }
      return new Promise<{ kept: string }>((resolve) => {
        finish = resolve
      })
    }) as SignInAsk
    const signIns = new SignIns({ node: async () => ask })
    const begun = await signIns.begin('u_owner', 'claude-code')
    // Nothing is finishing yet: the code has not come back.
    await expect(signIns.state('u_owner', begun.handle)).rejects.toThrow('nothing is finishing')
    const finishing = signIns.code('u_owner', begun.handle, 'good#s')
    expect(await signIns.state('u_owner', begun.handle)).toEqual({
      stage: 'checking',
      ms: 2_000,
      within: 60_000,
    })
    expect(asked.at(-1)).toEqual({ verb: 'sign-in-state', body: { id: 'signin-0123456789ab' } })
    await expect(signIns.state('u_other', begun.handle)).rejects.toThrow('nothing is finishing')
    finish({ kept: 'subscription' })
    expect(await finishing).toEqual({ kept: 'subscription' })
    // Over: its stage is nobody's to ask any more.
    await expect(signIns.state('u_owner', begun.handle)).rejects.toThrow('nothing is finishing')
  })

  it('carries the node’s words back, and nobody else’s handle and no late one is carried at all', async () => {
    const node = fakeNode()
    let now = 1_000
    const signIns = new SignIns({ node: async () => node.ask, clock: () => now })
    const refused = await signIns.begin('u_owner', 'claude-code')
    await expect(signIns.code('u_owner', refused.handle, 'stale#s')).rejects.toThrow('OAuth error')

    const theirs = await signIns.begin('u_owner', 'claude-code')
    await expect(signIns.code('u_other', theirs.handle, 'good#s')).rejects.toThrow('begin again')
    const late = await signIns.begin('u_owner', 'claude-code')
    now += 10 * 60_000
    await expect(signIns.code('u_owner', late.handle, 'good#s')).rejects.toThrow('begin again')
    // Neither reached the node.
    expect(node.asked.filter((one) => one.verb === 'sign-in-code')).toHaveLength(1)
  })

  it('says why there is no node to sign in from, in the words it was given', async () => {
    const signIns = new SignIns({ node: async () => 'the node is running, but refused' })
    await expect(signIns.begin('u_owner', 'claude-code')).rejects.toThrow(
      'the node is running, but refused',
    )
    const unsaid = new SignIns({ node: async () => null })
    await expect(unsaid.begin('u_owner', 'claude-code')).rejects.toThrow('not connected')
  })

  it('says so where the node went between the link and the code, and its handle is spent', async () => {
    const node = fakeNode()
    let linked = true
    const signIns = new SignIns({ node: async () => (linked ? node.ask : null) })
    const begun = await signIns.begin('u_owner', 'claude-code')
    linked = false
    await expect(signIns.code('u_owner', begun.handle, 'good#s')).rejects.toThrow(
      'the sign-in begun on it went with it',
    )
    linked = true
    await expect(signIns.code('u_owner', begun.handle, 'good#s')).rejects.toThrow('begin again')
    expect(node.asked.filter((one) => one.verb === 'sign-in-code')).toEqual([])
  })

  it('holds at most four sign-ins, letting go of the late ones and then the oldest', async () => {
    const node = fakeNode()
    let now = 1_000
    const signIns = new SignIns({ node: async () => node.ask, clock: () => now })
    const late = await signIns.begin('u_owner', 'claude-code')
    now += 10 * 60_000
    const held = []
    for (let i = 0; i < 5; i++) held.push(await signIns.begin('u_owner', 'claude-code'))
    // The fifth let go of the oldest one still in time; the late one went first.
    await expect(signIns.code('u_owner', late.handle, 'good#s')).rejects.toThrow('begin again')
    await expect(signIns.code('u_owner', held[0]?.handle ?? '', 'good#s')).rejects.toThrow(
      'begin again',
    )
    for (const one of held.slice(1))
      expect(await signIns.code('u_owner', one.handle, 'good#s')).toEqual({ kept: 'subscription' })
  })
})

describe('this machine’s node', () => {
  it('is the linked one whose device the node’s home says, and says why where there is none', async () => {
    const nodeHome = join(dir, 'node')
    const session = {
      device: 'd_local',
      ask: async () => ({ id: 'x', link: 'y' }),
    } as unknown as NodeSession
    const of = (device: string) => (device === 'd_local' ? session : null)
    expect(await localNode(null, of)).toContain('TADE_NODE_HOME')
    expect(await localNode(nodeHome, of)).toContain('is not linked to this server')
    await keepLinked(join(nodeHome, 'master'), {
      name: 'ipax',
      url: 'http://127.0.0.1:7480',
      device: 'd_local',
      user: 'u_owner',
      key: makeDeviceKey(),
      linked: '2026-12-09T00:00:00Z',
    })
    const ask = await localNode(nodeHome, of)
    if (typeof ask !== 'function') throw new Error(`no node: ${ask}`)
    expect(await ask('sign-in', {})).toEqual({ id: 'x', link: 'y' })
    // Linked and not connected: nothing it asked was refused, so it is not running.
    const none = await localNode(nodeHome, () => null)
    expect(none).toContain('start tade-node')
    expect(none).not.toContain('is running')
    // Running and refused — ipax: "start tade-node" was the wrong thing to say to a node that was.
    const now = 1_000_000
    const refused = (device: string) => (device === 'd_local' ? now - 30_000 : null)
    const said = await localNode(
      nodeHome,
      () => null,
      refused,
      () => now,
    )
    expect(said).toContain('is running, but this server refuses its sessions')
    expect(said).toContain(join(nodeHome, 'master', 'device.json'))
    expect(said).not.toContain(': start tade-node')
    // A refusal long past is no evidence it is running now.
    expect(
      await localNode(
        nodeHome,
        () => null,
        refused,
        () => now + 10 * 60_000,
      ),
    ).toContain('start tade-node')
  })
})
