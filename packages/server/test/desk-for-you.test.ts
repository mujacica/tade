import { readFileSync } from 'node:fs'
import { WAITING_GROUP_WORDS, WAITING_GROUPS } from '@tade/core/waiting'
import type { Glance, GlanceQueued, GlanceTask } from '@tade/protocol/glance'
import { describe, expect, it } from 'vitest'
import {
  agentsOf,
  conversationTitleOf,
  FOR_YOU,
  forYouOf,
  historyPath,
  keyedThreadOf,
  type LostNode,
  lostLine,
  lostWaiting,
  placeFrom,
  projectScreenOf,
  projectsOf,
  scheduleSays,
  searchOf,
  shownWhole,
  toldOf,
  wordOf,
} from '../src/desk/for-you.js'

// The server desk's Inbox and a project's screen, sorted out of a glance:
// each row in the group the approved Desk puts it in, read off the
// projection's own answers, and a project filter that counts what it leaves
// out. The drawing is `scripts/browser-desk.ts`'s.

const task = (id: string, over: Partial<GlanceTask> = {}): GlanceTask => ({
  task: id,
  project: id.slice(0, id.indexOf('/')),
  title: null,
  mark: 'working',
  reason: 'working',
  wantsYou: false,
  question: false,
  stalled: false,
  parked: false,
  checks: 'unknown',
  approval: null,
  asked: null,
  movedAt: null,
  rev: `r-${id}`,
  ...over,
})

const queued = (id: string, state: GlanceQueued['state'], place: number): GlanceQueued => ({
  task: id,
  project: id.slice(0, id.indexOf('/')),
  state,
  order: null,
  place,
  waitsOn: [],
})

const project = (name: string, wantsYou = 0) => ({
  name,
  open: true,
  tasks: 0,
  wantsYou,
  working: 0,
  queued: 0,
  limit: null,
  paused: null,
})

const approval = (command: string | null, notShown = 0) => ({
  id: 'ap',
  tool: 'bash',
  since: '2026-12-10T07:00:00.000Z',
  command,
  notShown,
})

const glance: Glance = {
  projects: [project('web'), project('pay', 1)],
  projectsMore: 0,
  tasks: [
    task('pay/asks', { mark: 'needs-you', wantsYou: true, approval: approval('ls') }),
    task('pay/runs'),
    task('web/broke', { mark: 'failed' }),
    task('web/quiet', { stalled: true }),
    task('pay/aside', { mark: 'parked', parked: true }),
    task('web/kept', { mark: 'parked', parked: true }),
  ],
  tasksMore: 0,
  queue: [
    queued('pay/first', { kind: 'waiting', on: ['asks'] }, 0),
    queued('pay/second', { kind: 'ready' }, 1),
    queued('pay/aside', { kind: 'paused', all: false, parked: true }, 2),
    queued(
      'pay/trouble',
      { kind: 'held', on: null, because: 'its branch moved', changed: null, by: [] },
      3,
    ),
  ],
  queueMore: 0,
}

describe('the Inbox', () => {
  it('puts each row in its group, a queued task once, by its queue row', () => {
    const folded = forYouOf(glance, [], [])
    const groups = Object.fromEntries(
      folded.sections.map((one) => [one.key, one.rows.map((row) => row.key)]),
    )
    expect(groups).toEqual({
      asks: ['task:pay/asks'],
      stuck: ['task:web/broke', 'task:web/quiet'],
      held: ['task:web/kept', 'queued:pay/aside', 'queued:pay/trouble'],
    })
    // Working and queued work is a project's, not the Inbox's.
    expect(folded.count).toBe(6)
    expect(folded.outside).toBe(0)
  })

  it('counts what a filter leaves out, and leaves no proposal out', () => {
    const proposal = { id: 'p1', integration: 'slack', name: 'Ana', author: null, words: 'hi' }
    const folded = forYouOf(glance, [proposal], ['web'])
    expect(folded.sections.flatMap((one) => one.rows.map((row) => row.key))).toEqual([
      'proposal:p1',
      'task:web/broke',
      'task:web/quiet',
      'task:web/kept',
    ])
    expect(folded.outside).toBe(3)
  })

  it('says nothing waits when nothing is known, rather than inventing rows', () => {
    expect(forYouOf(null, [], [])).toEqual({ sections: [], count: 0, outside: 0 })
  })

  it('allows only a command shown whole, as the away view does', () => {
    expect(shownWhole(approval('ls'))).toBe(true)
    expect(shownWhole(approval('ls', 3))).toBe(false)
    expect(shownWhole(approval('  '))).toBe(false)
    expect(shownWhole(approval(null))).toBe(false)
    expect(shownWhole(null)).toBe(false)
  })
})

