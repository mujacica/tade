import { describe, expect, it } from 'vitest'
import { SHARES_FRAME_MOST } from '../src/client.ts'
import { ClientFrame, MAX_FRAME, ServerFrame } from '../src/frames.ts'
import {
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
