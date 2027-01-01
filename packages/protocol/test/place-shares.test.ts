import { describe, expect, it } from 'vitest'
import { PICKS_WAIT_MS, SHARES_FRAME_MOST } from '../src/client.ts'
import { ClientFrame, MAX_FRAME, ServerFrame } from '../src/frames.ts'
import {
  PICK_MS,
  PickAsk,
  PLACE_PEOPLE_MOST,
  PLACE_SHARE_DAYS,
  PLACE_SHARE_DAYS_MOST,
  PLACE_SHARES_MOST,
  PlaceShare,
  SHARE_READS,
  SHARES_PER_FRAME,
  ShareAsk,
} from '../src/place.ts'

// A place's shares on its server (`place.ts`'s `shares`, `share`, `shared`):
// the frames are as big as a frame may be at the very worst, and what a reader
// may ask is a closed table that names nothing outside the share.

const widest = (n: number): PlaceShare => ({
  id: n.toString(16).padStart(16, '0'),
  digest: 'f'.repeat(64),
  task: `${'p'.repeat(200)}/${'t'.repeat(200)}`,
  document: 'd'.repeat(300),
  changes: true,
  comments: true,
  at: '2026-12-16T09:12:00.000Z',
  until: '2026-12-23T09:12:00.000Z',
})

describe('a place’s shares, put up', () => {
  it('fit a frame at their widest, as many as one frame carries', () => {
    expect(SHARES_FRAME_MOST).toBe(SHARES_PER_FRAME)
    const frame = {
      t: 'shares',
      shares: Array.from({ length: SHARES_PER_FRAME }, (_, n) => widest(n)),
      more: true,
    }
    expect(ClientFrame.parse(frame)).toEqual(frame)
    expect(new TextEncoder().encode(JSON.stringify(frame)).length).toBeLessThan(MAX_FRAME)
    expect(() => ClientFrame.parse({ ...frame, shares: [...frame.shares, widest(99)] })).toThrow()
  })

  it('keep the window’s own limits: how many, and how long', () => {
    expect([PLACE_SHARES_MOST, PLACE_SHARE_DAYS, PLACE_SHARE_DAYS_MOST]).toEqual([200, 7, 30])
  })

  it('carry a digest and never a token, and name a task as every surface does', () => {
    const one = widest(1)
    expect(() => PlaceShare.parse({ ...one, token: 'abc' })).toThrow()
    expect(() => PlaceShare.parse({ ...one, digest: 'abc' })).toThrow()
    expect(() => PlaceShare.parse({ ...one, task: '../etc' })).toThrow()
    expect(() => PlaceShare.parse({ ...one, task: 'shop' })).toThrow()
  })
})

describe('a reader’s read of a share, relayed down', () => {
  it('is one of a closed table and names nothing outside the share', () => {
    expect(SHARE_READS).toEqual([
      'shared document',
      'shared changes',
      'shared diff',
      'shared comment',
    ])
    const ask = {
      share: '0123456789abcdef',
      name: 'shared diff',
      query: 'path=a.ts',
      comment: null,
    }
    expect(ShareAsk.parse(ask)).toEqual(ask)
    expect(() => ShareAsk.parse({ ...ask, name: 'work' })).toThrow()
    expect(() => ShareAsk.parse({ ...ask, task: 'shop/b' })).toThrow()
    expect(() => ShareAsk.parse({ ...ask, share: 'shop/a' })).toThrow()
    const frame = { t: 'share', id: 's1', ask, by: 'link' }
    expect(ServerFrame.parse(frame)).toEqual(frame)
    const answer = { t: 'shared', id: 's1', body: '{}', refused: null }
    expect(ClientFrame.parse(answer)).toEqual(answer)
  })
})

describe('a place’s people on its server, for a share of its own', () => {
  it('fit a frame at their widest: as many people as one frame names, every one of them given it', () => {
    expect(PICKS_WAIT_MS).toBe(PICK_MS)
    // The widest name a frame carries: sixty characters each three bytes.
    const name = '名'.repeat(60)
    const id = (n: number) => `u_${String(n).padStart(32, '0')}`
    const frame = {
      t: 'people',
      id: 'p'.repeat(32),
      people: {
        people: Array.from({ length: PLACE_PEOPLE_MOST }, (_, n) => ({ id: id(n), name })),
        more: 9_999,
        given: Array.from({ length: PLACE_PEOPLE_MOST }, (_, n) => ({
          to: id(n),
          name,
          until: '2026-12-23T09:12:00.000Z',
        })),
        said: 's'.repeat(300),
      },
    }
    expect(ServerFrame.parse(frame)).toEqual(frame)
    expect(new TextEncoder().encode(JSON.stringify(frame)).length).toBeLessThan(MAX_FRAME)
    // And as a device's `share` is answered with them (`there`), the server named and its words twice.
    const acted = {
      t: 'acted',
      id: 'a'.repeat(32),
      outcome: { did: true, rev: '0'.repeat(16), said: 's'.repeat(300) },
      again: false,
      refused: null,
      there: { ...frame.people, server: '名'.repeat(100) },
    }
    expect(ServerFrame.parse(acted)).toEqual(acted)
    expect(new TextEncoder().encode(JSON.stringify(acted)).length).toBeLessThan(MAX_FRAME)
    const over = { ...frame.people, people: [...frame.people.people, { id: id(999), name }] }
    expect(() => ServerFrame.parse({ ...frame, people: over })).toThrow()
  })

  it('name a person by one line, and ask only of a share by its id and a person by theirs', () => {
    const one = { people: [{ id: 'u_2', name: 'Ana' }], more: 0, given: [], said: null }
    expect(() =>
      ServerFrame.parse({
        t: 'people',
        id: 'p1',
        people: { ...one, people: [{ id: 'u_2', name: 'A\nB' }] },
      }),
    ).toThrow()
    expect(PickAsk.parse({ share: '0123456789abcdef', to: null })).toEqual({
      share: '0123456789abcdef',
      to: null,
    })
    expect(() => PickAsk.parse({ share: '0123456789abcdef', to: 'anybody' })).toThrow()
    expect(() => PickAsk.parse({ share: 'shop/a', to: 'u_2' })).toThrow()
    expect(() => PickAsk.parse({ share: '0123456789abcdef', to: 'u_2', task: 'shop/b' })).toThrow()
    const ask = { t: 'pick', id: 'p1', ask: { share: '0123456789abcdef', to: 'u_2' } }
    expect(ClientFrame.parse(ask)).toEqual(ask)
  })
})
