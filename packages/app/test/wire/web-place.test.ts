import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Snapshot, Told, WebActing, WebAsking } from '@tade/web'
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
      epoch: 'e1',
      now: () => 1_000,
    })
    const answer = await offer.act('ipax', 'frobnicate', {}, '0123456789abcdef')
    expect(answer.refused).toMatch(/no verb frobnicate/)
    expect(told[0]).toMatchObject({ type: 'web_did', detail: { state: 'refused', via: 'ipax' } })
    // Nothing is reported before this machine has a projection to read it off.
    expect(offer.report()).toBeNull()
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
      epoch: 'e1',
      now: () => 1_000,
    })
    const words = 'What is the cart waiting on? key sk-live-secret'
    expect(await offer.tell('ipax', words, 'tellkey12345678', 'phone01')).toEqual({
      outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
      again: false,
      refused: null,
    })
    // As the device it came from, behind the server's name: never one paired here.
    expect(asked).toEqual([
      {
        said: words,
        from: { how: 'remote', device: relayedId('ipax', 'phone01') },
        through: 'ipax phone01',
      },
    ])
    // Once per key: the same words again are the first answer, other words refused.
    expect(await offer.tell('ipax', words, 'tellkey12345678', 'phone01')).toMatchObject({
      again: true,
    })
    expect((await offer.tell('ipax', 'other', 'tellkey12345678', 'phone01')).refused).toMatch(
      /other words/,
    )
    expect(asked).toHaveLength(1)
    // Written down with the server it came through, and never what was said.
    expect(told[0]).toMatchObject({
      type: 'web_asked',
      detail: { device: 'ipax/phone01', via: 'ipax', state: 'done' },
    })
    expect(JSON.stringify(told)).not.toContain('cart')
    // The window's refusal is said in its words, and the key stands: never said twice.
    refuse = 'the orchestrator is not running'
    expect((await offer.tell('ipax', 'hello', 'tellkey22345678', 'phone01')).refused).toBe(
      'the orchestrator is not running',
    )
    refuse = null
    expect((await offer.tell('ipax', 'hello', 'tellkey22345678', 'phone01')).refused).toMatch(
      /nothing says whether/,
    )
    expect(asked).toHaveLength(1)
  })
})
