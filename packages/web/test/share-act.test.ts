import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Receipts, receiptsPath } from '../src/receipts.ts'
import { carryShare, Made, type Sharing } from '../src/share-act.ts'
import { ShareStore } from '../src/share-store.ts'
import { documentShares, type WebSharing } from '../src/shared.ts'
import { BASE } from './harness.ts'

// A `tade/1` device's Share (`share-act.ts`): the page's own press, so what the page refuses is
// refused here in the same words, and nothing is made by a device the page would not let.

const NOW = Date.parse('2026-12-24T10:00:00Z')
const TASK = 'app/plan'
const HERE = { scheme: 'http', host: '127.0.0.1', listener: 'loopback' } as const
const make = { key: 'k'.repeat(16), press: 'make', task: TASK, document: 'plan.md' }

async function held(over: Partial<Sharing> = {}) {
  const home = tmp('tade-share-act-')
  const standing = { enabled: true, days: 7, comments: true }
  const store = new ShareStore({ home, now: () => NOW })
  const sharing: WebSharing = {
    store,
    standing: () => standing,
    shareable: async (what) =>
      what.task === TASK && what.project === 'app' && what.document === 'plan.md'
        ? null
        : `${what.task} has no document called ${what.document}.`,
    send: async () => null,
  }
  const receipts = new Receipts({ home, epoch: 'one' })
  await receipts.open()
  const ctx: Sharing = {
    sharing,
    base: 'https://tade.example.com',
    made: new Made(),
    receipts,
    surface: BASE,
    origin: HERE,
    clear: false,
    device: '0123456789abcdef',
    now: NOW,
    request: 'r1',
    ...over,
  }
  return { ctx, store, standing, sharing, home }
}

