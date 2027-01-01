import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Receipts } from '../src/receipts.ts'
import { carryShare, Made, type Sharing } from '../src/share-act.ts'
import { ShareStore } from '../src/share-store.ts'
import { documentShares, type WebSharing } from '../src/shared.ts'
import { BASE } from './harness.ts'

// A `tade/1` device's Share (`share-act.ts`): the page's own press, so what the page refuses is
// refused here in the same words, and nothing is made by a device the page would not let.

const NOW = Date.parse('2026-12-24T10:00:00Z')
const TASK = 'app/plan'
const HERE = { scheme: 'http', host: '127.0.0.1:4400', listener: 'loopback' } as const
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
  return { ctx, store, standing, sharing }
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
    { origin: { scheme: 'http', host: '192.168.1.4:4400', listener: 'public' } as const },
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
  expect(await said({ ...make, document: '../plan.md' }, 'c')).toContain('no document called')
  expect(await said({ key: '', press: 'revoke', id: '0'.repeat(16) }, 'd')).toBeTruthy()
  expect(store.live()).toEqual([])
  for (const body of [
    { ...make, task: 'plan' },
    { ...make, changes: true },
    { ...make, press: 'send' },
  ])
    expect((await carryShare({ ...body, key: 'e'.repeat(16) }, ctx)).refusal?.error).toBe(
      'malformed',
    )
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
