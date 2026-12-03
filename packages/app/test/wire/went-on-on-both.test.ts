import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import {
  type ConversationFormat,
  derivedHex,
  OneConversation,
  SharedConversation,
} from '@tade/harnesses-core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { mintOwner } from '@tade/web'
import { describe, expect, it } from 'vitest'
import type { App } from '../../src/app.ts'
import { until, type Wired, windowUnderTest } from './harness.ts'

// Two real Tades, linked, whose one conversation went on on both while their
// link was never down (3 December): what is said of it is only what was seen.

const TOY: ConversationFormat = {
  read(line) {
    const entry = JSON.parse(line) as Record<string, unknown>
    return {
      kind: 'entry',
      id: String(entry.id),
      parent: (entry.parent as string | null) ?? null,
      at: String(entry.at),
      message: true,
      opens: entry.role === 'user',
      side: false,
      text: line,
    }
  },
  localised: (text) => text,
  copied: (text, to) => JSON.stringify({ ...JSON.parse(text), id: to.id, parent: to.parent }),
  marker: ({ id, parent, text, at }) => JSON.stringify({ role: 'user', id, parent, at, text }),
  pointer: () => null,
  header: () => null,
  idFor: (seed) => derivedHex(seed).slice(0, 12),
}

let written = 0

interface Side {
  one: OneConversation
  said: string[]
  ids(): string[]
  turn(name: string, entries: number, size: number): void
}

describe('a conversation that went on on two linked Tades', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()

  function thinks(wired: Wired, app: App): Side {
    const place = app.conversationPlace()
    const record = join(wired.home, 'record.jsonl')
    mkdirSync(wired.home, { recursive: true })
    const said: string[] = []
    const one = new OneConversation({
      shared: new SharedConversation({
        home: wired.home,
        me: place.me(),
        harness: 'toy',
        format: TOY,
        record,
        take: async (lines) => {
          if (lines.length > 0) appendFileSync(record, `${lines.join('\n')}\n`)
        },
      }),
      hub: () => place.hub(),
      reload: async () => {},
      say: (text) => said.push(text),
      warn: (text) => said.push(`warn: ${text}`),
      now: () => place.now(),
      clock: (at) => place.clock(at),
      pause: () => new Promise((resolve) => setTimeout(resolve, 1)),
    })
    place.use(one)
    const read = () =>
      readFileSync(record, { encoding: 'utf8', flag: 'a+' })
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: string; text: string })
    return {
      one,
      said,
      ids: () => read().map((entry) => entry.id),
      turn: (name, entries, size) => {
        for (let n = 0; n < entries; n++) {
          // Written one after another, so whichever turn is first is the one the other goes onto.
          const at = new Date(1_796_300_000_000 + written++ * 1_000).toISOString()
          const entry = {
            role: n === 0 ? 'user' : 'assistant',
            id: `${name}-${n}`,
            parent: n === 0 ? null : `${name}-${n - 1}`,
            at,
            text: 'x'.repeat(size),
          }
          appendFileSync(record, `${JSON.stringify(entry)}\n`)
        }
      },
    }
  }

  async function bothUp(): Promise<{ near: Side; far: Side }> {
    const port = await new Promise<number>((done) => {
      const look = createServer().listen(0, '127.0.0.1', () => {
        const address = look.address()
        const free = typeof address === 'object' && address !== null ? address.port : 0
        look.close(() => done(free))
      })
    })
    const session = await mintOwner(vps.home, { port, label: 'mac', from: '' }, Date.now())
    const seldom = { frameMs: 1_000, checkLastFrame: false }
    const there = await vps.start({
      ...seldom,
      config: ConfigSchema.parse({
        projects: { app: { root: vps.repo.root } },
        surfaces: { web: { enabled: true, port } },
      }),
    })
    const far = thinks(vps, there)
    const unpaired = { pair: () => Promise.reject(new Error('paired')), revoke: async () => {} }
    const table = new Map<string, ScriptedRemote>([['vps', { port, ...unpaired }]])
    const { device, cookie, csrf, host } = session
    const here = await mac.start({
      ...seldom,
      config: ConfigSchema.parse({
        projects: { app: { root: mac.repo.root } },
        remotes: { vps: { ssh: 'vps', tade: 'tade', device, session: cookie, csrf, host } },
      }),
      remoteLinks: { ssh: (options) => makeScriptedLink({ ...options, remotes: table }) },
    })
    const near = thinks(mac, here)
    await until('the vps linked', () => here.conversationPlace().hub()?.up === true, 30_000)
    return { near, far }
  }

  // What both hold, then a turn each written before either had the other's.
  async function fork(long: number): Promise<{ near: Side; far: Side }> {
    const { near, far } = await bothUp()
    await near.one.before(true)
    near.turn('first', 2, 20)
    await near.one.after()
    await far.one.before(true)
    near.turn('near', 2, 20)
    far.turn('far', 2, long)
    await far.one.after()
    await near.one.before(true)
    return { near, far }
  }

  it('says that both went on, and never that a link was down which was up throughout', async () => {
    const { near } = await fork(20)
    const told = near.said.filter((line) => line.includes('went on on both'))
    expect(told).toHaveLength(1)
    expect(told[0]).toMatch(/^This conversation went on on both .+ before each had all the other/)
    expect(told[0]).toMatch(/is now in it, after a marker, word for word\.$/)
    expect(near.said.join('\n')).not.toContain('could not reach')
    expect(near.ids()).toEqual(expect.arrayContaining(['near-1', 'far-1']))
    await near.one.after()
  }, 60_000)

  it('says that a turn was too long to copy in, rather than that all of it is there', async () => {
    const { near } = await fork(300 * 1024)
    const told = near.said.find((line) => line.includes('went on on both'))
    expect(told).toContain('but for the last turn, too long to copy in')
    await near.one.after()
  }, 60_000)

  it('begins a turn here only from the whole of the turn before it', async () => {
    const { near, far } = await bothUp()
    await near.one.before(true)
    near.turn('long', 30, 40 * 1024)
    const waiting = far.one.before(true)
    await until('the vps waits', () => far.said.some((line) => line.startsWith('Waiting:')))
    await near.one.after()
    await waiting
    expect(far.ids()).toEqual(near.ids())
    await far.one.after()
  }, 60_000)

  it('says that an answer was too big to send whole, and still lets go of the turn', async () => {
    const { near, far } = await bothUp()
    await near.one.before(true)
    near.turn('huge', 70, 48 * 1024)
    await near.one.after()
    expect(near.said.filter((line) => line.includes('too big to send to'))).toHaveLength(1)
    await far.one.before(false)
    expect(far.one.leased).toBe(true)
    await far.one.after()
  }, 60_000)

  it('begins its own next turn only once its last one was given and let go', async () => {
    const { near, far } = await bothUp()
    await near.one.before(true)
    near.turn('long', 30, 40 * 1024)
    const closing = near.one.after()
    await near.one.before(true)
    expect(near.one.leased).toBe(true)
    await closing
    // The late letting go of the last turn is not this one's.
    await expect(far.one.before(false)).rejects.toThrow('is answering')
    await near.one.after()
  }, 60_000)
})