it('makes a link with acting off, as the page does, and says it once more for the same key', async () => {
  const { ctx, store } = await held()
  expect(ctx.surface.acting).toBe(false)
  const made = await carryShare(make, ctx)
  expect(made.body).toMatchObject({ did: true })
  expect(made.made?.link).toMatch(/^https:\/\/tade\.example\.com\/s#\S+$/)
  const again = await carryShare(make, ctx)
  expect(again.did.why).toBe('already done')
  expect(again.made).toEqual(made.made)
  expect(store.live()).toHaveLength(1)
  // A machine started again has the digest alone: said, and no second link made.
  const later = await carryShare(make, { ...ctx, made: new Made() })
  expect(later.made).toBeNull()
  expect(later.body?.said).toContain('said only once')
  expect(store.live()).toHaveLength(1)
  // The key is its own act's: the same one for another document is refused.
  const other = await carryShare({ ...make, document: 'b.md' }, ctx)
  expect(other.refusal?.error).toBe('reused')
})

it('is refused in words to a device that may not share, and makes nothing', async () => {
  for (const over of [
    { clear: true },
    { origin: { scheme: 'http', host: '192.168.1.4', listener: 'public' } as const },
    { sharing: undefined },
  ]) {
    const { ctx, store } = await held(over)
    const got = await carryShare(make, ctx)
    expect(got.body).toBeNull()
    expect(got.made).toBeNull()
    expect(got.refusal?.error).toBe('locked')
    expect(got.refusal?.said).toMatch(/may not share|keeps no share links/)
    await store.open()
    expect(store.live()).toEqual([])
  }
})

it('makes none while shares are off, past the most, or of what is not that task’s', async () => {
  const { ctx, store, standing } = await held()
  const said = async (body: object, key: string) => {
    const got = await carryShare({ ...body, key: key.repeat(16) }, ctx)
    expect(got.made).toBeNull()
    expect(got.body?.did).toBe(false)
    return String(got.body?.said)
  }
  standing.enabled = false
  expect(await said(make, 'a')).toMatch(/off|Settings/i)
  standing.enabled = true
  expect(await said({ ...make, document: 'theirs.md' }, 'b')).toContain('no document called')
  expect(await said({ key: '', press: 'revoke', id: '0'.repeat(16) }, 'd')).toBeTruthy()
  expect(store.live()).toEqual([])
  for (const body of [
    { ...make, task: 'plan' },
    { ...make, document: '../plan.md' },
    { ...make, changes: true },
    { ...make, press: 'send' },
  ])
    expect((await carryShare({ ...body, key: 'e'.repeat(16) }, ctx)).refusal?.error).toBe(
      'malformed',
    )
})

it('switches one between read-only and commenting, in the page’s own words', async () => {
  const { ctx, store } = await held()
  const id = (await carryShare(make, ctx)).made?.id ?? ''
  const set = { key: 's'.repeat(16), press: 'set', id, comments: false }
  const got = await carryShare(set, ctx)
  expect(got.body).toEqual({ did: true, rev: id, said: 'Read-only now.' })
  expect(got.did).toMatchObject({ tool: 'share set', about: id, state: 'Read-only now.' })
  expect(store.byId(id)?.comments).toBe(false)
  const back = await carryShare({ ...set, key: 't'.repeat(16), comments: true }, ctx)
  expect(back.body?.said).toBe('Readers may comment.')
  // A repeat is answered from the record and switches nothing back.
  expect((await carryShare(set, ctx)).did.why).toBe('already done')
  expect(store.byId(id)?.comments).toBe(true)
  const gone = await carryShare({ ...set, key: 'u'.repeat(16), id: '0'.repeat(16) }, ctx)
  expect(gone.body).toMatchObject({ did: false, said: 'That link has expired or was revoked.' })
})

it('lists the linked server’s people and hands a link to one once, never writing the link', async () => {
  const { ctx, sharing, home } = await held()
  const asked: (string | null)[] = []
  const given: { to: string; name: string; until: string }[] = []
  sharing.picksAt = () => 'ipax'
  sharing.people = async (_id, to) => {
    asked.push(to)
    const known = to === 'u_2'
    if (known) given.push({ to, name: 'Ana', until: '2026-12-31T10:00:00.000Z' })
    const words = known ? 'Shared with Ana.' : 'That person does not use this server now.'
    return {
      people: [{ id: 'u_2', name: 'Ana' }],
      more: 3,
      given: [...given],
      said: to === null ? null : words,
    }
  }
  const made = (await carryShare(make, ctx)).made
  const look = { key: 'l'.repeat(16), press: 'people', id: made?.id, to: null }
  const people = await carryShare(look, ctx)
  expect(people.body).toMatchObject({ did: true })
  const seen = { server: 'ipax', people: [{ id: 'u_2', name: 'Ana' }], more: 3, given: [] }
  expect(people.there).toEqual({ ...seen, said: null })
  const hand = { ...look, key: 'h'.repeat(16), to: 'u_2' }
  const handed = await carryShare(hand, ctx)
  expect(handed.body).toMatchObject({ did: true, said: 'Shared with Ana.' })
  expect(handed.did).toMatchObject({ tool: 'share people', about: made?.id })
  expect(handed.there?.given.map((one) => one.to)).toEqual(['u_2'])
  // The same key looks again and hands nothing again.
  const again = await carryShare(hand, ctx)
  expect(again.did.why).toBe('already done')
  expect(again.there).toEqual(handed.there)
  expect(asked).toEqual([null, 'u_2', null])
  const nobody = await carryShare({ ...hand, key: 'x'.repeat(16), to: 'u_9' }, ctx)
  expect(nobody.body).toMatchObject({
    did: false,
    said: 'That person does not use this server now.',
  })
  const token = made?.link.split('#')[1] ?? 'no link'
  expect(await readFile(receiptsPath(home), 'utf8')).not.toContain(token)
  expect(JSON.stringify([people, handed, again, nobody])).not.toContain(token)
})

it('says why nobody can be picked: no such server, one that does not answer, or no device to', async () => {
  const { ctx, sharing } = await held()
  const id = (await carryShare(make, ctx)).made?.id
  const go = (key: string, over: Partial<Sharing> = {}) =>
    carryShare({ key: key.repeat(16), press: 'people', id, to: 'u_2' }, { ...ctx, ...over })
  const none = await go('a')
  expect(none.there).toBeNull()
  expect(none.body).toMatchObject({
    did: false,
    said: 'No Tade Server that hands shares to its people is linked.',
  })
  sharing.picksAt = () => 'ipax'
  sharing.people = async () => {
    throw new Error('it is not linked right now')
  }
  const silent = await go('b')
  expect(silent.there).toBeNull()
  expect(silent.body?.said).toBe('ipax did not answer: it is not linked right now')
  expect((await go('c', { clear: true })).refusal?.error).toBe('locked')
})

it('takes one back by its id, and reads which a document has, never the link', async () => {
  const { ctx, sharing, standing } = await held()
  const made = await carryShare(make, ctx)
  const what = { task: TASK, document: 'plan.md' }
  const look = await documentShares(what, sharing)
  expect(look).toMatchObject({ cannot: null, days: 7, comments: true })
  expect(look.shares.map((one) => one.id)).toEqual([made.made?.id])
  expect(JSON.stringify(look)).not.toContain(made.made?.link.split('#')[1])
  expect((await documentShares({ ...what, document: 'b.md' }, sharing)).shares).toEqual([])
  const back = { key: 'r'.repeat(16), press: 'revoke', id: made.made?.id }
  expect((await carryShare(back, ctx)).body).toMatchObject({ did: true })
  expect((await documentShares(what, sharing)).shares).toEqual([])
  standing.enabled = false
  expect((await documentShares(what, sharing)).cannot).toBeTruthy()
})
