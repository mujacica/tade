// The Inbox, Settings' sections, a machine's overview and Find's rows, from
// what the machine really sends (the same world as `desk-folds.test.ts`).

import { describe, expect, it } from 'vitest'
import { emptyActs, emptyOf } from '../src/assets/next/empty.js'
import { documentsFound, findIn, KIND_RANK, settingsFound } from '../src/assets/next/find.js'
import { everyRow, type Row } from '../src/assets/next/folds.js'
import { bytesSaid } from '../src/assets/next/foot.js'
import {
  answeredRows,
  answeredSections,
  askedOf,
  emptySaid,
  foldedRows,
  INBOX,
  inboxGroupOf,
  inboxOf,
  kindOf,
  NEW_MS,
  needCount,
  ROW_COMMAND,
  rowPressOf,
  seenIn,
} from '../src/assets/next/inbox.js'
import { healthOf, machineView } from '../src/assets/next/machine-screen.js'
import { MORE } from '../src/assets/next/phone-drawer.js'
import { HOME, MACHINE, pathOf, placeOf } from '../src/assets/next/place.js'
import { PLAIN_WORDS } from '../src/assets/next/plain.js'
import {
  changedSaid,
  chipAt,
  chipSaid,
  iconOf,
  MACHINE_SCREENS,
} from '../src/assets/next/settings-groups.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'
import { namedApart } from './uncalled-helpers.ts'

function storeOf() {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  return store
}

const row = (over: Partial<Row> & { key: string }): Row =>
  ({
    kind: 'task',
    id: over.key,
    project: 'app',
    name: over.key,
    group: 'work',
    task: { approval: null, checks: { state: 'unknown' } },
    queued: null,
    at: 0,
    what: '',
    ...over,
  }) as Row