describe('the Inbox’s words', () => {
  it('heads a group every surface has in core’s words, and spells none of them again', () => {
    for (const group of FOR_YOU.filter((one) => one.core !== undefined)) {
      expect(WAITING_GROUPS).toContain(group.core)
      // One source: a group with core's words has none of its own to drift from them.
      expect(group.word).toBeUndefined()
    }
    const asks = FOR_YOU.find((one) => one.key === 'asks')
    expect(asks && wordOf(asks, WAITING_GROUP_WORDS)).toBe('Needs you')
    expect(FOR_YOU.map((one) => wordOf(one, WAITING_GROUP_WORDS))).not.toContain('Asks you')
  })
})

describe('what only a server has, in the Inbox', () => {
  const box = (task: string, state: 'moved' | 'moving' | 'waits', to: string | null = null) => ({
    task,
    state,
    to,
    why: state === 'waits' ? 'no node can take it: b is draining' : null,
  })
  const node = (name: string, boxes: LostNode['boxes']): LostNode => ({
    name,
    lostAt: '2026-12-17T09:51:00.000Z',
    provider: 'gvisor',
    boxes,
  })
  const studio = node('studio', [
    box('pay/a', 'moved', 'hetz-1'),
    box('web/b', 'moved', 'hetz-1'),
    box('web/c', 'waits'),
  ])
  const moved = node('quiet', [box('pay/d', 'moved', 'hetz-1')])
  const blueprints = [
    {
      project: 'web',
      applied: null,
      was: 'none',
      open: [{ id: 'p-abc123', text: 'test: make\n', by: 'mia', why: 'it passed' }],
    },
  ]

  it('puts a blueprint in its project’s filter and a lost node in none, each counted', () => {
    const all = forYouOf(glance, [], [], [], { blueprints, lost: [studio, moved] })
    const groups = Object.fromEntries(
      all.sections.map((one) => [one.key, one.rows.map((row) => row.key)]),
    )
    expect(groups.blueprints).toEqual(['blueprint:web:p-abc123'])
    // A lost node whose boxes all moved waits on nobody: Boxes & nodes', not the Inbox's.
    expect(groups.nodes).toEqual(['node:studio'])
    expect(all.count).toBe(8)
    expect(all.sections.map((one) => one.key)).toEqual([
      'asks',
      'blueprints',
      'nodes',
      'stuck',
      'held',
    ])

    const pay = forYouOf(glance, [], ['pay'], [], { blueprints, lost: [studio] })
    expect(pay.sections.map((one) => one.key)).toEqual(['asks', 'nodes', 'held'])
    expect(pay.outside).toBe(4)
  })

  it('says of a lost node what moved where and what could not, in the server’s words', () => {
    expect(lostWaiting([studio, moved])).toEqual([studio])
    expect(lostWaiting(null)).toEqual([])
    expect(lostLine(studio)).toBe(
      '2 started again on hetz-1 · 1 could not: no node can take it: b is draining',
    )
    expect(lostLine(node('x', [box('a/b', 'moved'), box('a/c', 'moving')]))).toBe(
      '1 started again · 1 being started again',
    )
    expect(lostLine(node('y', []))).toBe('It held no boxes.')
  })
})

describe('Agents', () => {
  const named = (task: string, seq: number, type: string | null = 'task_created') => ({
    task,
    seq,
    ts: '2026-12-17T09:00:00.000Z',
    type,
    text: null,
  })

  it('lists what the glance says runs, folds the finished away, and counts the unfinished', () => {
    const split = agentsOf(
      [
        named('pay/runs', 9),
        named('pay/shipped', 8, 'task_done'),
        named('web/gone', 7),
        named('pay/asks', 6),
      ],
      glance,
    )
    expect(split.live.map((one) => [one.task, one.mark])).toEqual([
      ['pay/runs', 'working'],
      ['pay/asks', 'needs-you'],
      // Running, though the stream never named them: the glance is what says what runs.
      ['web/broke', 'failed'],
      ['web/quiet', 'working'],
      ['pay/aside', 'parked'],
      ['web/kept', 'parked'],
    ])
    expect(split.finished.map((one) => one.task)).toEqual(['pay/shipped', 'web/gone'])
    expect(split.count).toBe(6)
  })

  it('keeps with the live, as cannot tell, one the glance may have cut, and counts what it cut', () => {
    const cut = { ...glance, tasks: glance.tasks.slice(0, 2), tasksMore: 4 }
    const split = agentsOf([named('web/elsewhere', 3), named('pay/done', 2, 'task_done')], cut)
    expect(split.live[0]).toMatchObject({ task: 'web/elsewhere', mark: null, unsure: true })
    expect(split.finished.map((one) => one.task)).toEqual(['pay/done'])
    expect(split.count).toBe(6)
  })

  it('splits nothing and counts nothing before a glance was read', () => {
    const split = agentsOf([named('pay/runs', 2), named('pay/shipped', 1, 'task_done')], null)
    expect(split.live.map((one) => one.task)).toEqual(['pay/runs', 'pay/shipped'])
    expect(split).toMatchObject({ finished: [], count: null })
  })

  it('counts a done mark as not running', () => {
    const done = { ...glance, tasks: [task('pay/over', { mark: 'done' })] }
    expect(agentsOf([named('pay/over', 1)], done)).toMatchObject({ live: [], count: 0 })
  })
})

