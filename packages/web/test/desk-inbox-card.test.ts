// The Inbox's card: which item is in front, what comes after it, what it says
// it is, and what it offers to press — the window's chosen design on the page
// (`inbox-card.js`, its pure parts in `inbox.js` and `inbox-press.js`).

import { decisionBrief } from '@tade/core/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import type { Row } from '../src/assets/next/folds.js'
import {
  agentOf,
  askedOf,
  cardIn,
  cardQueue,
  docSaid,
  foldedRows,
  inboxOf,
  itemIdOf,
  kindOf,
  nextOf,
  seenIn,
  upNextOf,
} from '../src/assets/next/inbox.js'
import { UNDO_MS } from '../src/assets/next/inbox-card.js'
import { HOME, placeOf } from '../src/assets/next/place.js'
import { emptyStore } from '../src/assets/store.js'
import { fakeTade, noTade } from './fake-tade.ts'
import { NOW, project as projectFixture } from './fixtures.ts'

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
    expect(cardActsOf(ctx, asks(0, true)).answers.map((one) => one.word)).toEqual([
      'Allow once',
      'Deny',
    ])
    expect(cardActsOf(ctx, asks(0, true)).answers[0]?.main).toBe(true)
    // Cut on the way: only Deny, never an Allow of something nobody read.
    expect(cardActsOf(ctx, asks(4, true)).answers.map((one) => one.word)).toEqual(['Deny'])
    const refused = cardActsOf(ctx, asks(0, false))
    expect(refused.answers).toEqual([])
    expect(refused.words).toBeNull()
  })

  it('offers Always allow where the machine does, with what it sets under it, sent only on its press', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const posted: { path: string; body: Record<string, unknown> }[] = []
    const asking = {
      ...ctx,
      ask: async (_method: string, path: string, body: Record<string, unknown>) => {
        posted.push({ path, body })
        return { status: 200, body: { said: 'allowed bash' } }
      },
      sentence: () => 'done',
    }
    const always = {
      tool: 'bash',
      was: 'open:1a2b3c4d',
      change: {
        path: 'approvals.auto_allow',
        says: 'Tools that never ask: unset → bash',
        reach: 'every bash call runs without asking you, whatever it runs',
      },
    }
    const asks = row({
      id: 'app/a',
      task: {
        approval: { id: 'r1', command: { text: 'make dist', notShown: 0 } },
        checks: { state: 'unknown' },
        can: [{ verb: 'answer' }],
        cannot: [],
      },
      waiting: { kind: 'approval', options: [], recommended: null, always },
    })
    const acts = cardActsOf(asking, asks)
    expect(acts.answers.map((one) => one.word)).toEqual(['Allow once', 'Deny', 'Always allow bash'])
    expect(acts.answers[2]?.sets).toEqual([always.change])
    expect(posted).toEqual([])
    await acts.answers[2]?.go()
    expect(posted[0]?.path).toBe('/api/act/answer')
    expect(posted[0]?.body).toMatchObject({ approval: 'r1', allow: true, keep: 'open:1a2b3c4d' })
    // Allow once carries no rule.
    await acts.answers[0]?.go()
    expect(posted[1]?.body).not.toHaveProperty('keep')
    // A command not shown whole: no Allow of any kind.
    const cut = {
      ...asks,
      task: { ...asks.task, approval: { id: 'r1', command: { text: 'x', notShown: 2 } } },
    }
    expect(cardActsOf(asking, cut as Row).answers.map((one) => one.word)).toEqual(['Deny'])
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
    const acts = cardActsOf(ctx, { ...asked, id: null })
    expect(acts.answers.map((one) => [one.word, one.main])).toEqual([
      ['A tile', false],
      ['A page', true],
    ])
    // Nobody recommends one: none is starred, as in the window.
    const open = { ...asked, id: null, waiting: { ...asked.waiting, recommended: null } }
    expect(cardActsOf(ctx, open as Row).answers.map((one) => one.main)).toEqual([false, false])
    expect(acts.words?.word).toBe('Or answer in your own words')
    // Put by Tade about nobody's task: no agent to open.
    expect(acts.open).toBeNull()
    expect(cardActsOf(ctx, { ...asked, id: 'app/s' })).toMatchObject({
      open: '/?t=app/s',
      openWord: 'Open agent',
    })
    // A device paired in the clear answers nothing.
    const clear = { ...ctx, session: () => ({ device: 'one', clear: true }) }
    expect(cardActsOf(clear, asked).answers).toEqual([])
  })

  it('tells an agent that asked in words, and opens a red one’s checks', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const asked = row({
      id: 'app/s',
      task: { approval: null, checks: { state: 'unknown' }, can: [{ verb: 'steer' }], cannot: [] },
    })
    expect(cardActsOf(ctx, asked).words?.word).toBe('Answer in your own words')
    const red = row({
      id: 'app/r',
      group: 'idle',
      task: { approval: null, checks: { state: 'fail' }, can: [], cannot: [] },
    })
    const acts = cardActsOf(ctx, red)
    expect(acts.main?.word).toBe('Checks')
    acts.main?.does()
    expect(went.at(-1)).toMatchObject({ view: 'checks', project: 'app', of: 'app/r' })
    expect(acts.open).toBe('/?t=app/r')
  })

  it('names the item by key, without making its question the person’s words', async () => {
    const { handDraft } = await import('../src/assets/next/inbox-press.js')
    const said = handDraft(row({ id: 'app/q', waiting: { says: { words: 'A or B?' } } }))
    expect(said).toBe(
      'Please settle this Inbox item now, and tell me what you settled and what you could not.',
    )
    expect(said).not.toContain('A or B?')
  })
})

