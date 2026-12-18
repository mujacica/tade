// The Inbox's card: which item is in front, what comes after it, what it says
// it is, and what it offers to press — the window's chosen design on the page
// (`inbox-card.js`, its pure parts in `inbox.js` and `inbox-press.js`).

import { describe, expect, it } from 'vitest'
import type { Row } from '../src/assets/next/folds.js'
import {
  agentOf,
  askedOf,
  cardIn,
  cardQueue,
  foldedRows,
  inboxOf,
  itemIdOf,
  kindOf,
  nextOf,
  seenIn,
  upNextOf,
} from '../src/assets/next/inbox.js'
import { HOME } from '../src/assets/next/place.js'
import { NOW } from './fixtures.ts'

const keyOf = (id: string) => `\u001f${id}`

const row = (over: Partial<Row> & { id: string }): Row =>
  ({
    kind: 'task',
    key: keyOf(over.id),
    project: over.id.slice(0, over.id.indexOf('/')),
    name: over.id.slice(over.id.indexOf('/') + 1),
    group: 'need',
    task: { approval: null, checks: { state: 'unknown' }, can: [], cannot: [] },
    queued: null,
    at: NOW - 60_000,
    what: '',
    ...over,
  }) as Row

/** The rows as the Inbox draws them, and the card's turn through them. */
function queueOf(rows: Row[]) {
  const seen = seenIn(new Map(), rows, NOW)
  return cardQueue(inboxOf(rows, HOME, seen, NOW))
}

describe('the card’s turn', () => {
  const a = row({ id: 'app/a', at: 1 })
  const b = row({ id: 'app/b', at: 2 })
  const doc = row({
    id: 'doc:app/c:plan.md',
    kind: 'doc',
    project: 'app',
    name: 'plan.md',
    at: 3,
    doc: { task: 'app/c', name: 'plan.md', asked: { words: 'A or B?' }, summary: null },
  })
  const working = row({ id: 'app/w', group: 'work' })

  it('steps through what waits on you in the Inbox’s order, and never what only runs', () => {
    const queue = queueOf([working, doc, b, a])
    expect(queue.map(itemIdOf)).toEqual(['app/a', 'app/b', 'doc:app/c:plan.md'])
    // An item is named in the address by its row's key, without the mark keys begin with.
    expect(itemIdOf(a)).toBe('app/a')
  })

  it('leaves out what Tade decides first', () => {
    const rows = foldedRows(
      [row({ id: 'app/a' }), row({ id: 'app/p', group: 'off' })],
      {
        waiting: [
          {
            key: 'k1',
            kind: 'approval',
            group: 'asks',
            owner: 'person',
            project: 'app',
            task: 'app/a',
            doc: null,
            since: 1,
            says: null,
            options: [],
            recommended: null,
            asked: null,
            seen: false,
          },
          {
            key: 'k2',
            kind: 'proposal',
            group: 'tade',
            owner: 'orchestrator',
            project: 'app',
            task: 'app/p',
            doc: null,
            since: 2,
            says: null,
            options: [],
            recommended: null,
            asked: null,
            seen: false,
          },
        ],
        answered: [],
      },
      keyOf,
    )
    expect(queueOf(rows).map(itemIdOf)).toEqual(['app/a'])
  })

  it('leaves out what was answered here until the machine says it went', () => {
    const queue = cardQueue(
      inboxOf([a, b], HOME, seenIn(new Map(), [a, b], NOW), NOW),
      new Set(['app/a']),
    )
    expect(queue.map(itemIdOf)).toEqual(['app/b'])
  })

  it('puts the named one in front, and the first where nothing is named', () => {
    const queue = queueOf([a, b, doc])
    expect(itemIdOf(cardIn(queue, 'app/b')!)).toBe('app/b')
    expect(itemIdOf(cardIn(queue, null)!)).toBe('app/a')
    expect(cardIn([], 'app/a')).toBeNull()
  })

  it('puts the one after it in front when the named one went, answered anywhere', () => {
    const before = ['app/a', 'app/b', 'doc:app/c:plan.md']
    const gone = queueOf([a, doc])
    expect(itemIdOf(cardIn(gone, 'app/b', before)!)).toBe('doc:app/c:plan.md')
    // The last one went: the one before it.
    expect(itemIdOf(cardIn(queueOf([a, b]), 'doc:app/c:plan.md', before)!)).toBe('app/b')
    // Nobody knows where it was: the first.
    expect(itemIdOf(cardIn(gone, 'app/zz', before)!)).toBe('app/a')
  })

  it('answers to the next one, or the one before it at the end', () => {
    const queue = queueOf([a, b, doc])
    expect(itemIdOf(nextOf(queue, 'app/a')!)).toBe('app/b')
    expect(itemIdOf(nextOf(queue, 'doc:app/c:plan.md')!)).toBe('app/b')
    expect(nextOf(queueOf([a]), 'app/a')).toBeNull()
  })

  it('shows what comes after the one in front as Up next, with how many in all', () => {
    const more = [1, 2, 3, 4, 5].map((n) => row({ id: `app/m${n}`, at: 10 + n }))
    const queue = queueOf([a, ...more])
    const ahead = upNextOf(queue, 'app/a', 3)
    expect(ahead.rows.map(itemIdOf)).toEqual(['app/m1', 'app/m2', 'app/m3'])
    expect(ahead.all).toBe(5)
    expect(upNextOf(queue, 'app/m5').all).toBe(0)
  })
})