describe('Projects and a project', () => {
  it('lists those that need you first, inside the filter', () => {
    expect(projectsOf(glance, []).projects.map((one) => one.name)).toEqual(['pay', 'web'])
    expect(projectsOf(glance, ['web'])).toMatchObject({ projects: [{ name: 'web' }], outside: 1 })
  })

  it('draws a project in the design’s order, its queue in order with the next marked', () => {
    const screen = projectScreenOf(glance, 'pay')
    expect(screen?.asks.map((one) => one.task)).toEqual(['pay/asks'])
    expect(screen?.working.map((one) => one.task)).toEqual(['pay/runs'])
    expect(screen?.queue.map((one) => one.task)).toEqual(['pay/first', 'pay/second'])
    expect(screen?.next).toBe('pay/second')
    expect(screen?.blocked).toBeNull()
    expect(screen?.held.map((one) => one.task)).toEqual(['pay/aside', 'pay/trouble'])
    expect(projectScreenOf(glance, 'nowhere')).toBeNull()
  })

  it('says why nothing can start: its first piece’s own wait', () => {
    const waits = { ...glance, queue: [queued('pay/first', { kind: 'waiting', on: ['x'] }, 0)] }
    expect(projectScreenOf(waits, 'pay')).toMatchObject({
      next: null,
      blocked: { task: 'pay/first' },
    })
  })
})

describe('what queued work and a schedule are for', () => {
  const look = {
    queued: [
      { task: 'pay/first', told: 'Add the refund retry.\nThen its test.', cut: 0 },
      { task: 'pay/second', told: 'Bump the client.', cut: 0 },
      { task: 'pay/long', told: 'Rewrite the ledger.', cut: 400 },
      { task: 'pay/quiet', told: '  \n ', cut: 0 },
    ],
  }

  it('says the first line its agent will be told, and that more follows', () => {
    expect(toldOf(look, 'pay/first')).toBe('Add the refund retry.…')
    expect(toldOf(look, 'pay/second')).toBe('Bump the client.')
    expect(toldOf(look, 'pay/long')).toBe('Rewrite the ledger.…')
    // Nothing said, or not looked: nothing drawn, never invented.
    expect(toldOf(look, 'pay/quiet')).toBe('')
    expect(toldOf(look, 'pay/elsewhere')).toBe('')
    expect(toldOf(null, 'pay/first')).toBe('')
  })

  it('says what a schedule runs and when, and its words where the server sent them', () => {
    const clock = (at: string) => `at ${at}`
    const nightly = { when: 'every day at 03:00', paused: false, next: 'N', kind: 'agent' }
    expect(scheduleSays({ ...nightly, prompt: 'Sweep the logs.' }, clock)).toEqual({
      when: 'every day at 03:00 · next at N · starts an agent',
      told: 'Sweep the logs.',
    })
    expect(scheduleSays({ ...nightly, kind: 'ask', paused: true }, clock)).toEqual({
      when: 'every day at 03:00 · paused · asks the orchestrator',
      told: '',
    })
  })
})

