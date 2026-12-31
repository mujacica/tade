// The Inbox decided fast and left for later, on the page: the card's keys
// (`y`, `l` and its choices), what a row says once it is left for later or is
// back, what followed an answer, and the `later` verb's body — the window's
// DECISIONS (`view/decisions.ts`, `wire/decisions.ts`) drawn the same way.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  threadIn,
} from '../src/assets/next/inbox.js'
import { UNDO_MS } from '../src/assets/next/inbox-card.js'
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

describe('looked at on the page', () => {
  it('names what waits on you and is new, by the rev it was drawn at, once', async () => {
    const { sayLooked, unseenOf } = await import('../src/assets/next/inbox-press.js')
    const fresh = asked({ waiting: { ...asked().waiting, seen: false, owner: 'person' } })
    const read = asked({
      key: keyOf('asked:q2'),
      waiting: { ...asked().waiting, key: 'asked:q2', seen: true, owner: 'person' },
    })
    const tades = asked({
      key: keyOf('asked:q3'),
      waiting: { ...asked().waiting, key: 'asked:q3', seen: false, owner: 'orchestrator' },
    })
    const sent = new Set<string>()
    expect(unseenOf([fresh, read, tades], sent)).toEqual([
      { item: 'asked:q1', was: itemRev('person:q1') },
    ])
    const posted: [string, Record<string, unknown>][] = []
    const ctx = {
      ask: async (_m: string, path: string, body: Record<string, unknown>) => {
        posted.push([path, body])
        return { status: 200, body: { said: '' } }
      },
      sentence: () => '',
      session: () => ({ device: 'one' }),
      revOf: () => 3,
    }
    await sayLooked(ctx, [fresh, read, tades], sent)
    await sayLooked(ctx, [fresh, read, tades], sent)
    expect(posted).toEqual([
      [
        '/api/act/seen',
        expect.objectContaining({
          machine: 'here',
          items: [{ item: 'asked:q1', was: itemRev('person:q1') }],
          rev: 3,
        }),
      ],
    ])
  })
})

describe('something failed or stuck, dismissed', () => {
  const failed = (waiting: Record<string, unknown> = {}): Row =>
    asked({
      kind: 'task',
      key: keyOf('stuck:app/fix'),
      id: 'app/fix',
      project: 'app',
      folded: 'stuck',
      group: 'fail',
      waiting: {
        key: 'stuck:app/fix',
        rev: 'agent exited without committing',
        kind: 'stuck',
        owner: 'person',
        asked: null,
        options: [],
        recommended: null,
        since: NOW,
        says: { words: 'agent exited without committing' },
        later: null,
        returned: false,
        ...waiting,
      },
    })
  const posted: [string, Record<string, unknown>][] = []
  const ctx = {
    ask: async (_m: string, path: string, body: Record<string, unknown>) => {
      posted.push([path, body])
      return { status: 200, body: { said: 'Dismissed.' } }
    },
    sentence: () => '',
    session: () => ({ device: 'one' }),
    revOf: () => 3,
  }

  it('offers Dismiss on its card, and sends it at when the agent stopped', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const { dismissRev } = await import('../src/presses.ts')
    const card = cardActsOf(ctx, failed())
    expect(card.answers.map((one: { word: string }) => one.word)).toEqual(['Dismiss'])
    expect(card.openWord).toBe('Open agent')
    expect((await card.answers[0]?.go())?.ok).toBe(true)
    const was = dismissRev({ since: NOW, rev: 'agent exited without committing' })
    expect(posted).toEqual([
      ['/api/act/dismiss', expect.objectContaining({ item: 'stuck:app/fix', was, rev: 3 })],
    ])
  })

  it('offers it on nothing that is answered another way', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const words = (row: Row) =>
      cardActsOf(ctx, row).answers.map((one: { word: string }) => one.word)
    const blocked = (rev: string) => failed({ kind: 'blocked', key: 'blocked:app/fix', rev })
    expect(words(blocked('turn ended with 64 uncommitted files'))).toEqual(['Dismiss'])
    expect(words(blocked('asks you: which one?'))).toEqual([])
    expect(words(blocked('wants permission'))).toEqual([])
    expect(words(failed({ owner: 'orchestrator' }))).toEqual([])
  })
})

