import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AgentOut,
  ShareStore,
  type Snapshot,
  type Told,
  type WebActing,
  type WebAsking,
  type WebDocuments,
  type WebSharing,
} from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { placeOfferFor, relayedHome, relayedId } from '../../src/wire/web-place.ts'

// This machine as a place on its linked servers' rails (`web-place.ts`): a
// verb a server relayed down runs by this machine's own table and its own
// receipts, every act is written in the journal with the server it came
// through, and nothing is reported before there is a projection to read.

/** The acting half as a Tade's would answer: every verb a call, recorded. */
function acting(ran: string[]): WebActing {
  return new Proxy({} as WebActing, {
    get: (_, verb: string) =>
      verb === 'unlocked'
        ? () => true
        : async (call: { task: string }) => {
            ran.push(`${verb} ${call.task}`)
            return { did: true, rev: 'r2', said: `${verb} done here` }
          },
  })
}

describe('this machine as a place', () => {
  it('answers a look a server relayed with its own away view’s answer, as the relayed device', async () => {
    const told: Told[] = []
    const looked: string[] = []
    const answer: AgentOut = {
      v: 1,
      task: 'shop/a',
      here: true,
      activity: [{ id: '7', at: '2026-12-16T09:12:00.000Z', kind: 'turn', said: 'a turn ended' }],
      earlier: null,
      screen: {
        lines: ['$ pnpm test', 'ok'],
        at: '2026-12-16T09:12:00.000Z',
        above: 0,
        cut: 0,
        taken: 1,
      },
      why: null,
      conversation: {
        rev: 'c9',
        turns: [
          {
            id: '1',
            at: null,
            kind: 'tool',
            text: null,
            tool: 'bash',
            outcome: 'ok',
            call: { brief: 'pnpm test', input: null, answered: 'none', id: null, answer: null },
          },
          {
            id: '2',
            at: null,
            kind: 'reply',
            text: { words: 'x'.repeat(5_000), more: false },
            tool: null,
            outcome: null,
            call: null,
          },
        ],
        before: '1',
        taken: 0,
      },
      unread: null,
    }
    let broken = false
    const offer = placeOfferFor({
      home: tmp('tade-web-place-'),
      name: () => 'laptop',
      own: () => null,
      acting: () => acting([]),
      asking: () => {
        throw new Error('nothing was said')
      },
      agent: (server, by, task, seen) => {
        if (broken) throw new Error('the lanes went away')
        looked.push(`${server} ${by} ${task} ${seen}`)
        return answer
      },
      log: async (line) => {
        told.push(line)
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    const seen = await offer.view('ipax', 'shop/a', 'c8', 'phone01')
    expect(looked).toEqual(['ipax phone01 shop/a c8'])
    expect(seen.refused).toBeNull()
    expect(seen.agent).toMatchObject({
      task: 'shop/a',
      here: true,
      screen: { lines: ['$ pnpm test', 'ok'], taken: 1 },
      conversation: { rev: 'c9', more: 0, earlier: true, taken: 0 },
    })
    // A call's one line crosses; a reply past the wire's cap is cut and says so.
    expect(seen.agent?.conversation?.turns?.[0]).toMatchObject({ tool: 'bash', brief: 'pnpm test' })
    expect(seen.agent?.conversation?.turns?.[1]?.text).toHaveLength(4_000)
    expect(seen.agent?.conversation?.turns?.[1]?.more).toBe(true)
    // What it has been doing stays on its page here: a look carries its screen and words.
    expect(JSON.stringify(seen.agent)).not.toContain('a turn ended')
    // A read: nothing is written down.
    expect(told).toEqual([])
    // What could not be read is said here, and the desk is told in words.
    broken = true
    const failed = await offer.view('ipax', 'shop/a', null, 'phone01')
    expect(failed).toEqual({ agent: null, refused: expect.stringMatching(/could not read/) })
    expect(told[0]).toMatchObject({ type: 'warning' })
  })

  it('runs a relayed verb once per key, writes it down with the server, and keeps its receipt apart', async () => {
    const home = tmp('tade-web-place-')
    const ran: string[] = []
    const told: Told[] = []
    const offer = placeOfferFor({
      home,
      name: () => 'laptop',
      own: () => ({ fresh: { rev: 41 } }) as Snapshot,
      acting: () => acting(ran),
      asking: () => {
        throw new Error('nothing was said')
      },
      log: async (line) => {
        told.push(line)
      },
      agent: () => {
        throw new Error('nothing was looked at')
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    const body = { task: 'shop/a', parked: true, was: 'r1', key: 'abcdefgh12345678', rev: 40 }
    expect(await offer.act('ipax', 'park', body, '0123456789abcdef')).toEqual({
      outcome: { did: true, rev: 'r2', said: 'park done here' },
      again: false,
      refused: null,
    })
    expect(await offer.act('ipax', 'park', body, '0123456789abcdef')).toMatchObject({ again: true })
    expect(ran).toEqual(['park shop/a'])
    expect(told[0]).toMatchObject({
      type: 'web_did',
      task: 'shop/a',
      detail: { device: '0123456789abcdef', tool: 'park', via: 'ipax' },
    })
    // Its receipts are its own, beside the away view's, never in them.
    expect(await readFile(join(relayedHome(home), 'web-acts.jsonl'), 'utf8')).toContain('park')
  })

  it('puts its shares on its server and answers a reader there by its own door, for that share alone', async () => {
    const home = tmp('tade-web-place-')
    const told: Told[] = []
    const store = new ShareStore({ home, now: () => 1_000 })
    const made = await store.make({
      what: { project: 'shop', task: 'shop/a', document: 'plan.md', changes: false },
      comments: true,
      days: 7,
      by: 'you',
    })
    if (!made.made) throw new Error('no share')
    const sharing: WebSharing = {
      store,
      standing: () => ({ enabled: true, days: 7, comments: true }),
      shareable: async () => null,
      send: async () => null,
    }
    const documents = {
      list: async () => ({ documents: [], all: 0, waiting: 0, from: 0, why: null }),
      piece: async () => ({
        row: null,
        words: '# Plan',
        from: 0,
        next: null,
        bytes: 6,
        file: 'f',
        why: null,
      }),
      picture: async () => ({ type: '', data: '', why: 'none' }),
    } as unknown as WebDocuments
    const offer = placeOfferFor({
      home,
      name: () => 'laptop',
      own: () => null,
      acting: () => acting([]),
      asking: () => {
        throw new Error('nothing was said')
      },
      agent: () => {
        throw new Error('nothing was looked at')
      },
      sharing: () => ({ sharing, documents, trees: undefined }),
      log: async (line) => {
        told.push(line)
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    expect(offer.shares?.().map((one) => one.id)).toEqual([made.share.id])
    let moved = 0
    const stop = offer.onShares?.(() => moved++)
    await store.set(made.share.id, false)
    expect(moved).toBe(1)
    stop?.()
    await store.set(made.share.id, true)
    expect(moved).toBe(1)
    const read = {
      share: made.share.id,
      name: 'shared document' as const,
      query: 'from=0',
      comment: null,
    }
    const doc = await offer.share?.('ipax', read, 'link')
    expect(JSON.parse(doc?.body ?? '{}').words).toBe('# Plan')
    // What is not shared is not read: its change, and anything of another share.
    expect(await offer.share?.('ipax', { ...read, name: 'shared changes' }, 'link')).toEqual({
      body: null,
      refused: 'no_such',
    })
    expect(await offer.share?.('ipax', { ...read, share: '0'.repeat(16) }, 'link')).toEqual({
      body: null,
      refused: 'no_such',
    })
    // A comment waits here, said in the journal with the server it came through and never its words.
    const comment = { name: 'Ana', passage: '', words: 'Ship it.' }
    expect(
      await offer.share?.('ipax', { ...read, name: 'shared comment', comment }, 'u_2'),
    ).toEqual({
      body: '{"kept":true}',
      refused: null,
    })
    expect(store.byId(made.share.id)?.waiting.map((one) => one.words)).toEqual(['Ship it.'])
    expect(told.at(-1)).toMatchObject({
      type: 'web_did',
      task: 'shop/a',
      detail: { device: 'u_2', tool: 'shared comment', state: 'kept', via: 'ipax' },
    })
    expect(JSON.stringify(told)).not.toContain('Ship it.')
  })

  it('says a refusal in words and writes that down too', async () => {
    const told: Told[] = []
    const offer = placeOfferFor({
      home: tmp('tade-web-place-'),
      name: () => 'laptop',
      own: () => null,
      acting: () => acting([]),
      asking: () => {
        throw new Error('nothing was said')
      },
      log: async (line) => {
        told.push(line)
      },
      agent: () => {
        throw new Error('nothing was looked at')
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    const answer = await offer.act('ipax', 'frobnicate', {}, '0123456789abcdef')
    expect(answer.refused).toMatch(/no verb frobnicate/)
    expect(told[0]).toMatchObject({ type: 'web_did', detail: { state: 'refused', via: 'ipax' } })
    // Nothing is reported before this machine has a projection to read it off.
    expect(offer.report()).toBeNull()
  })

  it('reuses a cleaned report until its projection or name moves', () => {
    let shot = {
      fresh: { rev: 1 },
      projects: [],
      tasks: [],
      chat: [],
    } as unknown as Snapshot
    let name = 'laptop'
    let labels: readonly string[] | null = null
    const offer = placeOfferFor({
      home: tmp('tade-web-place-'),
      name: () => name,
      own: () => shot,
      labels: () => labels,
      acting: () => acting([]),
      asking: () => {
        throw new Error('nothing was said')
      },
      log: async () => {},
      agent: () => {
        throw new Error('nothing was looked at')
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    // The five-second report poll must not project and clean an unchanged snapshot again.
    const first = offer.report()
    expect(offer.report()).toBe(first)
    // Labels are not in the projection's revision, so they are still read every time.
    labels = ['one']
    expect(offer.report()).toMatchObject({ labels: ['one'] })
    labels = ['two']
    expect(offer.report()).toMatchObject({ labels: ['two'] })
    labels = null
    expect(offer.report()).toBe(first)
    name = 'desktop'
    expect(offer.report()).toMatchObject({ name: 'desktop' })
    shot = { ...shot, fresh: { ...shot.fresh, rev: 2 } }
    expect(offer.report()).toMatchObject({ rev: 2 })
  })

  it('hands the person’s words to its orchestrator as theirs, once per key, and never the words in the journal', async () => {
    const home = tmp('tade-web-place-')
    const told: Told[] = []
    const asked: { said: string; from: unknown; through: string }[] = []
    let refuse: string | null = null
    const asking = (server: string, by: string): WebAsking => ({
      unlocked: () => true,
      ask: async (call, from) => {
        if (refuse !== null) throw new Error(refuse)
        asked.push({ said: call.said, from, through: `${server} ${by}` })
        return { did: true, rev: 'c1', said: 'Tade is answering' }
      },
      stop: async () => ({ did: false, rev: 'c1', said: 'nothing to stop' }),
    })
    const offer = placeOfferFor({
      home,
      name: () => 'laptop',
      own: () => null,
      acting: () => acting([]),
      asking,
      log: async (line) => {
        told.push(line)
      },
      agent: () => {
        throw new Error('nothing was looked at')
      },
      epoch: 'e1',
      now: () => 1_000,
    })
    const words = 'What is the cart waiting on? key sk-live-secret'
    expect(await offer.tell('ipax', words, 'tellkey12345678', '0123456789abcdef')).toEqual({
      outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
      again: false,
      refused: null,
    })
    // As the device it came from, behind the server's name: never one paired here.
    expect(asked).toEqual([
      {
        said: words,
        from: { how: 'remote', device: relayedId('ipax', '0123456789abcdef') },
        through: 'ipax 0123456789abcdef',
      },
    ])
    // Once per key: the same words again are the first answer, other words refused.
    expect(await offer.tell('ipax', words, 'tellkey12345678', '0123456789abcdef')).toMatchObject({
      again: true,
    })
    expect(
      (await offer.tell('ipax', 'other', 'tellkey12345678', '0123456789abcdef')).refused,
    ).toMatch(/other words/)
    expect(asked).toHaveLength(1)
    // Written down with the server it came through, and never what was said.
    expect(told[0]).toMatchObject({
      type: 'web_asked',
      detail: { device: 'ipax/0123456789abcdef', via: 'ipax', state: 'done' },
    })
    expect(JSON.stringify(told)).not.toContain('cart')
    // The window's refusal is said in its words, and the key stands: never said twice.
    refuse = 'the orchestrator is not running'
    expect((await offer.tell('ipax', 'hello', 'tellkey22345678', '0123456789abcdef')).refused).toBe(
      'the orchestrator is not running',
    )
    refuse = null
    expect(
      (await offer.tell('ipax', 'hello', 'tellkey22345678', '0123456789abcdef')).refused,
    ).toMatch(/nothing says whether/)
    expect(asked).toHaveLength(1)
  })
})
