import { noSpend, type Project, type TadeEvent, type Task } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { bySaid, type DeskHeld, desksIn } from '../src/away-desk.ts'
import { documentIn } from '../src/wire/web-documents.ts'

// What the Desk's project screen is sent of a project past its tasks, as the
// pure mapping it is: out of what the window holds, and `null` where it holds
// no answer — never a nought nobody looked for.

const NOW = new Date(2026, 11, 2, 15, 0).getTime()

const task = (over: Partial<Task> = {}): Task =>
  ({ id: 'app/fix', project: 'app', workspace: 'checkout', git: null, ...over }) as Task

const git = (over: Record<string, unknown> = {}) =>
  ({
    branch: 'main',
    head: 'a1b2c3d4e5',
    dirty: ['a.ts', 'b.ts'],
    ahead: 2,
    baseRef: 'origin/main',
    ...over,
  }) as unknown as Task['git']

const held = (tasks: Task[], over: Partial<DeskHeld> = {}): DeskHeld => ({
  projects: [{ name: 'app', root: '/Users/somebody/app', tasks } as unknown as Project],
  limits: new Map(),
  running: [],
  finished: new Map(),
  today: null,
  week: null,
  events: [],
  clocks: [],
  documents: [],
  documentIn: (one) => documentIn('/home/somebody/.tade', one, []),
  now: NOW,
  ...over,
})

const app = (one: DeskHeld) => desksIn(one).get('app')

describe('a project’s facts', () => {
  it('read the branch off work in the checkout, and are unknown where no look has one', () => {
    expect(app(held([task({ git: git() })]))?.branch).toEqual({
      name: 'main',
      head: 'a1b2c3d',
      dirty: 2,
      ahead: 2,
      base: 'origin/main',
    })
    expect(app(held([task()]))?.branch).toBeNull()
    expect(app(held([]))?.branch).toBeNull()
    // Work in a tree of its own is on its own branch, which is not the project's.
    expect(app(held([task({ workspace: 'worktree', git: git() })]))?.branch).toBeNull()
  })

  it('say a cost nobody has folded is unknown, and one folded with nothing in it is nought', () => {
    expect(app(held([]))).toMatchObject({ today: null, week: null })
    expect(app(held([], { today: {}, week: {} }))).toMatchObject({
      today: noSpend(),
      week: noSpend(),
    })
  })

  it('count what runs against the limit, where there is one', () => {
    const one = held([], {
      limits: new Map([['app', 3]]),
      running: ['app/fix', 'app/done', 'other/x'],
      finished: new Map([
        ['app/done', { at: new Date(NOW).toISOString(), by: 'agent', summary: '' }],
      ]),
    })
    expect(app(one)).toMatchObject({ limit: 3, running: 1 })
    expect(app(held([]))).toMatchObject({ limit: null, running: 0 })
  })

  it('list what finished today, newest first, in words for who said so', () => {
    const at = (hour: number, day = 2) => new Date(2026, 11, day, hour).toISOString()
    const one = held([], {
      finished: new Map([
        ['app/early', { at: at(8), by: 'agent', summary: 'words of its agent' }],
        ['app/late', { at: at(14), by: 'device 00aa', summary: '' }],
        ['app/yesterday', { at: at(23, 1), by: 'you', summary: '' }],
        ['other/x', { at: at(9), by: 'rule', summary: '' }],
      ]),
    })
    expect(app(one)?.finished).toEqual([
      { task: 'app/late', at: Date.parse(at(14)), by: 'you, from another device' },
      { task: 'app/early', at: Date.parse(at(8)), by: 'its agent' },
    ])
    expect(JSON.stringify(app(one))).not.toContain('words of its agent')
  })

  it('never hold a path, a device or a schedule’s prompt', () => {
    const one = held([task({ git: git(), worktree: '/Users/somebody/app' } as Partial<Task>)], {
      events: [
        {
          seq: 1,
          ts: new Date(NOW).toISOString(),
          type: 'queue_changed',
          task: null,
          detail: { change: 'pause', all: true, project: 'app', by: 'device 00112233445566aa' },
        } as unknown as TadeEvent,
      ],
      clocks: [
        {
          id: 'nightly',
          name: 'Nightly',
          project: 'app',
          said: 'every night',
          kind: 'agent',
          does: 'starts an agent',
          prompt: 'a prompt nobody away reads',
          when: 'every day',
          once: false,
          next: [NOW + 1],
          paused: false,
          by: 'you',
          missed: 'once',
          runs: [
            { due: NOW - 2, ran: false, missed: 1, task: null },
            { due: NOW - 5, ran: true, missed: 0, task: null },
          ],
        },
      ],
    })
    const made = app(one)
    expect(made?.queue).toEqual({
      paused: { by: 'you, from another device', at: NOW, everywhere: false },
      changes: 1,
      planned: [],
    })
    expect(made?.clocks).toMatchObject([
      { kind: 'schedule', next: NOW + 1, last: { at: NOW - 5, failed: false }, times: 0 },
    ])
    const said = JSON.stringify(made)
    for (const never of ['/Users/', '00112233445566aa', 'a prompt nobody away reads'])
      expect(said).not.toContain(never)
  })

  it('say the thread a schedule last posted in, so its Open goes there as the TUI’s does', () => {
    const clock = {
      id: 'notes',
      name: 'Release notes',
      project: 'app',
      said: 'every friday',
      kind: 'agent' as const,
      does: 'starts an agent',
      prompt: '',
      when: 'every friday',
      once: false,
      next: [NOW + 1],
      paused: false,
      by: 'you',
      missed: 'once' as const,
      runs: [{ due: NOW - 5, ran: true, missed: 0, task: 'app/release-notes-1' }],
    }
    const made = app(held([], { clocks: [{ ...clock, thread: 'task:app/release-notes-1' }] }))
    expect(made?.clocks[0]?.thread).toBe('task:app/release-notes-1')
    expect(app(held([], { clocks: [clock] }))?.clocks[0]).not.toHaveProperty('thread')
  })

  it('cost little on a long journal: it is made on every beat', () => {
    const finished = new Map(
      Array.from({ length: 5_000 }, (_, i) => [
        `app/t${i}`,
        { at: new Date(NOW - i * 600_000).toISOString(), by: 'agent', summary: '' },
      ]),
    )
    const projects = Array.from({ length: 20 }, (_, i) => ({
      name: i === 0 ? 'app' : `p${i}`,
      root: '/r',
      tasks: Array.from({ length: 40 }, () => task()),
    })) as unknown as Project[]
    const one = { ...held([]), projects, finished }
    desksIn(one)
    const began = performance.now()
    for (let i = 0; i < 20; i++) desksIn(one)
    // A hundredth of the second a beat has, on a machine with other work.
    expect((performance.now() - began) / 20).toBeLessThan(40)
  })
})

describe('who did it, in words', () => {
  it('names a person, Tade, an agent by its task, a batch and a schedule, never a machine word', () => {
    expect(bySaid('you')).toBe('you')
    expect(bySaid('orchestrator')).toBe('Tade')
    expect(bySaid('device dev_1')).toBe('you, from another device')
    expect(bySaid('agent:tade/fix-the-bar')).toBe('the agent on fix-the-bar')
    expect(bySaid('tade/fix-the-bar')).toBe('the agent on fix-the-bar')
    expect(bySaid('batch')).toBe('the full run of a batch')
    expect(bySaid('schedule:nightly')).toBe('a schedule')
    expect(bySaid('')).toBe('somebody')
    expect(bySaid('rule')).toBe('Tade itself')
  })
})
