// A verb a Tade Server relayed down to this machine (`relayed.ts`): run by this
// machine's own table, `was` check and receipts, as if its own away view had
// been asked — and never carried on to another place.

import { describe, expect, it } from 'vitest'
import { Moved, type Outcome } from '../src/acting.ts'
import { Receipts } from '../src/receipts.ts'
import { carryRelayed, RELAY_REUSED, type RelayedOn } from '../src/relayed.ts'
import { actingStub, homeFor } from './harness.ts'

/** A park, as a phone at the server sent it for this machine, less `place`. */
const PARK = { task: 'shop/a', parked: true, was: 'r1', key: 'abcdefgh12345678', rev: 40 }

async function on(over: Partial<RelayedOn> = {}): Promise<RelayedOn & { parked: string[] }> {
  const parked: string[] = []
  const receipts = new Receipts({ home: await homeFor('relayed'), epoch: 'one' })
  await receipts.open()
  return {
    acting: actingStub({
      park: async (call, from): Promise<Outcome> => {
        parked.push(`${call.task} by ${from.how === 'remote' ? from.device : 'you'}`)
        return { did: true, rev: 'r2', said: 'parked' }
      },
    }),
    receipts,
    server: 'ipax',
    by: '0123456789abcdef',
    rev: 41,
    now: 1_000,
    parked,
    ...over,
  }
}

describe('a verb a server relayed down', () => {
  it('runs by this machine’s own table, once per key, by the device that pressed it', async () => {
    const ctx = await on()
    const first = await carryRelayed('park', PARK, ctx)
    expect(first).toMatchObject({
      outcome: { did: true, rev: 'r2', said: 'parked' },
      again: false,
      refused: null,
    })
    expect(first.did).toMatchObject({
      device: '0123456789abcdef',
      tool: 'park',
      task: 'shop/a',
      via: 'ipax',
    })
    const again = await carryRelayed('park', PARK, ctx)
    expect(again).toMatchObject({ outcome: { did: true }, again: true })
    expect(ctx.parked).toEqual(['shop/a by 0123456789abcdef'])
    // The same key for another act is refused, and nothing runs.
    expect(await carryRelayed('park', { ...PARK, task: 'shop/b' }, ctx)).toMatchObject({
      outcome: null,
      refused: RELAY_REUSED,
    })
    expect(ctx.parked).toHaveLength(1)
  })

  it('keeps a screen that moved on as an answer, in this machine’s words', async () => {
    const ctx = await on({
      acting: actingStub({
        park: () =>
          Promise.reject(new Moved('shop/a is parked now, which is not what you saw', 'p9')),
      }),
    })
    expect(await carryRelayed('park', PARK, ctx)).toMatchObject({
      outcome: { did: false, rev: 'p9', said: 'shop/a is parked now, which is not what you saw' },
      refused: null,
    })
  })

  it('refuses what its own away view would: no such verb, a bad body, an ancient screen', async () => {
    const ctx = await on()
    expect((await carryRelayed('frobnicate', PARK, ctx)).refused).toMatch(/no verb frobnicate/)
    expect((await carryRelayed('park', { ...PARK, extra: 1 }, ctx)).refused).toBe('malformed')
    expect((await carryRelayed('park', { ...PARK, rev: 1 }, ctx)).refused).toMatch(/look again/)
    expect((await carryRelayed('park', { ...PARK, rev: 99 }, ctx)).refused).toMatch(/look again/)
    expect(ctx.parked).toEqual([])
  })

  it('requires the linked server’s owner attestation before running or replaying reload', async () => {
    const reloaded: string[] = []
    const ctx = await on({
      acting: actingStub({
        reload: async (_call, from) => {
          reloaded.push(from.how === 'remote' ? from.device : 'local')
          return { did: true, rev: '0', said: 'reloading' }
        },
      }),
    })
    const body = {
      machine: 'here',
      was: '0',
      key: 'abcdefgh12345678',
      rev: 40,
      stops: 0,
      confirm: true,
    }
    expect(await carryRelayed('reload', body, ctx)).toMatchObject({
      outcome: null,
      refused: expect.stringMatching(/owner/),
    })
    expect(await carryRelayed('reload', { ...body, owner: true }, ctx)).toMatchObject({
      outcome: null,
      refused: 'malformed',
    })
    expect(await carryRelayed('reload', body, { ...ctx, owner: true })).toMatchObject({
      outcome: { did: true },
      again: false,
      refused: null,
    })
    expect(await carryRelayed('reload', body, { ...ctx, owner: true })).toMatchObject({
      outcome: { did: true },
      again: true,
    })
    expect(await carryRelayed('reload', body, ctx)).toMatchObject({
      outcome: null,
      refused: expect.stringMatching(/owner/),
    })
    expect(reloaded).toEqual([ctx.by])
  })

  it('requires the server’s owner attestation before removing a tool server, and replays it once', async () => {
    const removed: string[] = []
    const ctx = await on({
      acting: actingStub({
        delete: async (call, from) => {
          removed.push(`${call.name}:${call.was}:${from.how === 'remote' ? from.device : 'local'}`)
          return { did: true, rev: 'gone', said: 'removed' }
        },
      }),
    })
    const body = {
      machine: 'here',
      name: 'unsampled',
      was: 'r1',
      confirm: true,
      key: 'abcdefgh12345678',
      rev: 40,
    }
    expect(await carryRelayed('delete', body, ctx)).toMatchObject({
      outcome: null,
      refused: 'only a proven owner device may delete a tool server',
    })
    expect(await carryRelayed('delete', { ...body, owner: true }, ctx)).toMatchObject({
      outcome: null,
      refused: 'malformed',
    })
    expect(removed).toEqual([])
    expect(await carryRelayed('delete', body, { ...ctx, owner: true })).toMatchObject({
      outcome: { did: true, rev: 'gone' },
      again: false,
      refused: null,
    })
    expect(await carryRelayed('delete', body, { ...ctx, owner: true })).toMatchObject({
      outcome: { did: true },
      again: true,
    })
    expect(removed).toEqual([`unsampled:r1:${ctx.by}`])
  })

  it('is one hop: a body that names another place is never carried on', async () => {
    const ctx = await on()
    const answer = await carryRelayed('park', { ...PARK, place: 'lab' }, ctx)
    expect(answer.refused).toMatch(/never carried on/)
    expect(answer.did.state).toBe('refused')
    expect(ctx.parked).toEqual([])
  })
})