describe('what the card says an item is', () => {
  it('says where it came from: the agent, and for a document the one that wrote it', () => {
    expect(agentOf(row({ id: 'app/fix' }))).toBe('fix')
    const doc = row({
      id: 'doc:app/research:notes.md',
      kind: 'doc',
      name: 'notes.md',
      doc: { task: 'app/research', name: 'notes.md', asked: null, summary: { words: 'Notes' } },
    })
    expect(agentOf(doc)).toBe('research')
    expect(askedOf(doc)).toBe('Notes')
  })

  it('says what it asks whole, the machine’s words first', () => {
    const asked = row({
      id: 'app/q',
      what: 'Answer: Which…',
      waiting: { says: { words: 'Which direction should the desk take?' } },
    })
    expect(askedOf(asked)).toBe('Which direction should the desk take?')
    expect(askedOf(row({ id: 'app/r', what: 'Approve: npm i' }))).toBe('Approve: npm i')
  })

  it('names its kind with the window’s glyphs and tones', () => {
    const command = {
      approval: { command: { text: 'npm i', notShown: 0 } },
      checks: { state: 'unknown' },
    }
    expect(kindOf(row({ id: 'app/a', task: command }))).toEqual({
      glyph: '!',
      tone: 'need',
      said: 'wants to run',
    })
    expect(kindOf(row({ id: 'app/q' }))).toMatchObject({ glyph: '?', said: 'asks you' })
    expect(kindOf(row({ id: 'doc:app/c:x.md', kind: 'doc' }))).toMatchObject({ glyph: '¶' })
    expect(kindOf(row({ id: 'ask:9', kind: 'ask' }))).toMatchObject({ glyph: '◇' })
    const red = { approval: null, checks: { state: 'fail' } }
    expect(kindOf(row({ id: 'app/r', group: 'idle', task: red }))).toMatchObject({
      glyph: '✗',
      tone: 'fail',
      said: 'checks are red',
    })
  })
})