describe('the address', () => {
  it('comes back the same from where the page is', () => {
    for (const place of [
      { view: 'inbox', only: [], project: null, step: null, find: '' },
      { view: 'inbox', only: ['pay', 'web'], project: null, step: null, find: '' },
      { view: 'project', only: ['pay'], project: 'pay', step: null, find: '' },
      { view: 'tade', only: [], project: null, step: null, find: '' },
      { view: 'agents', only: [], project: null, step: null, find: '' },
      { view: 'setup', only: [], project: null, step: 'models', find: '' },
      { view: 'history', only: ['pay'], project: null, step: null, find: 'refund ä&' },
    ])
      expect(placeFrom(searchOf({ ...place, machine: null }))).toEqual({ ...place, machine: null })
  })

  it('keeps the laptop chosen on the rail, as the away view’s `?m=` does', () => {
    const at = { view: 'inbox', only: [], project: null, step: null, find: '', machine: 'a1b2.c3' }
    expect(searchOf(at)).toBe('?m=a1b2.c3')
    expect(placeFrom(searchOf(at))).toEqual(at)
    expect(placeFrom('?v=agents&m=a1b2c3')).toMatchObject({ view: 'agents', machine: 'a1b2c3' })
    // This server is no `m`, and a word that is no place's id is nothing.
    expect(placeFrom('?m=here').machine).toBeNull()
    expect(placeFrom('?m=../x').machine).toBeNull()
    expect(placeFrom('').machine).toBeNull()
  })

  it('reads anything it does not know as the Inbox, and a project with no name as Projects', () => {
    expect(placeFrom('?v=proposals').view).toBe('inbox')
    expect(placeFrom('?v=project').view).toBe('projects')
    expect(placeFrom('?p=a,,a,b').only).toEqual(['a', 'b'])
    // Setup's screen is a word, and only Setup's.
    expect(placeFrom('?v=setup&s=../x').step).toBeNull()
    expect(placeFrom('?v=inbox&s=models').step).toBeNull()
    // The words a finished task is found by are the History's alone.
    expect(placeFrom('?v=inbox&q=x').find).toBe('')
  })

  it('opens a link kept from before the views were renamed on the same view, under its new name', () => {
    expect(placeFrom('?v=you').view).toBe('inbox')
    expect(placeFrom('?v=talk').view).toBe('tade')
    expect(placeFrom('?v=tasks&p=pay').view).toBe('agents')
    expect(searchOf(placeFrom('?v=talk'))).toBe('?v=tade')
    expect(searchOf(placeFrom('?v=you'))).toBe('')
    // A word that is only a name an object already has is no view.
    expect(placeFrom('?v=toString').view).toBe('inbox')
  })

  it('asks the history for the projects and words the page is at', () => {
    const at = placeFrom('?v=history&p=pay,web&q=fix%20refunds')
    expect(historyPath(at)).toBe('/v1/history?p=pay,web&q=fix+refunds')
    expect(historyPath(placeFrom('?v=history'))).toBe('/v1/history')
  })
})

describe('the desk putting a screen in its main', () => {
  // The desk's own `show`, out of `desk.js` as the page has it, over a stand-in
  // `main` that counts what is taken out: the History asks for its screen again
  // at every pause in typing a word to find, and taking the screen out blurs the box.
  const page = readFileSync(new URL('../src/desk/desk.js', import.meta.url), 'utf8')
  const source = page.slice(page.indexOf('function show('), page.indexOf('/**\n * A POST'))
  const showIn = (main: { childNodes: unknown[]; replaceChildren(...children: unknown[]): void }) =>
    new Function('main', `${source}; return show`)(main) as (...children: unknown[]) => void
  const mainWith = (...held: unknown[]) => {
    const main = {
      childNodes: held,
      replaced: 0,
      replaceChildren(...children: unknown[]) {
        main.replaced++
        main.childNodes = children
      },
    }
    return main
  }

  it('leaves the screen already there where it is, so what has the focus in it keeps it', () => {
    const history = {}
    const main = mainWith(history)
    showIn(main)(history)
    expect(main.replaced).toBe(0)
    expect(main.childNodes).toEqual([history])
  })

  it('puts another screen in place of the one there', () => {
    const history = {}
    const tasks = {}
    const main = mainWith(history)
    const show = showIn(main)
    show(tasks)
    expect(main.childNodes[0]).toBe(tasks)
    show(history, tasks)
    expect(main.replaced).toBe(2)
    expect(main.childNodes).toEqual([history, tasks])
  })
})

describe('what a conversation is called', () => {
  it('names a keyed thread by the title its person’s Tade gave it, not by its key', () => {
    const titles = new Map([['topic:k7f2', 'Pricing page copy']])
    expect(conversationTitleOf('thread:topic:k7f2', 'u_1', titles)).toBe(
      'Thread · Pricing page copy',
    )
    // Until the read answers, or where it cannot, the key stands.
    expect(conversationTitleOf('thread:topic:k7f2', 'u_1')).toBe('Thread · topic:k7f2')
    expect(conversationTitleOf('thread:topic:k7f2', 'u_1', new Map([['topic:k7f2', ' ']]))).toBe(
      'Thread · topic:k7f2',
    )
  })

  it('keeps every other conversation’s name, and asks a title only of a keyed thread', () => {
    const titles = new Map([['task:tade/fix', 'never read']])
    expect(conversationTitleOf('orchestrator:u_1', 'u_1', titles)).toBe('Your Tade')
    expect(conversationTitleOf('agent:tade/fix', 'u_1', titles)).toBe('Agent · tade/fix')
    expect(conversationTitleOf('thread:tade/fix', 'u_1', titles)).toBe('Thread · tade/fix')
    expect(keyedThreadOf('thread:topic:k7f2')).toBe('topic:k7f2')
    expect(keyedThreadOf('thread:general:here')).toBe('general:here')
    expect(keyedThreadOf('thread:task:tade/fix')).toBeNull()
    expect(keyedThreadOf('thread:tade/fix')).toBeNull()
    expect(keyedThreadOf('agent:tade/fix')).toBeNull()
  })
})
