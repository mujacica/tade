import { describe, expect, it } from 'vitest'
import { attentionAfter, iconWith, noticeOf, titleSaid } from '../src/assets/attention.js'
import { REMIND_MS } from '../src/assets/inbox-attention.js'
import {
  NOTICE_STATUS as SERVER_STATUS,
  noticeStatus as serverNoticeStatus,
} from '../src/noticed.ts'
import { arrivals, PULSE_MS } from './uncalled-helpers.ts'

// The Inbox catching the person's eye: a pulse as something new arrives that
// then settles, the count in the title and on the icon, and a notification
// naming what came — and nothing of it for what was already there.

const one = (key: string, title = key, kind?: string) => ({
  key,
  title,
  ...(kind === undefined ? {} : { kind }),
})

describe('what arrived', () => {
  it('is nothing on the first look: arriving at the page is not news', () => {
    expect(arrivals(null, [one('a')])).toEqual([])
  })

  it('is what is new since the last look, and only that', () => {
    expect(arrivals([one('a')], [one('a'), one('b')])).toEqual([one('b')])
    expect(arrivals([one('a'), one('b')], [one('a')])).toEqual([])
  })
})

describe('the pulse', () => {
  it('starts as something arrives, holds for its length, then settles', () => {
    const first = attentionAfter(null, [one('a')], 1_000)
    expect(first.pulsing).toBe(false)
    const came = attentionAfter(first, [one('a'), one('b')], 2_000)
    expect(came).toMatchObject({ pulsing: true, until: 2_000 + PULSE_MS })
    expect(came.came).toEqual([one('b')])
    const later = attentionAfter(came, [one('a'), one('b')], 2_000 + PULSE_MS)
    expect(later.pulsing).toBe(false)
    expect(later.came).toEqual([])
  })

  it('carries the item’s kind through to its notification', () => {
    const first = attentionAfter(null, [one('a', 'A', 'asked')], 1_000)
    const came = attentionAfter(first, [one('a', 'A', 'asked'), one('b', 'B', 'approval')], 2_000)
    expect(came.came).toEqual([one('b', 'B', 'approval')])
  })

  it('is the shared rule’s: nothing while the Inbox is in front of you, and a softer reminder for what goes unseen', () => {
    const first = attentionAfter(null, [], 0)
    const looked = attentionAfter(first, [one('a')], 1_000, { looking: true })
    expect(looked).toMatchObject({ pulsing: false, came: [] })
    const unseen = attentionAfter(first, [one('a')], 1_000)
    expect(unseen.kind).toBe('arrival')
    const reminded = attentionAfter(unseen, [one('a')], 1_000 + REMIND_MS)
    expect(reminded).toMatchObject({ pulsing: true, kind: 'reminder', came: [] })
    // Seen, it asks nothing more.
    const seen = attentionAfter(reminded, [{ ...one('a'), seen: true }], 1_000 + 2 * REMIND_MS)
    expect(seen.pulsing).toBe(false)
  })

  it('does not start again for an item that was answered and went', () => {
    const held = attentionAfter(attentionAfter(null, [one('a')], 0), [], 10_000)
    expect(held).toMatchObject({ pulsing: false, came: [] })
  })
})

describe('the count', () => {
  it('is in the tab’s title while anything waits, and nothing of it while nothing does', () => {
    expect(titleSaid(0)).toBe('Tade')
    expect(titleSaid(3)).toBe('(3) Tade')
    expect(titleSaid(140)).toBe('(99+) Tade')
  })

  it('is on the icon as a data address with nothing from off the page, and no icon for none', () => {
    expect(iconWith(0)).toBeNull()
    const icon = decodeURIComponent(iconWith(7) ?? '')
    expect(icon.startsWith('data:image/svg+xml,<svg')).toBe(true)
    expect(icon).toContain('>7</text>')
    expect(icon.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:/)
    expect(decodeURIComponent(iconWith(250) ?? '')).toContain('>99</text>')
  })
})

describe('a notification', () => {
  it('leads with the first named item’s status, counts past three, and replaces the last one', () => {
    expect(noticeOf([])).toBeNull()
    expect(noticeOf([one('a', 'agent-name: Which plan?', 'asked')])).toEqual({
      title: 'Tade needs you',
      body: '[Question] agent-name: Which plan?',
      tag: 'tade-inbox',
    })
    const many = noticeOf([
      one('a', 'a', 'asked'),
      one('b', 'b', 'approval'),
      one('c', 'c', 'asked'),
      one('d', 'd', 'asked'),
      one('e', 'e', 'asked'),
    ])
    expect(many?.title).toBe('Tade needs you: 5 things')
    expect(many?.body).toBe('[Question] a, b, c, and 2 more')
  })

  it('keeps its copied status words and reminder rule equal to the server’s', () => {
    for (const kind of [...Object.keys(SERVER_STATUS), 'not-a-kind']) {
      expect(noticeOf([one('item', 'words', kind)])?.body).toBe(
        `[${serverNoticeStatus(kind, 'item')}] words`,
      )
    }
    const reminder = noticeOf([one('reminder:todo', 'A to-do', 'held')])
    expect(reminder?.body).toBe(`[${serverNoticeStatus('held', 'reminder:todo')}] A to-do`)
    expect(reminder?.body).toBe('[Reminder] A to-do')
  })
})
