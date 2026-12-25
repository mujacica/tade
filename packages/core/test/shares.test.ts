import {
  ConfigSchema,
  GUEST_ANSWERS,
  SHARE_DAYS,
  SHARE_DAYS_MOST,
  type ShareLine,
  sharesFrom,
  shareTitle,
  shareUntil,
  shareWidens,
  waitingItems,
} from '@tade/core'
import { describe, expect, it } from 'vitest'

const DAY = 24 * 60 * 60 * 1000
const what = { project: 'app', task: 'app/fix-login', document: 'plan.md', changes: false }
const made = (id: string, at: number, until: number): ShareLine => ({
  kind: 'made',
  id,
  digest: `d-${id}`,
  what,
  comments: true,
  at,
  until,
  by: 'you',
})
const comment = (id: string, cid: string, at: number): ShareLine => ({
  kind: 'commented',
  id,
  comment: { id: cid, at, name: 'Ana', passage: 'step two', words: 'why this?' },
})

describe('a link lasts', () => {
  it('a week unless somebody says otherwise, a day at least and a month at most', () => {
    expect(shareUntil(0, SHARE_DAYS)).toBe(7 * DAY)
    expect(shareUntil(0, 0)).toBe(7 * DAY)
    expect(shareUntil(0, -3)).toBe(DAY)
    expect(shareUntil(0, 90)).toBe(SHARE_DAYS_MOST * DAY)
  })

  it('is set in the config with those bounds', () => {
    expect(ConfigSchema.parse({}).shares).toEqual({ enabled: true, days: 7, comments: true })
    const over = ConfigSchema.safeParse({ shares: { days: 31 } })
    expect(over.success).toBe(false)
    expect(over.error?.issues[0]?.path).toEqual(['shares', 'days'])
  })
})

describe('the live shares', () => {
  it('are made, set, commented on and settled, oldest first', () => {
    const lines: ShareLine[] = [
      made('a', 0, 10 * DAY),
      made('b', 1, 10 * DAY),
      { kind: 'set', id: 'a', at: 2, comments: false },
      comment('b', 'c1', 3),
      comment('b', 'c2', 4),
      comment('b', 'c3', 5),
      { kind: 'settled', id: 'b', at: 6, upTo: 'c2', how: 'sent' },
    ]
    const live = sharesFrom(lines, 7)
    expect(live.map((one) => one.id)).toEqual(['a', 'b'])
    expect(live[0]?.comments).toBe(false)
    // Settled up to c2: only what came after it still waits.
    expect(live[1]?.waiting.map((one) => one.id)).toEqual(['c3'])
  })

  it('lose a reader the moment they are revoked or expire', () => {
    const lines: ShareLine[] = [
      made('a', 0, 2 * DAY),
      made('b', 0, 10 * DAY),
      { kind: 'revoked', id: 'b', at: 1, by: 'you' },
    ]
    expect(sharesFrom(lines, DAY).map((one) => one.id)).toEqual(['a'])
    expect(sharesFrom(lines, 2 * DAY)).toEqual([])
  })

  it('never throw over a line about a share that is not there', () => {
    expect(sharesFrom([comment('nobody', 'c', 1)], 2)).toEqual([])
  })
})

describe('what a share is called, and its comments in the Inbox', () => {
  it('names the document, the change, or both', () => {
    expect(shareTitle(what)).toBe('plan.md')
    expect(shareTitle({ ...what, document: null, changes: true })).toBe('fix-login’s changes')
    expect(shareTitle({ ...what, changes: true })).toBe('plan.md and fix-login’s changes')
  })

  it('is one item a share, in Tade’s words, with Send to agent and Dismiss', () => {
    const live = sharesFrom([made('a', 0, DAY), comment('a', 'c1', 5), comment('a', 'c2', 9)], 10)
    const items = waitingItems({ tasks: [], guests: live, now: 10 })
    expect(items).toHaveLength(1)
    const one = items[0]
    expect(one?.kind).toBe('guest')
    expect(one?.group).toBe('asks')
    expect(one?.key).toBe('guest:a')
    // What it waits on is up to the newest comment, so a later one is a new look.
    expect(one?.rev).toBe('c2')
    expect(one?.says).toBe('2 comments from a reader of plan.md')
    expect(one?.options).toEqual([...GUEST_ANSWERS])
    // The reader's words are on its card as material, never its title.
    expect(one?.brief).toContain('Ana on “step two”: “why this?”')
  })

  it('is nothing for a share nobody commented on', () => {
    expect(waitingItems({ tasks: [], guests: sharesFrom([made('a', 0, DAY)], 1), now: 1 })).toEqual(
      [],
    )
  })
})

describe('what widens a share', () => {
  it('is turning it on, letting readers write back, or longer links', () => {
    expect(shareWidens('shares.enabled', 'false', 'true')).toBe(true)
    expect(shareWidens('shares.enabled', 'true', 'false')).toBe(false)
    expect(shareWidens('shares.comments', 'true', 'true')).toBe(false)
    expect(shareWidens('shares.days', '7', '8')).toBe(true)
    expect(shareWidens('shares.days', '7', '7')).toBe(false)
    expect(shareWidens('shares.unknown', 'a', 'b')).toBe(true)
  })
})