describe('an agent’s leftovers, as the Inbox answers them', () => {
  const left = (): Row =>
    asked({
      kind: 'task',
      key: keyOf('leftovers:app/migration'),
      id: 'app/migration',
      project: 'app',
      folded: 'tade',
      waiting: {
        key: 'leftovers:app/migration',
        rev: '412',
        kind: 'proposal',
        asked: null,
        options: [],
        recommended: null,
        says: { words: 'it left 2 things: a flaky test, and 1 more' },
        later: null,
        returned: false,
      },
    })

  it('offers Start each and Leave all on its row and its card, the window’s two answers', async () => {
    const { rowPressOf } = await import('../src/assets/next/inbox.js')
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    expect(rowPressOf(left())).toMatchObject({ kind: 'leftovers', word: 'Start each' })
    const ctx = { session: () => ({ device: 'one' }), revOf: () => 3 }
    const card = cardActsOf(ctx, left())
    expect(card.answers.map((one: { word: string }) => one.word)).toEqual([
      'Start each',
      'Leave all',
    ])
  })

  it('sends the `leftovers` verb naming its task, at the rev the row was drawn at', async () => {
    const { leftoversOn } = await import('../src/assets/next/inbox-press.js')
    const posted: [string, Record<string, unknown>][] = []
    const ctx = {
      ask: async (_m: string, path: string, body: Record<string, unknown>) => {
        posted.push([path, body])
        return { status: 200, body: { said: 'Started 2 agents.' } }
      },
      sentence: () => '',
      session: () => ({ device: 'one' }),
      revOf: () => 3,
    }
    const came = await leftoversOn(ctx, left(), 'leave')
    expect(came.ok).toBe(true)
    expect(posted).toEqual([
      [
        '/api/act/leftovers',
        expect.objectContaining({
          machine: 'here',
          task: 'app/migration',
          decision: 'leave',
          was: itemRev('412'),
          rev: 3,
        }),
      ],
    ])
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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    Object.defineProperty(globalThis, 'document', {
      value: new StillDocument(),
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', () => ({ matches: true }))
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(globalThis, 'document', {
      value: was.document,
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', was.match)
  })

  async function cardWith(row: Row = asked(), queue: Row[] = [row], said = 'Done.') {
    const { inboxCardOf } = await import('../src/assets/next/inbox-card.js')
    const posted: [string, Record<string, unknown>][] = []
    const ctx = {
      ask: async (_m: string, path: string, body: Record<string, unknown>) => {
        posted.push([path, body])
        return { status: 200, body: { said } }
      },
      sentence: () => said,
      announce: () => {},
      session: () => ({ device: 'one' }),
      revOf: () => 0,
      back: () => {},
    }
    const stepped: string[] = []
    const skipped: string[] = []
    const card = inboxCardOf(ctx, {
      step: (id: string) => stepped.push(id),
      answered: () => {},
      skip: (id: string) => skipped.push(id),
    })
    card.update({ row, queue, now: NOW, machine: '' })
    const node = card.node as StillElement
    const settled = () => vi.advanceTimersByTimeAsync(0)
    // Advance the hold and let its async send settle, never sleep past the test timeout.
    const sent = () => vi.advanceTimersByTimeAsync(UNDO_MS)
    const foot = () => (node.querySelector('.icard-keys') as StillElement).textContent
    return { card, node, posted, settled, sent, foot, stepped, skipped }
  }

  it('takes Tade’s recommendation with y, and says the keys at its foot', async () => {
    const at = await cardWith()
    expect(at.foot()).toBe(
      '1–2 pick · y recommended · j/k next · l later · r answer in words · u undo',
    )
    at.card.recommended()
    // Held before it is sent, as the window's card holds it.
    await at.sent()
    expect(at.posted).toEqual([
      ['/api/act/question', expect.objectContaining({ id: 'q1', picked: 1 })],
    ])
  })

  it('holds an answer before it is sent: Undo takes it back unsent, and it is in front again', async () => {
    const at = await cardWith()
    at.card.pick(0)
    await at.settled()
    expect(at.posted).toEqual([])
    const did = at.node.querySelector('.card-did') as StillElement
    expect(did.textContent).toContain('A tile')
    expect(did.textContent).toContain('sending')
    expect(at.card.holding()).toBe(true)
    at.card.undo()
    await at.sent()
    expect(at.posted).toEqual([])
    expect(at.stepped).toEqual(['asked:q1'])
    expect(at.card.holding()).toBe(false)
  })

  it('sends it once the hold is over, says what was done, and Undo then is Tade’s to do', async () => {
    const at = await cardWith()
    at.card.pick(1)
    await at.sent()
    expect(at.posted).toEqual([
      ['/api/act/question', expect.objectContaining({ id: 'q1', picked: 1 })],
    ])
    const did = at.node.querySelector('.card-did') as StillElement
    expect(did.querySelector('span')?.textContent).toBe('Done')
    expect(did.querySelector('span')?.getAttribute('title')).toContain('Done.')
    expect(did.textContent).not.toContain('sending')
  })

  it('says an approval allowed for good is always, once Always allow is sent', async () => {
    const approval = asked({
      kind: 'task',
      key: keyOf('approval:app/build:req1'),
      id: 'app/build',
      project: 'app',
      task: {
        id: 'app/build',
        rev: 'r1',
        can: [{ verb: 'answer' }],
        approval: { id: 'req1', tool: 'bash', command: { text: 'npm ci', notShown: 0 } },
      },
      waiting: {
        key: 'approval:app/build:req1',
        rev: 'req1',
        kind: 'approval',
        always: { tool: 'bash', was: 'unset', change: 'Tools that never ask: unset → bash' },
        says: { words: 'Run npm ci?' },
        later: null,
        returned: false,
      },
    })
    const said = 'allowed bash. Tools that never ask: unset → bash.'
    const at = await cardWith(approval, [approval], said)
    // Allow once, Deny, Always allow bash.
    at.card.pick(2)
    await at.sent()
    expect(at.posted).toEqual([
      ['/api/act/answer', expect.objectContaining({ allow: true, keep: 'unset' })],
    ])
    const words = at.node.querySelector('.card-did span') as StillElement
    expect(words.textContent).toBe('Allowed bash · always')
    expect(words.getAttribute('title')).toContain(said)
  })

  it('says only the first clause of what was done, the rest kept in its title', async () => {
    const said = 'Answered: A page · Approvals: bypass → policy.'
    const at = await cardWith(asked(), undefined, said)
    at.card.pick(1)
    await at.sent()
    const words = at.node.querySelector('.card-did span') as StillElement
    expect(words.textContent).toBe('Answered: A page')
    expect(words.getAttribute('title')).toContain(said)
  })

  it('lists its agent’s other questions, and Take all holds their recommendations as one answer', async () => {
    const second = asked({
      key: keyOf('asked:q2'),
      waiting: {
        ...asked().waiting,
        key: 'asked:q2',
        asked: 'q2',
        owner: 'person',
        task: 'sentry/spacing',
        says: { words: 'Which colour?' },
        options: ['amber', 'blue'],
        recommended: 0,
      },
    })
    const first = asked({
      waiting: { ...asked().waiting, owner: 'person', task: 'sentry/spacing' },
    })
    const other = asked({
      key: keyOf('asked:q3'),
      waiting: { ...asked().waiting, key: 'asked:q3', asked: 'q3', task: 'sentry/other' },
    })
    expect(threadIn([first, second, other], first).map((one) => one.key)).toEqual([
      first.key,
      second.key,
    ])
    const at = await cardWith(first, [first, second, other])
    const thread = at.node.querySelector('.icard-thread') as StillElement
    expect(thread.hidden).toBe(false)
    expect(thread.textContent).toContain('Also from this agent · 1')
    expect(thread.textContent).toContain('Which colour? · ★ amber')
    expect(at.foot()).toContain('Y all 2')
    at.card.takeAll()
    await at.settled()
    expect(at.posted).toEqual([])
    expect(at.skipped).toEqual(['asked:q2'])
    await at.sent()
    expect(at.posted.map(([path, body]) => [path, body.id, body.picked])).toEqual([
      ['/api/act/question', 'q1', 1],
      ['/api/act/question', 'q2', 0],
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
