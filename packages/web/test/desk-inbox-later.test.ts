// The Inbox decided fast and left for later, on the page: the card's keys
// (`y`, `l` and its choices), what a row says once it is left for later or is
// back, what followed an answer, and the `later` verb's body — the window's
// DECISIONS (`view/decisions.ts`, `wire/decisions.ts`) drawn the same way.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import type { Row } from '../src/assets/next/folds.js'
import {
  answeredRows,
  followedSaid,
  inboxOf,
  kindOf,
  LATER_CHOICES,
  laterWhen,
  needCount,
  itemRev as pageRev,
  seenIn,
} from '../src/assets/next/inbox.js'
import { HOME } from '../src/assets/next/place.js'
import { itemRev } from '../src/presses.ts'
import { NOW } from './fixtures.ts'

const keyOf = (id: string) => `\u001f${id}`

const asked = (over: Record<string, unknown> = {}): Row =>
  ({
    kind: 'asked',
    key: keyOf('asked:q1'),
    id: null,
    project: '',
    name: 'Which?',
    group: 'need',
    task: null,
    queued: null,
    at: NOW - 60_000,
    what: '',
    folded: 'asks',
    waiting: {
      key: 'asked:q1',
      rev: 'person:q1',
      asked: 'q1',
      options: ['A tile', 'A page'],
      recommended: 1,
      says: { words: 'Which?' },
      later: null,
      returned: false,
    },
    ...over,
  }) as Row

describe('left for later, as the Inbox draws it', () => {
  it('is a LATER group of its own at the foot, quiet, and counted nowhere', () => {
    const away = asked({
      key: keyOf('asked:q2'),
      folded: 'later',
      waiting: { ...asked().waiting, key: 'asked:q2', later: { at: NOW, until: null } },
    })
    const rows = [asked(), away]
    const sections = inboxOf(rows, HOME, seenIn(new Map(), rows, NOW), NOW)
    expect(sections.map((one) => [one.key, one.open, one.rows.length])).toEqual([
      ['asks', true, 1],
      ['later', false, 1],
    ])
    expect(needCount(rows)).toBe(1)
    expect(kindOf(away)).toMatchObject({ glyph: '◷', said: 'left for later · asks you' })
  })

  it('says it is back from later by itself, marked as the window marks it', () => {
    const back = asked({ waiting: { ...asked().waiting, returned: true } })
    expect(kindOf(back).said).toBe('↺ back from later · asks you')
  })

  it('says when it comes back in the fewest words, by the local clock', () => {
    const now = new Date(2026, 11, 18, 16, 30).getTime()
    expect(laterWhen(null, now)).toBe('when it changes')
    expect(laterWhen(now + 40 * 60_000, now)).toBe('in 40m')
    expect(laterWhen(new Date(2026, 11, 18, 19, 0).getTime(), now)).toBe('at 19:00')
    expect(laterWhen(new Date(2026, 11, 19, 9, 0).getTime(), now)).toBe('tomorrow 9:00')
    expect(laterWhen(new Date(2026, 11, 21, 9, 0).getTime(), now)).toBe('Mon 9:00')
  })

  it('offers the window’s four choices, in its order', () => {
    expect(LATER_CHOICES.map((one) => one.when)).toEqual(['hour', 'morning', 'monday', 'changes'])
  })

  it('names the item by the same short rev the machine reads it at', () => {
    for (const rev of ['person:q1', `${NOW}:orchestrator:q1:back:${NOW}`, '']) {
      expect(pageRev(rev)).toBe(itemRev(rev))
    }
    expect(itemRev('a')).not.toBe(itemRev('b'))
  })
})

describe('what followed an answer', () => {
  it('is said after who answered, or as nothing done yet, or not at all', () => {
    expect(
      followedSaid({ lines: ['told its agent', 'queued next (waits)'], nothingYet: false }),
    ).toBe('→ told its agent · queued next (waits)')
    expect(followedSaid({ lines: [], nothingYet: true })).toBe('◌ nothing done yet')
    expect(followedSaid({ lines: [], nothingYet: false })).toBe('')
    expect(followedSaid(undefined)).toBe('')
    const [one] = answeredRows(
      {
        waiting: [],
        answered: [
          {
            key: 'asked:q1',
            kind: 'asked',
            task: 'app/plan',
            says: { words: 'Which?' },
            answer: { words: 'A page' },
            by: 'person',
            device: null,
            at: NOW,
            mine: true,
            said: null,
            followed: { lines: ['told its agent'], nothingYet: false },
          },
        ],
      },
      keyOf,
      NOW,
    )
    expect(one).toMatchObject({ what: 'A page · you', followed: '→ told its agent' })
  })
})

describe('the card’s keys and Later, on the page', () => {
  const was = {
    document: Reflect.get(globalThis, 'document'),
    match: Reflect.get(globalThis, 'matchMedia'),
  }

  beforeEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: new StillDocument(),
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', () => ({ matches: true }))
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: was.document,
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', was.match)
  })

  async function cardWith(row: Row = asked()) {
    const { inboxCardOf } = await import('../src/assets/next/inbox-card.js')
    const posted: [string, Record<string, unknown>][] = []
    const ctx = {
      ask: async (_m: string, path: string, body: Record<string, unknown>) => {
        posted.push([path, body])
        return { status: 200, body: { said: 'Done.' } }
      },
      sentence: () => 'Done.',
      announce: () => {},
      session: () => ({ device: 'one' }),
      revOf: () => 0,
      back: () => {},
    }
    const card = inboxCardOf(ctx, { step: () => {}, answered: () => {} })
    card.update({ row, queue: [row], now: NOW, machine: '' })
    const node = card.node as StillElement
    const settled = () => new Promise((done) => setTimeout(done, 0))
    const foot = () => (node.querySelector('.icard-keys') as StillElement).textContent
    return { card, node, posted, settled, foot }
  }

  it('takes Tade’s recommendation with y, and says the keys at its foot', async () => {
    const at = await cardWith()
    expect(at.foot()).toBe('1–2 pick · y recommended · j/k next · l later · r answer in words')
    at.card.recommended()
    await at.settled()
    expect(at.posted).toEqual([
      ['/api/act/question', expect.objectContaining({ id: 'q1', picked: 1 })],
    ])
  })

  it('puts Later’s choices up with l, and leaves it until the one picked by its number', async () => {
    const at = await cardWith()
    const whens = at.node.querySelector('.icard-later') as StillElement
    expect(whens.hidden).toBe(true)
    at.card.later()
    expect(whens.hidden).toBe(false)
    expect(at.foot()).toBe('1–4 leave it until then · l or esc keep it')
    // Escape puts them away; l again brings them back.
    expect(at.card.away()).toBe(true)
    expect(whens.hidden).toBe(true)
    at.card.later()
    at.card.pick(1)
    await at.settled()
    expect(at.posted).toEqual([
      [
        '/api/act/later',
        expect.objectContaining({ item: 'asked:q1', when: 'morning', was: itemRev('person:q1') }),
      ],
    ])
  })

  it('brings one left for later back with its one press', async () => {
    const away = asked({
      folded: 'later',
      waiting: { ...asked().waiting, later: { at: NOW, until: null } },
    })
    const at = await cardWith(away)
    expect(at.foot()).toBe('l bring it back · j/k next')
    at.card.later()
    await at.settled()
    expect(at.posted).toEqual([
      ['/api/act/later', expect.objectContaining({ item: 'asked:q1', when: 'back' })],
    ])
  })
})