describe('what the card offers to press', () => {
  const session = { device: 'one' }
  const went: unknown[] = []
  const ctx = {
    go: (place: unknown) => went.push(place),
    announce: () => {},
    session: () => session,
    store: () => ({ projects: null }),
    rows: () => [],
    revOf: () => 0,
  }

  it('numbers allow and deny, allows only a command shown whole, and offers nothing it may not answer', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const asks = (notShown: number, can: boolean) =>
      row({
        id: 'app/a',
        task: {
          approval: { id: 'r1', command: { text: 'npm i', notShown } },
          checks: { state: 'unknown' },
          can: can ? [{ verb: 'answer' }] : [],
          cannot: [],
        },
      })
    expect(cardActsOf(ctx, asks(0, true), NOW).answers.map((one) => one.word)).toEqual([
      'Allow once',
      'Deny',
    ])
    expect(cardActsOf(ctx, asks(0, true), NOW).answers[0]?.main).toBe(true)
    // Cut on the way: only Deny, never an Allow of something nobody read.
    expect(cardActsOf(ctx, asks(4, true), NOW).answers.map((one) => one.word)).toEqual(['Deny'])
    const refused = cardActsOf(ctx, asks(0, false), NOW)
    expect(refused.answers).toEqual([])
    expect(refused.words).toBeNull()
  })

  it('numbers a question’s options with the recommended one first in tone, and takes words too', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const asked = row({
      id: 'asked:q1',
      kind: 'asked',
      task: null,
      waiting: {
        asked: 'q1',
        options: ['A tile', 'A page'],
        recommended: 1,
        says: { words: 'Which?' },
      },
    })
    const acts = cardActsOf(ctx, { ...asked, id: null }, NOW)
    expect(acts.answers.map((one) => [one.word, one.main])).toEqual([
      ['A tile', false],
      ['A page', true],
    ])
    expect(acts.words?.word).toBe('Or answer in your own words')
    // Put by Tade about nobody's task: no agent to open.
    expect(acts.open).toBeNull()
    expect(cardActsOf(ctx, { ...asked, id: 'app/s' }, NOW)).toMatchObject({
      open: '/?t=app/s',
      openWord: 'Open agent',
    })
    // A device paired in the clear answers nothing.
    const clear = { ...ctx, session: () => ({ device: 'one', clear: true }) }
    expect(cardActsOf(clear, asked, NOW).answers).toEqual([])
  })

  it('answers a yes/no in its lane by its options until its harness gives up, then only opens it', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const up = row({
      id: 'app/l',
      task: {
        approval: null,
        checks: { state: 'unknown' },
        can: [{ verb: 'reply' }],
        cannot: [],
        inLane: {
          id: 'u1',
          kind: 'permission',
          says: 'rm -rf dist',
          pressable: true,
          questions: [
            { ask: 'Proceed?', many: false, options: [{ label: 'Yes' }, { label: 'No' }] },
          ],
          since: NOW,
          waits: 120_000,
        },
      },
    })
    expect(cardActsOf(ctx, up, NOW).answers.map((one) => one.word)).toEqual(['Yes', 'No'])
    const late = cardActsOf(ctx, up, NOW + 200_000)
    expect(late.answers).toEqual([])
    expect(late.opens).toBe(true)
  })

  it('tells an agent that asked in words, and opens a red one’s checks', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const asked = row({
      id: 'app/s',
      task: { approval: null, checks: { state: 'unknown' }, can: [{ verb: 'steer' }], cannot: [] },
    })
    expect(cardActsOf(ctx, asked, NOW).words?.word).toBe('Answer in your own words')
    const red = row({
      id: 'app/r',
      group: 'idle',
      task: { approval: null, checks: { state: 'fail' }, can: [], cannot: [] },
    })
    const acts = cardActsOf(ctx, red, NOW)
    expect(acts.main?.word).toBe('Checks')
    acts.main?.does()
    expect(went.at(-1)).toMatchObject({ view: 'checks', project: 'app', of: 'app/r' })
    expect(acts.open).toBe('/?t=app/r')
  })

  it('puts where it came from and what it asks on the line to Tade, for the person to finish', async () => {
    const { handDraft } = await import('../src/assets/next/inbox-press.js')
    const said = handDraft(row({ id: 'app/q', waiting: { says: { words: 'A or B?' } } }))
    expect(said).toBe('About app › q (asks you): “A or B?”. ')
  })
})