describe('the Inbox', () => {
  it('holds only what waits on you, in the order it is answered, and never what runs', () => {
    const rows = everyRow(storeOf())
    const seen = seenIn(new Map(), rows, NOW)
    const sections = inboxOf(rows, HOME, seen, NOW)
    const order = INBOX.map((one) => one.key)
    const keys = sections.map((one) => one.key)
    expect(keys).toEqual([...keys].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
    expect(keys[0]).toBe('asks')
    expect(sections.some((one) => one.key === 'running')).toBe(false)
    expect(INBOX.map((one) => one.key)).not.toContain('running')
    for (const section of sections)
      for (const one of section.rows) expect(inboxGroupOf(one)).toBe(section.key)
    // Nothing queued, finished or stopped is in it.
    const all = sections.flatMap((one) => one.rows)
    expect(all.some((one) => ['queue', 'done', 'off'].includes(one.group))).toBe(false)
    expect(all.some((one) => one.group === 'work' && one.inbox === undefined)).toBe(false)
    expect(needCount(rows)).toBe(all.filter((one) => one.inbox !== 'tade').length)
  })

  it('puts each kind where it is answered', () => {
    expect(inboxGroupOf(row({ key: 'a', group: 'need' }))).toBe('asks')
    expect(inboxGroupOf(row({ key: 'd', kind: 'doc', group: 'need' }))).toBe('decide')
    expect(inboxGroupOf(row({ key: 'r', kind: 'ask', group: 'need' }))).toBe('proposed')
    const red = { approval: null, checks: { state: 'fail' } }
    expect(inboxGroupOf(row({ key: 'c', group: 'idle', task: red }))).toBe('red')
    expect(inboxGroupOf(row({ key: 'f', group: 'fail' }))).toBe('stuck')
    const quiet = { approval: null, stalled: true, checks: { state: 'unknown' } }
    expect(inboxGroupOf(row({ key: 's', group: 'work', task: quiet }))).toBe('stuck')
    expect(inboxGroupOf(row({ key: 'w', group: 'work' }))).toBeNull()
    expect(inboxGroupOf(row({ key: 'i', group: 'idle' }))).toBeNull()
    expect(inboxGroupOf(row({ key: 'q', kind: 'queue', group: 'queue' }))).toBeNull()
    expect(inboxGroupOf(row({ key: 'o', group: 'done', task: red }))).toBeNull()
  })

  it('never moves a row under a finger: what comes later goes at the foot, counted as new', () => {
    const a = row({ key: 'a', group: 'need', at: 300 })
    const b = row({ key: 'b', group: 'need', at: 100 })
    const seen = seenIn(new Map(), [a, b], NOW)
    const first = inboxOf([a, b], HOME, seen, NOW)[0]
    expect(first?.rows.map((one) => one.key)).toEqual(['b', 'a'])
    expect(first?.fresh).toBe(0)
    // An older one that arrives later is still below what was there.
    const c = row({ key: 'c', group: 'need', at: 1 })
    seenIn(seen, [a, b, c], NOW)
    const then = inboxOf([a, b, c], HOME, seen, NOW)[0]
    expect(then?.rows.map((one) => one.key)).toEqual(['b', 'a', 'c'])
    expect(then?.fresh).toBe(1)
    expect(then?.rows.at(-1)?.fresh).toBe(true)
    expect(inboxOf([a, b, c], HOME, seen, NOW + NEW_MS)[0]?.fresh).toBe(0)
    // One that moves group arrives in the new one, at its foot.
    const moved = { ...b, group: 'work' }
    seenIn(seen, [a, moved, c], NOW)
    const after = inboxOf([a, moved, c], HOME, seen, NOW)
    expect(after.find((one) => one.key === 'asks')?.rows.map((one) => one.key)).toEqual(['a', 'c'])
  })

  it('offers the one press that answers a row', () => {
    const command = (text: string) => ({
      approval: { tool: 'Bash', command: { text, notShown: 0 } },
      checks: { state: 'unknown' },
    })
    expect(rowPressOf(row({ key: 'a', group: 'need', task: command('npm i') }))?.kind).toBe('allow')
    expect(rowPressOf(row({ key: 'b', group: 'need', task: command('x'.repeat(300)) }))?.kind).toBe(
      'open',
    )
    const question = { approval: null, reason: 'wants approval: a question in its lane: Which?' }
    expect(rowPressOf(row({ key: 'q', group: 'need', task: question }))?.kind).toBe('answer')
    const yesNo = { approval: null, reason: 'wants approval: a yes/no in its lane: Run it?' }
    expect(rowPressOf(row({ key: 'p', group: 'need', task: yesNo }))).toMatchObject({
      kind: 'permission',
      what: 'Run it?',
    })
    expect(
      rowPressOf(row({ key: 'm', group: 'need', task: command('x'.repeat(ROW_COMMAND + 1)) }))
        ?.kind,
    ).toBe('open')
    expect(rowPressOf(row({ key: 'd', kind: 'doc', group: 'need' }))?.kind).toBe('decide')
    expect(rowPressOf(row({ key: 'w', group: 'work' }))).toBeNull()
  })

  it('says it is empty with when the machine last said so', () => {
    expect(emptySaid(false, '16:20')).toBe('Nothing needs you · as of 16:20')
    expect(emptySaid(true, '')).toBe('Nothing needs you inside this filter')
  })
})

describe('the Inbox, grouped by the machine’s fold', () => {
  // What `snapshot.inbox` carries (`inbox-out.ts`): core's `waitingItems`,
  // so the page, this machine's tile and the window's DECISIONS are one list.
  const keyOf = (id: string) => `\u001f${id}`
  const item = (over: Record<string, unknown>) => ({
    key: 'x',
    kind: 'approval',
    group: 'asks',
    owner: 'person',
    project: 'app',
    task: 'app/a',
    doc: null,
    since: NOW - 60_000,
    says: { words: 'allow pnpm i', more: false },
    options: [],
    recommended: null,
    asked: null,
    seen: false,
    ...over,
  })
  const inbox = {
    waiting: [
      item({ key: 'red:app/r', kind: 'red', group: 'red', task: 'app/r' }),
      item({
        key: 'proposal:app/p',
        kind: 'proposal',
        group: 'tade',
        owner: 'orchestrator',
        task: 'app/p',
      }),
      item({
        key: 'asked:q1',
        kind: 'asked',
        group: 'asks',
        task: null,
        project: '',
        says: { words: 'A or B?', more: false },
        options: ['A', 'B'],
        asked: 'q1',
      }),
    ],
    answered: [
      {
        key: 'proposal:app/old',
        kind: 'proposal',
        task: 'app/old',
        says: { words: 'old', more: false },
        answer: { words: 'leave: done already', more: false },
        by: 'orchestrator',
        device: null,
        at: NOW - 3_600_000,
      },
    ],
  }

  it('says which orchestrator asked, where there are several', () => {
    const [asked] = foldedRows(
      [],
      {
        ...inbox,
        waiting: inbox.waiting.map((one) => ({ ...one, project: '', task: null, from: 'Gale' })),
      },
      keyOf,
    )
    expect(asked).toMatchObject({ from: 'Gale', what: 'Gale asks' })
  })

  it('takes each row’s group from the fold, and nothing the fold left out', () => {
    const rows = foldedRows(
      [
        row({ key: 'app/r', group: 'idle' }),
        row({ key: 'app/p', group: 'off' }),
        row({ key: 'app/w', group: 'work' }),
        row({ key: 'app/n', group: 'need' }),
      ],
      inbox,
      keyOf,
    )
    const groups = Object.fromEntries(rows.map((one) => [one.id ?? one.kind, inboxGroupOf(one)]))
    expect(groups).toEqual({
      'app/r': 'red',
      'app/p': 'tade',
      'app/w': null,
      // The page's own rule would say asks; the machine's fold says nothing waits.
      'app/n': null,
      asked: 'asks',
    })
  })

  // Relay #6913, waiting on the person for review and no task's, was in Away's
  // Inbox and not the window's: the page read the forge itself and grouped what
  // it found, beside the fold. The fold is the one list: what the window's
  // DECISIONS draws is what the page's Inbox draws, and nothing else.
  it('lists exactly the fold’s items, never a review the page read for itself', () => {
    const review = {
      ...row({ key: 'review:relay:6913', kind: 'review', group: 'review', task: null }),
      project: 'relay',
      name: '#6913 feat(gpu): Classify gzipped CUDA GPU core dumps',
    } as Row
    const rows = foldedRows(
      [
        row({ key: 'app/r', group: 'idle' }),
        row({ key: 'app/p', group: 'off' }),
        row({ key: 'app/w', group: 'work' }),
        review,
      ],
      inbox,
      keyOf,
    )
    const listed = inboxOf(rows, HOME, seenIn(new Map(), rows, NOW), NOW)
      .flatMap((section) => section.rows)
      .map((one) => one.waiting?.key ?? null)
      .sort()
    expect(listed).toEqual(inbox.waiting.map((one) => one.key).sort())
    expect(inboxGroupOf(rows.find((one) => one.kind === 'review')!)).toBeNull()
    expect(needCount(rows)).toBe(needCount(rows.filter((one) => one.kind !== 'review')))
    // A Tade that sends no fold is grouped by the page's own rule, as before.
    expect(inboxGroupOf(foldedRows([review], null, keyOf)[0]!)).toBe('proposed')
  })

  it('names the group of what is of no project Tade, as the window’s Inbox does, by project', () => {
    const rows = foldedRows([row({ key: 'app/p', group: 'off' })], inbox, keyOf)
    const sections = inboxOf(rows, { ...HOME, byProject: true }, new Map(), NOW)
    // The question Tade put is of no project: its group is named, never a bare count.
    expect(sections.map((one) => one.word)).toEqual(['Tade', 'app'])
    expect(sections[0]?.rows.map((one) => one.kind)).toEqual(['asked'])
  })

  it('never counts what Tade decides first, and makes a question a row with its press', () => {
    const rows = foldedRows([row({ key: 'app/p', group: 'off' })], inbox, keyOf)
    expect(needCount(rows)).toBe(1)
    const question = rows.find((one) => one.kind === 'asked')
    // Its title is what it asks: never "Tade" twice for a question Tade put.
    expect(question).toMatchObject({ name: 'A or B?', what: '' })
    // Answered on its row, by its options, through the `question` verb.
    expect(rowPressOf(question!)).toMatchObject({
      kind: 'question',
      word: 'A',
      choices: [
        { word: 'A', typed: { id: 'q1', picked: 0 }, main: true },
        { word: 'B', typed: { id: 'q1', picked: 1 }, main: false },
      ],
    })
    expect(inboxOf(rows, HOME, new Map(), NOW).find((one) => one.key === 'tade')?.open).toBe(false)
  })

  it('makes a document and the question about it one row, titled by the question, answered by its options', () => {
    const doc = {
      task: 'app/plan',
      name: 'plan.md',
      at: new Date(NOW - 60_000).toISOString(),
      asked: { words: 'A or B?', more: false },
      summary: null,
      decided: null,
      state: 'written',
    }
    const docRow = row({ key: 'doc:app/plan:plan.md', kind: 'doc', group: 'need' } as never)
    const joined = foldedRows(
      [{ ...docRow, id: 'doc:app/plan:plan.md', doc } as Row],
      {
        waiting: [
          item({
            key: 'doc:app/plan:/h/plan.md',
            kind: 'document',
            group: 'asks',
            task: 'app/plan',
            doc: 'plan.md',
            says: { words: 'Which should be built next?', more: false },
            options: ['A', 'B'],
            recommended: 1,
            asked: 'q9',
          }),
        ],
        answered: [],
      },
      keyOf,
    )
    expect(joined).toHaveLength(1)
    const one = joined[0]!
    expect(one).toMatchObject({ name: 'Which should be built next?', what: 'plan.md' })
    expect(inboxGroupOf(one)).toBe('asks')
    expect(kindOf(one).said).toBe('asks you about a document')
    expect(askedOf(one)).toBe('Which should be built next?')
    expect(rowPressOf(one)).toMatchObject({
      kind: 'question',
      choices: [
        { word: 'A', typed: { id: 'q9', picked: 0 }, main: false },
        { word: 'B', typed: { id: 'q9', picked: 1 }, main: true },
      ],
    })
  })

  it('answers a question whose options do not fit its row in a sheet, and one with none in words', () => {
    const long = item({
      key: 'asked:q2',
      kind: 'asked',
      task: null,
      project: '',
      says: { words: 'Which?', more: false },
      options: ['one', 'two', 'three', 'four', 'five'],
      recommended: 2,
      asked: 'q2',
    })
    const none = item({ key: 'asked:q3', kind: 'asked', task: null, project: '', asked: 'q3' })
    const rows = foldedRows([], { waiting: [long, none], answered: [] }, keyOf)
    expect(rowPressOf(rows[0]!)).toMatchObject({
      kind: 'ask',
      word: 'Answer',
      question: { id: 'q2', recommended: 2 },
    })
    expect(rowPressOf(rows[1]!)).toMatchObject({ kind: 'ask', question: { id: 'q3', options: [] } })
    // A question that came to the person about an item answers that item by its options.
    const about = foldedRows(
      [row({ key: 'app/a', group: 'need' })],
      {
        waiting: [item({ key: 'approval:app/a:r1', options: ['Allow', 'Deny'], asked: 'q4' })],
        answered: [],
      },
      keyOf,
    )
    expect(rowPressOf(about[0]!)).toMatchObject({ kind: 'question', word: 'Allow' })
  })

  it('decides proposed work where it waits, Start or Leave, as the window’s Inbox does', () => {
    // Proposed work is no page of its own (asked for by the person, 30 Dec): its row stays in
    // the Inbox, and an old address of the page lands there.
    const rows = foldedRows([row({ key: 'app/p', group: 'off' })], inbox, keyOf)
    const proposed = rows.find((one) => one.id === 'app/p')
    expect(proposed?.tree).toBeUndefined()
    expect(placeOf('?v=proposals')).toEqual(HOME)
    const passed = foldedRows(
      [row({ key: 'app/p', group: 'off' })],
      {
        waiting: [
          item({ key: 'proposal:app/p', kind: 'proposal', group: 'proposed', task: 'app/p' }),
        ],
        answered: [],
      },
      keyOf,
    )
    expect(rowPressOf(passed[0]!)).toMatchObject({ kind: 'propose', word: 'Start' })
  })

  it('calls the group that waits on you Needs you, as the spike does', () => {
    expect(INBOX[0]).toMatchObject({ key: 'asks', word: 'Needs you' })
  })

  it('folds what was answered, and by whom, at the foot', () => {
    const answered = answeredRows(inbox, keyOf, NOW)
    expect(answered[0]).toMatchObject({ name: 'old', what: 'leave: done already · Tade' })
    const sections = inboxOf([], HOME, new Map(), NOW, answered)
    expect(sections.at(-1)).toMatchObject({ key: 'answered:today', open: false })
  })

  it('puts yours first by day, Tade’s own as one counted section, and counts what was not carried', () => {
    const one = (key: string, at: number, over: Record<string, unknown> = {}) => ({
      key,
      kind: 'asked',
      task: 'app/x',
      says: null,
      answer: { words: 'A', more: false },
      by: 'person',
      device: null,
      at,
      mine: true,
      said: null,
      ...over,
    })
    const day = 24 * 3_600_000
    const carried = {
      waiting: [],
      answered: [
        one('a', NOW),
        one('b', NOW - day),
        one('c', NOW, { by: 'orchestrator', said: { words: 'go with B', more: false } }),
        one('d', NOW, { by: 'orchestrator', mine: false }),
      ],
      left: { mine: 0, tade: 4 },
    }
    const rows = answeredRows(carried, keyOf, NOW)
    expect(rows.find((row) => row.key === keyOf(`c\u001f${NOW}`))?.what).toBe(
      'A · you, through Tade',
    )
    const sections = inboxOf([], HOME, new Map(), NOW, rows, carried.left)
    // Never a number nobody can open: what was not carried is read on at its section's foot.
    expect(sections.map((s) => [s.key, s.word, s.rows.length, s.paged || null])).toEqual([
      ['answered:today', 'Answered · Today', 2, null],
      ['answered:yesterday', 'Answered · Yesterday', 1, null],
      ['answered:tade', 'Tade decided', 1, 'tade'],
    ])
    expect(sections.at(-1)?.left).toBe(4)
    expect(sections.some((s) => /not shown/.test(s.word))).toBe(false)
  })

  it('reads the person’s own older answers on under the last of their days', () => {
    const sections = answeredSections(
      [
        { ...row({ key: 'k1', group: 'done' }), mine: true, day: 'today' },
        { ...row({ key: 'k2', group: 'done' }), mine: true, day: 'week' },
        { ...row({ key: 'k3', group: 'done' }), mine: false, day: 'today' },
      ] as never,
      { mine: 7, tade: 0 },
    )
    expect(sections.map((s) => [s.key, s.word, s.paged || null, s.left ?? 0])).toEqual([
      ['answered:today', 'Answered · Today', null, 0],
      ['answered:week', 'Answered · This week', 'mine', 7],
      ['answered:tade', 'Tade decided', null, 0],
    ])
  })

  it('leaves an older Tade’s rows as they were', () => {
    const rows = [row({ key: 'app/n', group: 'need' })]
    expect(foldedRows(rows, null, keyOf)).toBe(rows)
    expect(answeredRows(undefined, keyOf)).toEqual([])
  })
})

describe('Settings, in the five groups', () => {
  it('draws a group the machine names that it has no icon for, rather than losing it', () => {
    expect(iconOf('agents')).toBe('queue')
    expect(iconOf('brand-new')).toBe('more')
    expect(changedSaid({ n: 3 })).toBe('3')
    expect(changedSaid({ n: 0 })).toBe('')
    expect(chipSaid({ words: 'Changed', n: 24 })).toBe('Changed · 24')
    // Never a nought: a chip that holds none is its word alone.
    expect(chipSaid({ words: 'Changed', n: 0 })).toBe('Changed')
    // A chip that is on lets go of its filter when pressed again.
    expect(chipAt({ at: 'changed', on: false })).toBe('changed')
    expect(chipAt({ at: 'changed', on: true })).toBe('')
  })

  it('finds every plain screen: with Settings, in the drawer, or where it belongs', () => {
    // What is not a setting is a screen of its own, in the drawer, never under Settings: Usage.
    // Automations, Branches and Proposed work are parts of Agents and the Inbox, not screens.
    expect(MORE).toEqual(['usage'])
    for (const gone of ['schedules', 'branches', 'proposals'])
      expect(PLAIN_WORDS).not.toHaveProperty(gone)
    // Set up is a row under This machine (a card over it only while it needs you); Groups,
    // Projects (`links`) and Accounts are rows of their own.
    const elsewhere = [
      'settings',
      'setup',
      'groups',
      'links',
      'accounts',
      'start',
      'queued',
      'notes',
      'chats',
      'search',
      'folders',
    ]
    const reached = [...MORE, ...MACHINE_SCREENS, ...elsewhere, 'intake', 'finished']
    for (const view of Object.keys(PLAIN_WORDS)) expect(reached, view).toContain(view)
    for (const view of MORE) expect(MACHINE_SCREENS).not.toContain(view)
  })
})

describe('a machine’s overview', () => {
  it('has its own address', () => {
    expect(pathOf(MACHINE)).toBe('/?v=machine')
    expect(placeOf('?v=machine')).toEqual(MACHINE)
    // An older address naming a machine is this one's overview: the page draws no other.
    expect(placeOf('?v=machine&wm=ipax')).toEqual(MACHINE)
  })

  it('draws what is on the machine', () => {
    const store = storeOf()
    const rows = everyRow(store)
    const view = machineView(store, rows, true)
    expect(view.name).toBe('This machine')
    const listed = view.sections.flatMap((one) => one.rows)
    expect(listed.length).toBeGreaterThan(0)
    expect(view.said).toBe('Up, answering this page')
    expect(machineView(store, rows, false).said).toBe('Not answering this page')
  })

  it('says its health in words, only what it said', () => {
    expect(bytesSaid(2 * 1024 ** 3)).toBe('2.0 GB')
    expect(bytesSaid(512 * 1024 ** 2)).toBe('512 MB')
    const facts = healthOf({
      cpu: 12.4,
      load: null,
      memory: { used: 15 * 1024 ** 3, total: 16 * 1024 ** 3 },
      tade: null,
      disk: null,
      trail: { cpu: [], memory: [] },
    })
    expect(facts.map((one) => one.name)).toEqual(['Processors', 'Memory'])
    expect(facts[1]).toMatchObject({ tight: true })
    expect(healthOf(null)).toEqual([])
  })

  it('offers, where nothing is open, a new agent in the project and opening one, as the window does', () => {
    expect(emptyActs('parcel-api')).toEqual({
      start: '/?v=start&at=parcel-api',
      open: '/?v=folders',
    })
    expect(emptyActs(null).start).toBe('/?v=start')
  })
})

describe('Find', () => {
  it('ranks work, projects, documents, settings and screens in that order when they match as well', () => {
    const item = (name: string, group: string) => ({
      key: name,
      name,
      said: '',
      group,
      does: () => {},
    })
    const found = findIn(
      [
        item('model screen', 'Screen'),
        item('model setting', 'Setting'),
        item('model task', 'Agent'),
      ],
      'model',
    )
    expect(found.map((one) => one.group)).toEqual(['Agent', 'Setting', 'Screen'])
    expect(KIND_RANK.Project ?? 9).toBeLessThan(KIND_RANK.Document ?? 0)
  })

  it('names each setting the machine found, and where it goes', () => {
    const page = {
      tabs: [{ at: 'agents', words: 'Agents' }],
      parts: [{ title: 'Agents', rows: [{ key: 'agents.model', name: 'Agent model' }] }],
    }
    expect(settingsFound(page)).toEqual([
      expect.objectContaining({
        name: 'Agent model',
        group: 'Setting',
        at: 'agents',
        where: 'Agents',
      }),
    ])
    expect(settingsFound(null)).toEqual([])
  })

  it('names each document by its file, in its project', () => {
    const found = documentsFound({ documents: [{ task: 'tade/plan', name: 'PLAN.md' }] })
    expect(found[0]).toMatchObject({ name: 'PLAN.md', where: 'tade', id: 'doc:tade/plan:PLAN.md' })
  })
})

describe('the sidebar’s plan rows', () => {
  it('tells two sign-ins of one name apart', () => {
    const one = (key: string) => ({ key, name: 'Codex', why: null, windows: [] })
    expect(namedApart([one('codex/1'), one('id-2')]).map((x) => x.name)).toEqual([
      'Codex (#1)',
      'Codex (#2)',
    ])
    expect(namedApart([one('a')]).map((x) => x.name)).toEqual(['Codex'])
  })
})

describe('the press beside a row', () => {
  const went: unknown[] = []
  const ctx = {
    go: (place: unknown) => went.push(place),
    announce: () => {},
    session: () => ({ device: 'one' }),
  }
  const command = (can: boolean, text = 'npm i') => ({
    approval: { tool: 'Bash', command: { text, notShown: 0 } },
    can: can ? [{ verb: 'answer' }] : [],
    cannot: [],
    checks: { state: 'unknown' },
  })

  it('allows only a command the row shows whole and this device may answer, and opens it otherwise', async () => {
    const { rowPress } = await import('../src/assets/next/inbox-press.js')
    expect(
      rowPress(ctx, row({ key: 'a', group: 'need', task: command(true) }), () => {})?.word,
    ).toBe('Allow')
    const refused = rowPress(ctx, row({ key: 'b', group: 'need', task: command(false) }), () => {})
    expect(refused?.word).toBe('Review')
    refused?.does()
    expect(went.at(-1)).toMatchObject({ task: 'b' })
  })

  it('opens a project’s checks for a red one, and looks where nothing can be pressed for it', async () => {
    const { rowPress } = await import('../src/assets/next/inbox-press.js')
    const red = { approval: null, checks: { state: 'fail' } }
    const checks = rowPress(ctx, row({ key: 'app/c', group: 'idle', task: red }), () => {})
    checks?.does()
    expect(went.at(-1)).toMatchObject({ view: 'checks', project: 'app', of: 'app/c' })
    // Talking to Tade is off in a test: a yes/no in its lane is looked at, never a dead press.
    const yesNo = { approval: null, reason: 'wants approval: a yes/no in its lane: Run it?' }
    expect(rowPress(ctx, row({ key: 'p', group: 'need', task: yesNo }), () => {})?.word).toBe(
      'Look',
    )
    expect(rowPress(ctx, row({ key: 'w', group: 'work' }), () => {})).toBeNull()
  })
})

describe('the Inbox with nothing in it, on a wide page', () => {
  const nothing = {
    alone: false,
    screen: false,
    talk: false,
    read: null,
    open: null,
    carded: false,
    inbox: true,
  }

  it('draws the mark alone, never an agent nobody picked and nothing to press', () => {
    expect(emptyOf(nothing)).toEqual({ inbox: true })
    // A machine's own empty pane has its presses under the mark; the Inbox's has none.
    expect(emptyOf({ ...nothing, inbox: false })).toEqual({ inbox: false })
  })

  it('gives the pane to what was opened: an answered item, a card, a document, a screen', () => {
    expect(emptyOf({ ...nothing, open: { key: 'tade/one' } })).toBeNull()
    expect(emptyOf({ ...nothing, carded: true })).toBeNull()
    expect(emptyOf({ ...nothing, read: { key: 'doc' } })).toBeNull()
    expect(emptyOf({ ...nothing, screen: true })).toBeNull()
    expect(emptyOf({ ...nothing, talk: true })).toBeNull()
    // A phone has no pane beside the list: the list is the page.
    expect(emptyOf({ ...nothing, alone: true })).toBeNull()
  })
})
