import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Snapshot, Told, WebActing } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { placeOfferFor, relayedHome } from '../../src/wire/web-place.ts'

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
})