describe('every machine’s Inbox', () => {
  const at = '2026-12-16T11:50:00.000Z'
  const agent = (task: string, mark: string, over: object = {}) => ({
    task,
    title: null,
    mark,
    reason: mark === 'failed' ? 'its turn failed' : 'asks which branch',
    movedAt: at,
    rev: `r-${task}`,
    queued: false,
    parked: false,
    can: ['answer', 'reply', 'steer'],
    cannot: [],
    ...over,
  })
  const ipax = (agents: object[]) => ({
    id: 'ipax',
    name: 'ipax',
    kind: 'server',
    state: 'live',
    asOf: at,
    said: null,
    inbox: agents.length,
    rev: 41,
    verbs: ['answer', 'reply', 'steer'],
    projects: [{ name: 'shop', title: 'Shop', rev: 'p', can: [], cannot: [], agents }],
  })
  const here = { id: 'here', name: 'MacBook', projects: [] }
  const mono = (name: string) => name.slice(0, 2)

  it('lists what asks and what failed on another machine, wearing that machine', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const rows = thereRows(
      [
        here,
        ipax([
          agent('shop/a', 'needs-you'),
          agent('shop/b', 'working'),
          agent('shop/c', 'failed', { title: 'Refunds' }),
        ]),
      ],
      keyOf,
      mono,
    )
    expect(rows.map((one) => [one.name, one.project, one.machine, one.mono])).toEqual([
      ['a', 'shop', 'ipax', 'ip'],
      ['Refunds', 'shop', 'ipax', 'ip'],
    ])
    // Grouped as this machine's are, and in the card's turn beside them.
    const mine = row({ id: 'app/x' })
    const queue = queueOf([mine, ...rows])
    expect(queue.map((one) => one.inbox)).toEqual(['asks', 'asks', 'stuck'])
    expect(rows[0]?.at).toBe(Date.parse(at))
    // Two machines with one task id are two items.
    const twice = thereRows(
      [
        ipax([agent('shop/a', 'needs-you')]),
        { ...ipax([agent('shop/a', 'needs-you')]), id: 'lab', name: 'lab' },
      ],
      keyOf,
      mono,
    )
    expect(new Set(twice.map((one) => one.key)).size).toBe(2)
  })

  it('says what another machine’s agent asks, as that place let it out', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const approval = { id: 'ap1', tool: 'bash', command: 'npm i', notShown: 0 }
    const [wants] = thereRows([ipax([agent('shop/a', 'needs-you', { approval })])], keyOf, mono)
    expect(wants && kindOf(wants)).toMatchObject({ glyph: '!', said: 'wants to run' })
    expect(wants && askedOf(wants)).toBe('npm i')
    const [plain] = thereRows([ipax([agent('shop/a', 'needs-you')])], keyOf, mono)
    expect(plain && askedOf(plain)).toBe('asks which branch')
  })

  it('carries a card’s answer to that machine with `place`, and offers only what it may be asked', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const posted: { path: string; body: Record<string, unknown> }[] = []
    const ctx = {
      ask: async (_method: string, path: string, body: Record<string, unknown>) => {
        posted.push({ path, body })
        return { status: 200, body: { said: 'done' } }
      },
      sentence: () => 'done',
      session: () => ({ device: 'one' }),
    }
    const approval = { id: 'ap1', tool: 'bash', command: 'npm i', notShown: 0 }
    const [wants] = thereRows([ipax([agent('shop/a', 'needs-you', { approval })])], keyOf, mono)
    if (wants === undefined) throw new Error('no row')
    const acts = cardActsOf(ctx, wants, NOW)
    expect(acts.answers.map((one) => [one.word, one.main])).toEqual([
      ['Allow once', true],
      ['Deny', false],
    ])
    expect(acts.open).toBe('/?m=ipax')
    expect(await acts.answers[0]?.go()).toMatchObject({ ok: true })
    expect(posted[0]?.path).toBe('/api/act/answer')
    expect(posted[0]?.body).toMatchObject({
      place: 'ipax',
      task: 'shop/a',
      was: 'r-shop/a',
      rev: 41,
      approval: 'ap1',
      allow: true,
    })
    // A command that place cut is never allowed from here.
    const cut = { ...approval, notShown: 3 }
    const [cutRow] = thereRows(
      [ipax([agent('shop/a', 'needs-you', { approval: cut })])],
      keyOf,
      mono,
    )
    expect(cutRow && cardActsOf(ctx, cutRow, NOW).answers.map((one) => one.word)).toEqual(['Deny'])
    // Nothing it may not be asked: no presses, only the way to look.
    const [mute] = thereRows(
      [ipax([agent('shop/a', 'needs-you', { approval, can: [] })])],
      keyOf,
      mono,
    )
    const none = mute && cardActsOf(ctx, mute, NOW)
    expect(none?.answers).toEqual([])
    expect(none?.words).toBeNull()
    expect(none).toMatchObject({ openWord: 'Look', opens: true })
    // A device paired in the clear asks nothing of any machine.
    const clear = { ...ctx, session: () => ({ device: 'one', clear: true }) }
    expect(cardActsOf(clear, wants, NOW).answers).toEqual([])
  })

  it('picks a form up in its lane there, and tells an agent in words', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const posted: Record<string, unknown>[] = []
    const ctx = {
      ask: async (_m: string, _p: string, body: Record<string, unknown>) => {
        posted.push(body)
        return { status: 200, body: { said: 'done' } }
      },
      sentence: () => 'done',
      session: () => ({ device: 'one' }),
    }
    const asked = {
      id: 'q1',
      kind: 'question',
      says: 'Which branch?',
      questions: [
        {
          ask: 'Which branch?',
          header: null,
          many: false,
          options: [
            { label: 'main', detail: null },
            { label: 'next', detail: null },
          ],
        },
      ],
      pressable: true,
      why: null,
    }
    const [form] = thereRows([ipax([agent('shop/a', 'needs-you', { asked })])], keyOf, mono)
    if (form === undefined) throw new Error('no row')
    const acts = cardActsOf(ctx, form, NOW)
    expect(acts.answers.map((one) => one.word)).toEqual(['main', 'next'])
    await acts.answers[1]?.go()
    expect(posted[0]).toMatchObject({ place: 'ipax', asked: 'q1', picks: [[1]] })
    const [failed] = thereRows([ipax([agent('shop/c', 'failed')])], keyOf, mono)
    if (failed === undefined) throw new Error('no row')
    const told = cardActsOf(ctx, failed, NOW).words
    expect(told?.word).toBe('Tell it what to do')
    await told?.go('try again')
    expect(posted[1]).toMatchObject({ place: 'ipax', task: 'shop/c', said: 'try again' })
  })
})