describe('document answers on the card', () => {
  const store = emptyStore()
  store.rows.projects.set('app', projectFixture({ name: 'app' }))
  const posted: { path: string; body: Record<string, unknown> }[] = []
  const ctx = {
    session: () => ({ device: 'one' }),
    store: () => store,
    rows: () => [],
    revOf: () => 0,
    ask: async (_method: string, path: string, body: Record<string, unknown>) => {
      posted.push({ path, body })
      return { status: 200, body: { said: 'done' } }
    },
    sentence: () => 'done',
  }
  const documentRow = (options: string[] = [], asked: string | null = null) =>
    row({
      id: 'doc:app/plan:plan.md',
      kind: 'doc',
      project: 'app',
      doc: {
        task: 'app/plan',
        name: 'plan.md',
        state: 'written',
        decided: null,
        rev: 'd1.u',
        at: new Date(NOW).toISOString(),
      },
      waiting: {
        key: 'doc:app/plan:/h/plan.md',
        kind: 'document',
        group: asked === null ? 'decide' : 'asks',
        options,
        asked,
        recommended: null,
        says: { words: 'A or B?' },
      },
    })

  it('names a document by its own title, with its kind and its file, and by its file without one', () => {
    const page = { ...documentRow(), waiting: { pageTitle: { words: 'The mock', more: false } } }
    expect(docSaid(page as never, { name: 'mock.html' } as never)).toEqual({
      name: 'The mock',
      kind: 'Page · mock.html',
    })
    expect(docSaid(documentRow(), { name: 'plan.md' } as never)).toEqual({
      name: 'plan.md',
      kind: 'Document',
    })
  })

  it('offers Accept and Reject, and sends Accept through document approval', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const acts = cardActsOf(ctx, documentRow())
    expect(acts.answers.map((one) => one.word)).toEqual(['Accept', 'Reject'])
    expect(acts.words?.word).toBe('Answer in your own words')
    await acts.answers[0]?.go()
    expect(posted[0]).toMatchObject({
      path: '/api/act/decide',
      body: { decision: 'approve', said: '' },
    })
  })

  it('uses the agent’s options instead of inventing Accept or Reject', async () => {
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const acts = cardActsOf(ctx, documentRow(['A', 'B'], 'q1'))
    expect(acts.answers.map((one) => one.word)).toEqual(['A', 'B'])
    expect(acts.answers.some((one) => one.word === 'Accept' || one.word === 'Reject')).toBe(false)
  })

  it('answers a question with no options as well as deciding the document', async () => {
    posted.length = 0
    const { cardActsOf } = await import('../src/assets/next/inbox-press.js')
    const acts = cardActsOf(ctx, documentRow([], 'q1'))
    expect(acts.answers.map((one) => one.word)).toEqual(['Accept', 'Reject'])
    await acts.answers[0]?.go()
    expect(posted.map((one) => one.path)).toEqual(['/api/act/decide', '/api/act/question'])
    expect(posted[1]?.body).toMatchObject({ id: 'q1', words: 'Accept' })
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
    can: ['answer', 'steer'],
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
    verbs: ['answer', 'steer'],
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

  // A server's own orchestrator asks the person with `tade_ask` (cbbba8d39): its
  // questions reach this page as rows of this machine's own fold (`forAway`),
  // answered there. Its rail rows and its tile count the same: an agent that
  // asked is its question, never a second row, and the tile counts each once.
  it('lists an agent that asked as its question alone, and counts what the rows are on its tile', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const { inboxThere } = await import('../src/places.ts')
    const asked = [
      {
        id: 'q-7',
        question: 'Ship the release tonight, or wait for the Windows run?',
        options: ['Tonight', 'Wait'],
        recommended: 1,
        project: 'shop',
        task: null,
        since: Date.parse(at),
      },
      {
        id: 'q-8',
        question: 'Which branch should the fix go on?',
        options: [],
        recommended: null,
        project: 'shop',
        task: 'shop/a',
        since: Date.parse(at),
      },
    ]
    const place = { ...ipax([agent('shop/a', 'needs-you'), agent('shop/c', 'failed')]), asked }
    // The agent that asked is its question (a row of the fold), not a rail row beside it.
    const rows = thereRows([here, place], keyOf, mono)
    expect(rows.map((one) => one.name)).toEqual(['c'])
    // The tile counts the questions and the rail rows, each once: what the Inbox shows.
    expect(inboxThere(true, place.projects as never, asked)).toBe(asked.length + rows.length)
    // A server that said nothing of its questions is counted by its agents alone.
    expect(inboxThere(true, place.projects as never)).toBe(2)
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

  it('opens a row and its card on that machine, project and agent', async () => {
    const { thereRows } = await import('../src/assets/next/inbox.js')
    const { cardActsOf, rowPress } = await import('../src/assets/next/inbox-press.js')
    const [wants] = thereRows([ipax([agent('shop/a', 'needs-you')])], keyOf, mono)
    if (wants === undefined) throw new Error('no row')
    expect(cardActsOf({ session: () => ({ device: 'one' }) }, wants)).toMatchObject({
      open: '/?m=ipax&v=agents&j=shop&t=shop/a',
      openWord: 'Open agent',
    })
    const chosen: unknown[] = []
    const pressed = rowPress({ choose: (...args: unknown[]) => chosen.push(args) }, wants, () => {})
    pressed?.does()
    expect(chosen).toEqual([['ipax', { project: 'shop', task: 'shop/a' }]])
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
    const acts = cardActsOf(ctx, wants)
    expect(acts.answers.map((one) => [one.word, one.main])).toEqual([
      ['Allow once', true],
      ['Deny', false],
    ])
    expect(acts.open).toBe('/?m=ipax&v=agents&j=shop&t=shop/a')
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
    expect(cutRow && cardActsOf(ctx, cutRow).answers.map((one) => one.word)).toEqual(['Deny'])
    // Nothing it may not be asked: no presses, only the way to look.
    const [mute] = thereRows(
      [ipax([agent('shop/a', 'needs-you', { approval, can: [] })])],
      keyOf,
      mono,
    )
    const none = mute && cardActsOf(ctx, mute)
    expect(none?.answers).toEqual([])
    expect(none?.words).toBeNull()
    expect(none).toMatchObject({ openWord: 'Look', opens: true })
    // A device paired in the clear asks nothing of any machine.
    const clear = { ...ctx, session: () => ({ device: 'one', clear: true }) }
    expect(cardActsOf(clear, wants).answers).toEqual([])
  })

  it('tells an agent there in words', async () => {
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
    const [failed] = thereRows([ipax([agent('shop/c', 'failed')])], keyOf, mono)
    if (failed === undefined) throw new Error('no row')
    const told = cardActsOf(ctx, failed).words
    expect(told?.word).toBe('Tell it what to do')
    await told?.go('try again')
    expect(posted[0]).toMatchObject({ place: 'ipax', task: 'shop/c', said: 'try again' })
  })
})

describe('the card’s own words', () => {
  const was = {
    document: Reflect.get(globalThis, 'document'),
    match: Reflect.get(globalThis, 'matchMedia'),
  }
  let keyboard = true

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    keyboard = true
    const doc = new StillDocument()
    Object.defineProperty(globalThis, 'document', {
      value: doc,
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', () => ({ matches: keyboard }))
  })

  afterEach(() => {
    vi.useRealTimers()
    noTade()
    Object.defineProperty(globalThis, 'document', {
      value: was.document,
      configurable: true,
      writable: true,
    })
    Reflect.set(globalThis, 'matchMedia', was.match)
  })

  async function cardWith(
    about: { task: string; name: string } | null = null,
    over: Record<string, unknown> = {},
  ) {
    const { inboxCardOf } = await import('../src/assets/next/inbox-card.js')
    const posted: Record<string, unknown>[] = []
    const ctx = {
      ask: async (_m: string, _p: string, body: Record<string, unknown>) => {
        posted.push(body)
        return { status: 200, body: { said: 'Answered.' } }
      },
      sentence: () => 'Answered.',
      announce: () => {},
      session: () => ({ device: 'one' }),
      revOf: () => 0,
      back: () => {},
      screen: () => {},
    }
    const asked = row({
      id: 'asked:q1',
      kind: 'asked',
      task: null,
      waiting: {
        key: 'asked:q1',
        rev: 'r1',
        asked: 'q1',
        options: ['A tile', 'A page'],
        recommended: 1,
        says: { words: 'Which?' },
        ...(about === null ? {} : { about }),
        ...over,
      },
    })
    const card = inboxCardOf(ctx, { step: () => {}, answered: () => {} })
    card.update({ row: asked, queue: [asked], now: NOW, machine: '' })
    const node = card.node as StillElement
    const box = node.querySelector('.icard-own textarea') as StillElement
    const type = (words: string) => {
      box.value = words
      box.dispatchEvent(new StillEvent('input'))
    }
    const enter = (over: object = {}) =>
      box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter', ...over }))
    const settled = () => vi.advanceTimersByTimeAsync(0)
    // Advance the hold and let its async send settle, never sleep past the test timeout.
    const sent = () => vi.advanceTimersByTimeAsync(UNDO_MS)
    return { card, node, box, type, enter, posted, settled, sent }
  }

  it('is the same box as every composer: one line, the arrow inside it, quiet while empty', async () => {
    const at = await cardWith()
    const own = at.node.querySelector('.icard-own') as StillElement
    expect(own.matches('.composer')).toBe(true)
    expect(at.box.getAttribute('rows')).toBe('1')
    const send = own.querySelector('.send') as StillElement
    expect(send.getAttribute('aria-label')).toBe('Send')
    expect(send.matches('.is-quiet')).toBe(true)
    at.type('neither')
    expect(send.matches('.is-quiet')).toBe(false)
  })

  it('links what it is about, opened with the card kept in the address', async () => {
    const at = await cardWith({ task: 'app/plan', name: 'plan.md' })
    const link = at.node.querySelector('.icard-doc') as StillElement
    expect(link.getAttribute('href')).toBe('/?t=doc:app/plan:plan.md&i=asked:q1')
    expect(placeOf('?t=doc:app/plan:plan.md&i=asked:q1')).toMatchObject({
      task: 'doc:app/plan:plan.md',
      item: 'asked:q1',
    })
    // An agent's own conversation is nobody's card.
    expect(placeOf('?t=app/plan&i=asked:q1').item).toBeNull()
  })

  it('draws the document, the question alone, its answers, then the rest folded behind More', async () => {
    const rest = `The mock is ready: mock.html. ${'Each agent has its buttons. '.repeat(10)}`.trim()
    const at = await cardWith(
      { task: 'app/plan', name: 'mock.html' },
      {
        says: { words: `${rest} Which one should be built?` },
        asks: { words: 'Which one should be built?' },
        more: { words: rest },
        pageTitle: { words: 'Three directions' },
      },
    )
    expect(at.node.querySelector('.icard-asked')?.textContent).toBe('Which one should be built?')
    const drawn = at.node.textContent
    const order = ['Three directions', 'Which one should', 'A tile', 'The mock is ready']
    const places = order.map((said) => drawn.indexOf(said))
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(places).not.toContain(-1)
    expect(at.node.querySelector('.icard-more')?.matches('.is-folded')).toBe(true)
    at.card.more()
    expect(at.node.querySelector('.icard-more')?.matches('.is-folded')).toBe(false)
    expect(at.card.answering()?.asked).toBe('Which one should be built?')
  })

  it('is answered over an opened file by the same words and the same presses', async () => {
    const at = await cardWith()
    at.type('half a thought')
    const over = at.card.answering()
    expect(over).toMatchObject({ id: 'asked:q1', words: { typed: 'half a thought' } })
    expect(over?.answers.map((one) => [one.word, one.main])).toEqual([
      ['A tile', false],
      ['A page', true],
    ])
    over?.words?.type('the whole thought')
    at.card.answering()?.words?.go()
    await at.sent()
    expect(at.posted).toHaveLength(1)
    expect(at.posted[0]).toMatchObject({ id: 'q1', words: 'the whole thought' })
  })

  it('sends on Enter at a keyboard, never with shift or mid-composition', async () => {
    const at = await cardWith()
    at.type('neither')
    at.enter({ shiftKey: true })
    at.enter({ isComposing: true })
    await at.settled()
    expect(at.posted).toEqual([])
    at.enter()
    await at.sent()
    expect(at.posted).toHaveLength(1)
    expect(at.posted[0]).toMatchObject({ id: 'q1', words: 'neither' })
    expect(at.box.value).toBe('')
  })

  it('never sends on Enter on a phone, where it is the only new line', async () => {
    keyboard = false
    const at = await cardWith()
    at.type('neither')
    at.enter()
    await at.settled()
    expect(at.posted).toEqual([])
    ;(at.node.querySelector('.icard-own .send') as StillElement).dispatchEvent(
      new StillEvent('click'),
    )
    await at.sent()
    expect(at.posted).toHaveLength(1)
  })

  it('sends Hand to Tade at once, once, without touching the answer box', async () => {
    const tade = fakeTade()
    const at = await cardWith()
    at.type('keep this answer')
    const hand = at.node.querySelector('.icard-hand') as StillElement
    hand.dispatchEvent(new StillEvent('click'))
    hand.dispatchEvent(new StillEvent('click'))
    expect(tade.sent).toHaveLength(1)
    expect(tade.inbox).toEqual([['asked:q1']])
    expect(tade.opened).toEqual([true])
    expect(at.box.value).toBe('keep this answer')
  })

  it('draws a document brief above its Accept, Reject and message box', async () => {
    const { inboxCardOf } = await import('../src/assets/next/inbox-card.js')
    const store = emptyStore()
    store.rows.projects.set('app', projectFixture({ name: 'app' }))
    const doc = row({
      id: 'doc:app/plan:plan.md',
      kind: 'doc',
      project: 'app',
      doc: {
        task: 'app/plan',
        name: 'plan.md',
        state: 'written',
        decided: null,
        asked: null,
        summary: null,
      },
      waiting: {
        key: 'doc:app/plan:/h/plan.md',
        kind: 'document',
        group: 'decide',
        options: [],
        asked: null,
        recommended: null,
        says: { words: 'Read and decide' },
        brief: {
          words: decisionBrief({
            documentSummary:
              'The cache is stale.\nRecommend B: rebuild nightly.\nDecide between A and B.',
          }),
        },
      },
    })
    const card = inboxCardOf(
      {
        session: () => ({ device: 'one' }),
        store: () => store,
        rows: () => [],
        revOf: () => 0,
        back: () => {},
        go: () => {},
        announce: () => {},
      },
      { step: () => {}, answered: () => {} },
    )
    card.update({ row: doc, queue: [doc], now: NOW, machine: '' })
    const node = card.node as StillElement
    expect(node.querySelector('.icard-brief')?.textContent).toContain(
      'Executive summary\nThe cache is stale.\nRecommend B: rebuild nightly.\nDecide between A and B.',
    )
    // The document, what to press, then what Tade read in it.
    const at = (said: string) => node.textContent.indexOf(said)
    expect(at('plan.md')).toBeLessThan(at('Accept'))
    expect(at('Reject')).toBeLessThan(at('Executive summary'))
    expect(node.textContent).toContain('Accept')
    expect(node.textContent).toContain('Reject')
    expect(node.querySelector('.icard-own textarea')).not.toBeNull()
  })
})
